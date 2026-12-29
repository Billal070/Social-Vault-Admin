export type CleanupCategoryKey =
  | 'buyer_accounts'
  | 'products'
  | 'orders'
  | 'wallet'
  | 'deposits'
  | 'support'
  | 'notifications'
  | 'fulfillment'
  | 'coupons'
  | 'audit_logs';

export type CleanupMode = 'selective' | 'full_reset';

export type CleanupOperationStatus =
  | 'running'
  | 'db_completed'
  | 'completed'
  | 'partial_failure'
  | 'failed';

export interface CleanupStorageFile {
  bucket: string;
  path: string;
  sizeBytes: number;
}

export interface CleanupStorageBucketSummary {
  bucket: string;
  files: number;
  bytes: number;
}

export interface CleanupPreview {
  categories: CleanupCategoryKey[];
  counts: Record<string, number>;
  storage: {
    files: number;
    bytes: number;
    buckets: CleanupStorageBucketSummary[];
    paths: CleanupStorageFile[];
  };
  preserved: {
    ownerProfiles: number;
    ownerWallet: {
      profileExists: boolean;
      balanceUsdCents: number;
      transactionCount: number;
      willReset: boolean;
    };
    platformSettings: number;
    depositSettings: number;
    depositPaymentMethods: number;
    marketRates: number;
    deliveryTypes: number;
    inventorySyncSources: number;
    depositQrAndLogoBuckets: { objects: number };
  };
  unlinked: { inventory_sync_sources: number };
  warnings: string[];
}

export interface CleanupFailedStep {
  step: string;
  message: string;
  bucket?: string;
  userId?: string;
  path?: string;
}

export interface CleanupOperation {
  id: string;
  mode: CleanupMode;
  categories: CleanupCategoryKey[];
  status: CleanupOperationStatus;
  initiated_by: string;
  preview: CleanupPreview | Record<string, never>;
  deleted_counts: Record<string, number>;
  pending_storage: CleanupStorageFile[];
  pending_auth_users: string[];
  failed_steps: CleanupFailedStep[];
  storage_removed_files: number;
  storage_removed_bytes: number;
  auth_users_removed: number;
  error_message: string | null;
  started_at: string;
  completed_at: string | null;
  updated_at: string;
}

export interface CleanupExecuteInput {
  mode: CleanupMode;
  categories: CleanupCategoryKey[];
  confirmation: string;
}
