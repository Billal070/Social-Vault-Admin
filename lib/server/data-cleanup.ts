import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  CleanupFailedStep,
  CleanupOperation,
  CleanupStorageFile,
} from '@/lib/types/clear-data';

/** Only the buckets referenced by cleanup manifests may ever be touched. */
export const CLEANUP_ALLOWED_BUCKETS = [
  'product-images',
  'category-images',
  'private-deliveries',
  'support-attachments',
  'deposit-proofs',
] as const;

const STORAGE_CHUNK_SIZE = 100;

export interface ManifestCleanupResult {
  removedStorage: CleanupStorageFile[];
  pendingStorage: CleanupStorageFile[];
  removedAuthUsers: string[];
  pendingAuthUsers: string[];
  failedSteps: CleanupFailedStep[];
}

function isMissingUserError(message: string): boolean {
  const normalized = message.toLowerCase();
  return (
    normalized.includes('not found') ||
    normalized.includes('does not exist') ||
    normalized.includes('no user')
  );
}

/**
 * Lists every Supabase Auth user except the single Owner account.
 */
export async function listNonOwnerAuthUserIds(
  service: SupabaseClient,
  ownerUserId: string
): Promise<string[]> {
  const ids: string[] = [];
  const perPage = 1000;
  let page = 1;

  for (;;) {
    const { data, error } = await service.auth.admin.listUsers({ page, perPage });
    if (error) {
      throw new Error(error.message || 'Unable to list Auth users.');
    }
    const users = data?.users ?? [];
    for (const user of users) {
      if (user.id && user.id !== ownerUserId) {
        ids.push(user.id);
      }
    }
    if (users.length < perPage) break;
    page += 1;
    if (page > 50) break;
  }

  return Array.from(new Set(ids));
}

/**
 * Executes only the remote steps recorded in the operation manifest:
 *  1. Remove linked Storage objects per bucket (never whole buckets).
 *  2. Permanently delete non-Owner Auth users through the Auth Admin API.
 *
 * Returns exact removed/pending manifests plus failed steps so the DB
 * operation row can be updated for idempotent retry.
 */
export async function runCleanupManifest(input: {
  service: SupabaseClient;
  ownerUserId: string;
  pendingStorage: CleanupStorageFile[];
  pendingAuthUsers: string[];
}): Promise<ManifestCleanupResult> {
  const { service, ownerUserId } = input;
  const removedStorage: CleanupStorageFile[] = [];
  const pendingStorage: CleanupStorageFile[] = [];
  const removedAuthUsers: string[] = [];
  const pendingAuthUsers: string[] = [];
  const failedSteps: CleanupFailedStep[] = [];

  const safeStorage = (input.pendingStorage ?? []).filter(
    (file) =>
      file &&
      typeof file.bucket === 'string' &&
      typeof file.path === 'string' &&
      file.path.length > 0 &&
      (CLEANUP_ALLOWED_BUCKETS as readonly string[]).includes(file.bucket)
  );

  const byBucket = new Map<string, CleanupStorageFile[]>();
  for (const file of safeStorage) {
    const list = byBucket.get(file.bucket) ?? [];
    list.push(file);
    byBucket.set(file.bucket, list);
  }

  for (const [bucket, files] of byBucket.entries()) {
    const uniqueFiles = Array.from(new Map(files.map((f) => [f.path, f])).values());
    for (let offset = 0; offset < uniqueFiles.length; offset += STORAGE_CHUNK_SIZE) {
      const chunk = uniqueFiles.slice(offset, offset + STORAGE_CHUNK_SIZE);
      const paths = chunk.map((f) => f.path);
      const { data, error } = await service.storage.from(bucket).remove(paths);

      if (error) {
        pendingStorage.push(...chunk);
        failedSteps.push({
          step: 'storage',
          bucket,
          message: error.message || 'Storage removal failed.',
        });
        continue;
      }

      const removedNames = new Set(
        (data ?? [])
          .map((item) => (typeof item?.name === 'string' ? item.name : ''))
          .filter((name) => name.length > 0)
      );
      // No API error means every manifest path is resolved. Count only the
      // objects the Storage API confirms it actually removed (idempotent retry).
      for (const file of chunk) {
        if (removedNames.has(file.path)) {
          removedStorage.push(file);
        }
      }
    }
  }

  const authIds = Array.from(new Set(input.pendingAuthUsers ?? []));
  for (const userId of authIds) {
    if (typeof userId !== 'string' || !userId) continue;
    if (userId === ownerUserId) {
      // Hard safety guard: never delete the Owner Auth account.
      failedSteps.push({
        step: 'auth',
        userId,
        message: 'Owner account is protected and was skipped.',
      });
      continue;
    }

    const { error } = await service.auth.admin.deleteUser(userId);
    if (!error) {
      removedAuthUsers.push(userId);
    } else if (isMissingUserError(error.message ?? '')) {
      // Already removed in a previous attempt: resolved without double count.
    } else {
      pendingAuthUsers.push(userId);
      failedSteps.push({
        step: 'auth',
        userId,
        message: error.message || 'Auth user deletion failed.',
      });
    }
  }

  return {
    removedStorage,
    pendingStorage,
    removedAuthUsers,
    pendingAuthUsers,
    failedSteps,
  };
}

/**
 * Runs the remaining manifest for a DB-completed operation and records the
 * final status through the Owner-only finish RPC. Remote failures never throw
 * away progress: the operation becomes partial_failure and can be retried.
 */
export async function completeCleanupOperation(input: {
  service: SupabaseClient;
  ownerUserId: string;
  operation: CleanupOperation;
}): Promise<CleanupOperation> {
  const { service, ownerUserId, operation } = input;

  let manifest: ManifestCleanupResult;
  try {
    manifest = await runCleanupManifest({
      service,
      ownerUserId,
      pendingStorage: operation.pending_storage ?? [],
      pendingAuthUsers: operation.pending_auth_users ?? [],
    });
  } catch (err) {
    manifest = {
      removedStorage: [],
      pendingStorage: operation.pending_storage ?? [],
      removedAuthUsers: [],
      pendingAuthUsers: operation.pending_auth_users ?? [],
      failedSteps: [
        {
          step: 'manifest',
          message: err instanceof Error ? err.message : 'Remote cleanup step failed.',
        },
      ],
    };
  }

  const { data, error } = await service.rpc('owner_data_cleanup_finish', {
    p_actor_user_id: ownerUserId,
    p_operation_id: operation.id,
    p_removed_storage: manifest.removedStorage,
    p_pending_storage: manifest.pendingStorage,
    p_removed_auth_user_ids: manifest.removedAuthUsers,
    p_pending_auth_users: manifest.pendingAuthUsers,
    p_failed_steps: manifest.failedSteps,
    p_error: manifest.failedSteps[0]?.message ?? null,
  });

  if (error || !data) {
    throw new Error(error?.message || 'Unable to record cleanup completion.');
  }

  return data as CleanupOperation;
}
