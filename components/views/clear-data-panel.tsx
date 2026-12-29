'use client';

import * as React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  HardDrive,
  History,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  useDataCleanupHistoryQuery,
  useDataCleanupPreviewMutation,
  useExecuteDataCleanupMutation,
  useRetryDataCleanupMutation,
} from '@/lib/queries/admin-queries';
import type {
  CleanupCategoryKey,
  CleanupMode,
  CleanupOperation,
  CleanupPreview,
  CleanupStorageBucketSummary,
} from '@/lib/types/clear-data';

interface CategoryDefinition {
  key: CleanupCategoryKey;
  name: string;
  description: string;
  dependencies: string;
  consequences: string;
  countKeys: string[];
  storageBuckets: string[];
}

const CATEGORIES: CategoryDefinition[] = [
  {
    key: 'orders',
    name: 'Orders & Commerce',
    description:
      'Orders, order items, platform child orders, refunds, disputes, allocations and coupon redemptions.',
    dependencies:
      'Recommended with Fulfillment and Wallet. Products can only be removed after order items are removed.',
    consequences:
      'Permanently removes all order history and linked buyer/refund records. Financial totals and analytics reset.',
    countKeys: ['orders', 'order_items', 'platform_child_orders', 'order_refunds', 'disputes'],
    storageBuckets: ['private-deliveries'],
  },
  {
    key: 'wallet',
    name: 'Wallet & Financial Ledger (Test Data)',
    description:
      'All wallet transactions, including ledger rows linked to orders, deposits and disputes.',
    dependencies:
      'May reset the Owner wallet test balance to $0; the Owner profile, role and credentials are never deleted.',
    consequences:
      'Resets every wallet balance to $0. Ledger immutability is bypassed only inside this Owner-authorized operation.',
    countKeys: ['wallet_transactions', 'wallet_balances_reset'],
    storageBuckets: [],
  },
  {
    key: 'deposits',
    name: 'Crypto Deposits',
    description:
      'Deposit requests, quotes and cancellation records, including linked proof files.',
    dependencies:
      'Deposit methods, settings, exchange rates, USDT address, Binance Pay, logos and QR assets are preserved.',
    consequences:
      'Removes deposit review history and proof attachments. Preserved payment configuration is untouched.',
    countKeys: ['crypto_deposit_requests', 'deposit_quotes', 'deposit_cancellations'],
    storageBuckets: ['deposit-proofs'],
  },
  {
    key: 'products',
    name: 'Products & Catalog',
    description:
      'Products, categories, specs, internal configs, stock adjustments and product/category images.',
    dependencies:
      'Blocked while order items exist unless Orders & Commerce is selected. Google Sheets sync sources are kept (only unlinked).',
    consequences:
      'Removes all catalog listings and category rows. External Google Sheets and inventory sync source config are not modified or cleared.',
    countKeys: ['products', 'categories', 'product_images', 'product_specs', 'product_internal_configs', 'product_stock_adjustments'],
    storageBuckets: ['product-images', 'category-images'],
  },
  {
    key: 'support',
    name: 'Support Tickets',
    description:
      'Support tickets, messages, events and attachment records with linked attachment files.',
    dependencies: 'Select Buyer Accounts only with all other buyer-linked categories selected too.',
    consequences:
      'Permanently deletes support conversations and their uploaded attachments.',
    countKeys: ['support_tickets', 'ticket_messages', 'ticket_events', 'ticket_attachments'],
    storageBuckets: ['support-attachments'],
  },
  {
    key: 'fulfillment',
    name: 'Fulfillment & Delivery Records',
    description:
      'Fulfillment jobs, delivery row reservations, private delivery files, allocations and vault test credentials.',
    dependencies:
      'Rows linked to orders are removed with Orders & Commerce as well. Delivery-type definitions stay intact.',
    consequences:
      'Removes delivery artifacts and private delivery files. Delivery-type configuration is preserved.',
    countKeys: ['fulfillment_jobs', 'delivery_row_reservations', 'private_delivery_files', 'vault_items', 'vault_item_secrets'],
    storageBuckets: ['private-deliveries'],
  },
  {
    key: 'notifications',
    name: 'Notifications',
    description: 'Buyer notifications and Admin notification feed records.',
    dependencies: 'None. Product/order/deposit records are not affected.',
    consequences: 'Clears the notification feeds for both Buyer and Admin. Announcements are not touched.',
    countKeys: ['notifications', 'admin_notifications'],
    storageBuckets: [],
  },
  {
    key: 'coupons',
    name: 'Coupons',
    description: 'Coupons and coupon redemption records.',
    dependencies: 'Redemptions linked to deleted orders are also removed by Orders & Commerce.',
    consequences: 'Removes promotional coupon codes and redemption history.',
    countKeys: ['coupons', 'coupon_redemptions'],
    storageBuckets: [],
  },
  {
    key: 'buyer_accounts',
    name: 'Buyer Accounts & Auth Users',
    description:
      'Non-Owner buyer profiles and their Supabase Auth accounts, wallets, quotes and notifications.',
    dependencies:
      'Requires Orders, Deposits, Support, Wallet, Fulfillment, Coupons and Notifications to also be selected. Owner account is never deleted.',
    consequences:
      'Permanently deletes all non-Owner buyer accounts and Auth users. Owner login, role, profile and password are preserved.',
    countKeys: ['profiles', 'wallets', 'notifications', 'deposit_quotes', 'deposit_cancellations'],
    storageBuckets: [],
  },
  {
    key: 'audit_logs',
    name: 'Audit Logs (Testing Records)',
    description: 'Historical application audit log entries outside the protected cleanup trail.',
    dependencies:
      'Cleanup operation history and data_cleanup.* audit entries are always preserved.',
    consequences:
      'Removes prior testing audit entries. Clear Data operation audit history remains protected.',
    countKeys: ['audit_logs'],
    storageBuckets: [],
  },
];

const ALL_KEYS = CATEGORIES.map((c) => c.key);

const COUNT_LABELS: Record<string, string> = {
  profiles: 'Buyer profiles removed',
  wallets: 'Buyer wallets removed',
  wallet_balances_reset: 'Wallet balances reset to $0',
  wallet_transactions: 'Wallet ledger entries removed',
  orders: 'Orders removed',
  order_items: 'Order items removed',
  platform_child_orders: 'Child orders removed',
  order_refunds: 'Refunds removed',
  disputes: 'Disputes removed',
  order_item_allocations: 'Order item allocations removed',
  delivery_row_reservations: 'Delivery reservations removed',
  private_delivery_files: 'Private delivery files removed',
  fulfillment_jobs: 'Fulfillment jobs removed',
  vault_items: 'Vault items removed',
  vault_item_secrets: 'Vault secrets removed',
  coupon_redemptions: 'Coupon redemptions removed',
  coupons: 'Coupons removed',
  notifications: 'Buyer notifications removed',
  admin_notifications: 'Admin notifications removed',
  support_tickets: 'Support tickets removed',
  ticket_messages: 'Ticket messages removed',
  ticket_events: 'Ticket events removed',
  ticket_attachments: 'Ticket attachments removed',
  deposit_cancellations: 'Deposit cancellations removed',
  crypto_deposit_requests: 'Crypto deposit requests removed',
  deposit_quotes: 'Deposit quotes removed',
  products: 'Products removed',
  categories: 'Categories removed',
  product_images: 'Product images removed',
  product_specs: 'Product specs removed',
  product_internal_configs: 'Product internal configs removed',
  product_stock_adjustments: 'Stock adjustments removed',
  audit_logs: 'Audit log entries removed',
  inventory_sync_sources_unlinked: 'Sheets sync sources unlinked (config kept)',
};

const CATEGORY_STORAGE_BUCKETS: Record<string, string[]> = {
  orders: ['private-deliveries'],
  wallet: [],
  deposits: ['deposit-proofs'],
  products: ['product-images', 'category-images'],
  support: ['support-attachments'],
  fulfillment: ['private-deliveries'],
  notifications: [],
  coupons: [],
  buyer_accounts: [],
  audit_logs: [],
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString();
}

function categoryCount(preview: CleanupPreview, keys: string[]): number {
  const counts = preview?.counts ?? {};
  return keys.reduce((sum, key) => sum + (Number(counts[key]) || 0), 0);
}

function storageFilesForCategory(
  preview: CleanupPreview,
  buckets: string[]
): number {
  const bucketList = Array.isArray(preview?.storage?.buckets)
    ? preview.storage.buckets
    : [];
  return bucketList
    .filter((b: CleanupStorageBucketSummary) => buckets.includes(b.bucket))
    .reduce((sum, b) => sum + (Number(b.files) || 0), 0);
}

function statusBadge(status: CleanupOperation['status']) {
  const config: Record<CleanupOperation['status'], { label: string; className: string }> = {
    running: {
      label: 'Running',
      className: 'border-primary/40 bg-primary/10 text-primary',
    },
    db_completed: {
      label: 'DB complete — remote steps pending',
      className: 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400',
    },
    completed: {
      label: 'Completed',
      className: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    },
    partial_failure: {
      label: 'Partial failure',
      className: 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400',
    },
    failed: {
      label: 'Failed / rolled back',
      className: 'border-destructive/40 bg-destructive/10 text-destructive',
    },
  };
  const c = config[status] ?? config.running;
  return (
    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${c.className}`}>
      {c.label}
    </span>
  );
}

function OperationSummary({
  operation,
  onRetry,
  retrying,
}: {
  operation: CleanupOperation;
  onRetry?: (operationId: string) => void;
  retrying?: boolean;
}) {
  const counts =
    operation.deleted_counts && typeof operation.deleted_counts === 'object'
      ? operation.deleted_counts
      : {};
  const countEntries = Object.entries(counts).filter(
    ([key, value]) => Number(value) > 0 && COUNT_LABELS[key]
  );
  const categories = Array.isArray(operation.categories) ? operation.categories : [];
  const pendingStorage = Array.isArray(operation.pending_storage)
    ? operation.pending_storage
    : [];
  const pendingAuthUsers = Array.isArray(operation.pending_auth_users)
    ? operation.pending_auth_users
    : [];
  const failedSteps = Array.isArray(operation.failed_steps) ? operation.failed_steps : [];
  const canRetry =
    Boolean(onRetry) &&
    (operation.status === 'db_completed' || operation.status === 'partial_failure') &&
    (pendingStorage.length > 0 ||
      pendingAuthUsers.length > 0 ||
      operation.status === 'db_completed');

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {statusBadge(operation.status)}
          <span className="font-mono text-[11px] text-muted-foreground">
            {operation.mode === 'full_reset' ? 'Full Testing Reset' : 'Selective Cleanup'}
          </span>
        </div>
        <span className="text-[11px] text-muted-foreground">
          {formatDate(operation.started_at)}
        </span>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {categories.map((key) => (
          <span key={key} className="rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            {CATEGORIES.find((c) => c.key === key)?.name ?? key}
          </span>
        ))}
      </div>

      {operation.error_message && (
        <p className="rounded border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive">
          {operation.error_message}
        </p>
      )}

      {countEntries.length > 0 && (
        <div className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
          {countEntries.map(([key, value]) => (
            <div key={key} className="flex items-center justify-between gap-3 border-b border-border/60 py-0.5">
              <span className="text-muted-foreground">{COUNT_LABELS[key]}</span>
              <span className="font-mono tabular-nums text-foreground">{value}</span>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[11px] text-muted-foreground">
        <span>
          Storage removed:{' '}
          <strong className="font-mono text-foreground">{operation.storage_removed_files}</strong>{' '}
          files ({formatBytes(operation.storage_removed_bytes)})
        </span>
        <span>
          Auth users removed:{' '}
          <strong className="font-mono text-foreground">{operation.auth_users_removed}</strong>
        </span>
        {pendingStorage.length > 0 && (
          <span className="text-amber-600 dark:text-amber-400">
            Pending storage files: {pendingStorage.length}
          </span>
        )}
        {pendingAuthUsers.length > 0 && (
          <span className="text-amber-600 dark:text-amber-400">
            Pending Auth users: {pendingAuthUsers.length}
          </span>
        )}
      </div>

      {failedSteps.length > 0 && (
        <div className="space-y-1 rounded border border-amber-500/30 bg-amber-500/10 p-3">
          <p className="font-semibold text-amber-700 dark:text-amber-400">Failed or pending steps</p>
          {failedSteps.map((step, index) => (
            <p key={`${step.step}-${index}`} className="text-[11px] text-amber-700 dark:text-amber-300">
              [{step.step}
              {step.bucket ? `:${step.bucket}` : ''}] {step.message}
            </p>
          ))}
        </div>
      )}

      {canRetry && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8"
          disabled={retrying}
          onClick={() => onRetry?.(operation.id)}
        >
          {retrying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
          {retrying ? 'Retrying…' : 'Retry pending steps'}
        </Button>
      )}
    </div>
  );
}

export function ClearDataPanel() {
  const historyQuery = useDataCleanupHistoryQuery();
  const previewMutation = useDataCleanupPreviewMutation();
  const executeMutation = useExecuteDataCleanupMutation();
  const retryMutation = useRetryDataCleanupMutation();

  const [mode, setMode] = React.useState<CleanupMode>('selective');
  const [selected, setSelected] = React.useState<CleanupCategoryKey[]>([]);
  const [preview, setPreview] = React.useState<CleanupPreview | null>(null);
  const [previewKey, setPreviewKey] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [confirmation, setConfirmation] = React.useState('');
  const [result, setResult] = React.useState<CleanupOperation | null>(null);
  const [retryingId, setRetryingId] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const canonicalSelection = React.useMemo(
    () => ALL_KEYS.filter((key) => selected.includes(key)),
    [selected]
  );
  const currentKey = React.useMemo(
    () => `${mode}:${mode === 'full_reset' ? ALL_KEYS.join(',') : canonicalSelection.join(',')}`,
    [mode, canonicalSelection]
  );
  const previewFresh = preview !== null && previewKey === currentKey;
  const expectedPhrase = mode === 'full_reset' ? 'FULL TESTING RESET' : 'DELETE SELECTED DATA';
  const phraseMatches = confirmation.trim() === expectedPhrase;
  const busy =
    previewMutation.isPending || executeMutation.isPending || retryMutation.isPending;

  const invalidatePreview = () => {
    setPreview(null);
    setPreviewKey(null);
    setConfirmation('');
  };

  const handleModeChange = (nextMode: CleanupMode) => {
    if (nextMode === mode) return;
    setMode(nextMode);
    setSelected(nextMode === 'full_reset' ? [...ALL_KEYS] : []);
    invalidatePreview();
    setResult(null);
  };

  const toggleCategory = (key: CleanupCategoryKey) => {
    if (mode === 'full_reset') return;
    setSelected((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
    invalidatePreview();
  };

  const handleDryRun = async () => {
    if (canonicalSelection.length === 0) {
      toast.error('Select at least one category before running Dry Run.');
      return;
    }
    setActionError(null);
    const outcome = await previewMutation.mutateAsync(canonicalSelection);
    if (!outcome.ok) {
      setActionError(outcome.message);
      toast.error('Dry Run failed', { description: outcome.message });
      return;
    }
    setPreview(outcome.data);
    setPreviewKey(currentKey);
    setConfirmation('');
    toast.success('Dry Run complete — no data was changed.');
  };

  const openConfirm = () => {
    if (!previewFresh) {
      toast.error('Run Dry Run again for the current selection before cleanup.');
      return;
    }
    setConfirmation('');
    setDialogOpen(true);
  };

  const handleExecute = async () => {
    if (!previewFresh || !phraseMatches) return;
    setActionError(null);
    const outcome = await executeMutation.mutateAsync({
      mode,
      categories: mode === 'full_reset' ? [] : canonicalSelection,
      confirmation: confirmation.trim(),
    });
    if (!outcome.ok) {
      setActionError(outcome.message);
      toast.error('Cleanup failed', { description: outcome.message });
      return;
    }
    setResult(outcome.data);
    setDialogOpen(false);
    setConfirmation('');
    setPreview(null);
    setPreviewKey(null);
    if (outcome.data.status === 'completed') {
      toast.success('Cleanup completed.', {
        description: `Storage removed: ${outcome.data.storage_removed_files} files. Auth users removed: ${outcome.data.auth_users_removed}.`,
      });
    } else {
      toast.warning('Cleanup completed with pending remote steps.', {
        description: 'Use Retry pending steps to finish Storage/Auth removal.',
      });
    }
  };

  const handleRetry = async (operationId: string) => {
    setRetryingId(operationId);
    setActionError(null);
    try {
      const outcome = await retryMutation.mutateAsync(operationId);
      if (!outcome.ok) {
        setActionError(outcome.message);
        toast.error('Retry failed', { description: outcome.message });
        return;
      }
      setResult(outcome.data);
      if (outcome.data.status === 'completed') {
        toast.success('Pending steps retried and completed.');
      } else {
        toast.warning('Retry finished with remaining pending steps.');
      }
    } finally {
      setRetryingId(null);
    }
  };

  const history = Array.isArray(historyQuery.data) ? historyQuery.data : [];
  const previewCounts =
    preview?.counts && typeof preview.counts === 'object' ? preview.counts : {};
  const previewWarnings = Array.isArray(preview?.warnings) ? preview.warnings : [];
  const previewStorage = preview?.storage ?? {
    files: 0,
    bytes: 0,
    buckets: [],
    paths: [],
  };
  const previewBuckets = Array.isArray(previewStorage.buckets)
    ? previewStorage.buckets
    : [];
  const preserved = preview?.preserved;
  const ownerWallet = preserved?.ownerWallet;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-border bg-card p-5 sm:p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
            <Database className="h-4 w-4" />
          </div>
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-foreground">Clear Data</h2>
            <p className="text-xs text-muted-foreground">
              Owner-only data management for Selective Cleanup or a Full Testing Reset.
              Dry Run is mandatory and read-only; execution is transactional, audited, and
              cleans only linked Storage files and non-Owner Auth users.
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <Label className="text-xs">Cleanup mode</Label>
          <div className="inline-flex rounded-lg border border-border bg-muted p-1" role="group" aria-label="Cleanup mode">
            {(
              [
                { value: 'selective', label: 'Selective Cleanup' },
                { value: 'full_reset', label: 'Full Testing Reset' },
              ] as const
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => handleModeChange(option.value)}
                disabled={busy}
                aria-pressed={mode === option.value}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  mode === option.value
                    ? 'bg-card text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          {mode === 'full_reset' && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-semibold">Full Testing Reset removes all records in scope</p>
                <p className="mt-0.5 text-[11px]">
                  This deletes every selected/test and real record in the categories below (except
                  protected Owner identity and preserved configuration). It is not limited to records
                  marked as test data. External Google Sheets and their rows are never modified.
                </p>
              </div>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label className="text-xs">Categories</Label>
            <span className="text-[11px] text-muted-foreground">
              {mode === 'full_reset' ? ALL_KEYS.length : canonicalSelection.length} selected
            </span>
          </div>

          <div className="divide-y divide-border rounded-lg border border-border">
            {CATEGORIES.map((category) => {
              const checked =
                mode === 'full_reset' || selected.includes(category.key);
              const count = previewFresh ? categoryCount(preview, category.countKeys) : null;
              const buckets = CATEGORY_STORAGE_BUCKETS[category.key] ?? [];
              const storageFiles = previewFresh
                ? storageFilesForCategory(preview, buckets)
                : null;

              return (
                <label
                  key={category.key}
                  className={`flex items-start gap-3 px-4 py-3 ${
                    mode === 'full_reset' ? 'cursor-default' : 'cursor-pointer hover:bg-muted/40'
                  }`}
                >
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-border accent-primary"
                    checked={checked}
                    disabled={mode === 'full_reset' || busy}
                    onChange={() => toggleCategory(category.key)}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        {category.name}
                      </span>
                      <span className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {count === null
                          ? 'Run Dry Run to count'
                          : `${count.toLocaleString()} record${count === 1 ? '' : 's'}`}
                      </span>
                      {storageFiles !== null && buckets.length > 0 && (
                        <span className="inline-flex items-center gap-1 rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          <HardDrive className="h-3 w-3" />
                          {storageFiles} linked file{storageFiles === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      {category.description}
                    </p>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      <span className="font-medium text-foreground/80">Dependencies:</span>{' '}
                      {category.dependencies}
                    </p>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      <span className="font-medium text-foreground/80">Consequences:</span>{' '}
                      {category.consequences}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleDryRun}
            disabled={busy || canonicalSelection.length === 0}
          >
            {previewMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {previewMutation.isPending ? 'Running Dry Run…' : 'Run Dry Run'}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={openConfirm}
            disabled={busy || !previewFresh}
          >
            <Trash2 className="h-3.5 w-3.5" />
            {mode === 'full_reset' ? 'Start Full Testing Reset…' : 'Start Selected Cleanup…'}
          </Button>
          {preview !== null && !previewFresh && (
            <span className="text-[11px] text-amber-600 dark:text-amber-400">
              Selection changed — run Dry Run again.
            </span>
          )}
        </div>

        {actionError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{actionError}</span>
          </div>
        )}

        {previewFresh && preview && (
          <div className="space-y-4 rounded-lg border border-border bg-muted/30 p-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <p className="text-xs font-semibold text-foreground">
                Dry Run Preview (read-only — nothing has been changed)
              </p>
            </div>

            {previewWarnings.length > 0 && (
              <div className="space-y-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
                {previewWarnings.map((warning, index) => (
                  <p key={index} className="flex items-start gap-2 text-[11px] text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {warning}
                  </p>
                ))}
              </div>
            )}

            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Records that would be deleted
              </p>
              <div className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">
                {Object.entries(previewCounts)
                  .filter(([, value]) => Number(value) > 0)
                  .map(([key, value]) => (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-3 border-b border-border/60 py-1 text-xs"
                    >
                      <span className="text-muted-foreground">
                        {COUNT_LABELS[key] ?? key}
                      </span>
                      <span className="font-mono tabular-nums text-foreground">
                        {(Number(value) || 0).toLocaleString()}
                      </span>
                    </div>
                  ))}
                {Object.values(previewCounts).every((v) => Number(v) === 0) && (
                  <p className="text-xs text-muted-foreground">
                    No matching records for the selected categories.
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Linked Storage files (verified paths only)
              </p>
              <p className="text-xs text-foreground">
                {Number(previewStorage.files) || 0} file
                {(Number(previewStorage.files) || 0) === 1 ? '' : 's'} ·{' '}
                {formatBytes(Number(previewStorage.bytes) || 0)}
              </p>
              {previewBuckets.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {previewBuckets.map((bucket) => (
                    <span
                      key={bucket.bucket}
                      className="rounded border border-border bg-card px-2 py-1 font-mono text-[10px] text-muted-foreground"
                    >
                      {bucket.bucket}: {Number(bucket.files) || 0} file
                      {(Number(bucket.files) || 0) === 1 ? '' : 's'} ·{' '}
                      {formatBytes(Number(bucket.bytes) || 0)}
                    </span>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-muted-foreground">
                deposit-logos and deposit-qr configuration assets are never part of the manifest.
              </p>
            </div>

            <div className="space-y-1.5 rounded-lg border border-border bg-card p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Preserved after cleanup
              </p>
              <ul className="grid grid-cols-1 gap-1 text-[11px] text-muted-foreground sm:grid-cols-2">
                <li>Owner profile &amp; auth identity: {preserved?.ownerProfiles ?? '—'} kept</li>
                <li>
                  Owner wallet:{' '}
                  {ownerWallet?.willReset
                    ? `test balance $${((Number(ownerWallet.balanceUsdCents) || 0) / 100).toFixed(2)} and ${Number(ownerWallet.transactionCount) || 0} ledger entries reset (profile kept)`
                    : `balance $${((Number(ownerWallet?.balanceUsdCents) || 0) / 100).toFixed(2)} untouched`}
                </li>
                <li>Platform settings rows: {preserved?.platformSettings ?? '—'}</li>
                <li>Deposit settings rows: {preserved?.depositSettings ?? '—'}</li>
                <li>Deposit payment methods (address/Binance Pay/QR/logo): {preserved?.depositPaymentMethods ?? '—'}</li>
                <li>Exchange rates rows: {preserved?.marketRates ?? '—'}</li>
                <li>Delivery type definitions: {preserved?.deliveryTypes ?? '—'}</li>
                <li>Google Sheets sync source configs: {preserved?.inventorySyncSources ?? '—'}</li>
                <li>Deposit QR/logo bucket objects: {preserved?.depositQrAndLogoBuckets?.objects ?? '—'}</li>
                <li>Google Sheets / external spreadsheets: never modified</li>
              </ul>
              {(Number(preview?.unlinked?.inventory_sync_sources) || 0) > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  {Number(preview?.unlinked?.inventory_sync_sources) || 0} inventory sync source row
                  {(Number(preview?.unlinked?.inventory_sync_sources) || 0) === 1 ? '' : 's'} will
                  only be unlinked from deleted products; sync configuration is kept.
                </p>
              )}
            </div>

            <p className="text-[11px] text-muted-foreground">
              Totals are deduplicated across categories. Cleanup execution repeats the Dry Run
              inside the transaction and stores the actual manifest in protected operation history.
            </p>
          </div>
        )}
      </div>

      {result && (
        <div className="rounded-xl border border-border bg-card p-5 space-y-3">
          <div className="flex items-center gap-2">
            {result.status === 'completed' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            )}
            <h2 className="text-sm font-semibold text-foreground">Latest Cleanup Result</h2>
          </div>
          <OperationSummary
            operation={result}
            onRetry={handleRetry}
            retrying={retryingId === result.id}
          />
        </div>
      )}

      {executeMutation.isPending && (
        <div className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-4 py-3 text-xs text-primary">
          <Loader2 className="h-4 w-4 animate-spin" />
          Executing cleanup: deleting database records, then removing verified Storage files and
          non-Owner Auth users…
        </div>
      )}

      <div className="rounded-xl border border-border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold text-foreground">Cleanup History</h2>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8"
            onClick={() => historyQuery.refetch()}
            disabled={historyQuery.isFetching}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${historyQuery.isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
        <p className="text-[11px] text-muted-foreground">
          Protected operation history records the Owner, categories, Dry Run preview counts,
          actual deletion counts, Storage/Auth results, failed steps and timestamps. It is kept
          even when testing audit records are cleaned.
        </p>

        {historyQuery.isLoading ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Loading cleanup history…
          </div>
        ) : historyQuery.isError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
          >
            <span>
              Could not load cleanup history:{' '}
              {historyQuery.error instanceof Error
                ? historyQuery.error.message
                : 'Unexpected server response.'}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() => historyQuery.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : history.length === 0 ? (
          <p className="text-xs text-muted-foreground">No cleanup operations recorded yet.</p>
        ) : (
          <div className="space-y-3">
            {history.map((operation) => (
              <OperationSummary
                key={operation.id}
                operation={operation}
                onRetry={handleRetry}
                retrying={retryingId === operation.id}
              />
            ))}
          </div>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={(open) => !executeMutation.isPending && setDialogOpen(open)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-destructive" />
              Confirm {mode === 'full_reset' ? 'Full Testing Reset' : 'Selected Cleanup'}
            </DialogTitle>
            <DialogDescription>
              Step 2 of 2 — review the Dry Run and type the exact confirmation phrase.
              Database deletion runs atomically and is immediately followed by linked Storage and
              non-Owner Auth user removal.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 text-xs">
            <div className="rounded-lg border border-border bg-muted/40 p-3 space-y-1">
              <p>
                Mode:{' '}
                <strong className="text-foreground">
                  {mode === 'full_reset' ? 'Full Testing Reset' : 'Selective Cleanup'}
                </strong>
              </p>
              <p>
                Categories:{' '}
                <strong className="text-foreground">
                  {mode === 'full_reset' ? ALL_KEYS.length : canonicalSelection.length}
                </strong>
              </p>
              {preview && (
                <>
                  <p>
                    Dry Run records:{' '}
                    <strong className="font-mono text-foreground">
                      {Object.values(previewCounts)
                        .reduce((sum, value) => sum + (Number(value) || 0), 0)
                        .toLocaleString()}
                    </strong>
                  </p>
                  <p>
                    Linked Storage files:{' '}
                    <strong className="font-mono text-foreground">
                      {Number(previewStorage.files) || 0} (
                      {formatBytes(Number(previewStorage.bytes) || 0)})
                    </strong>
                  </p>
                </>
              )}
              <p className="text-[11px] text-muted-foreground">
                Owner identity, platform/deposit/sheets configuration, delivery types, maintenance
                mode and payment logos/QR assets are preserved.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cleanup-confirmation" className="text-xs">
                Type <span className="font-mono font-semibold text-foreground">{expectedPhrase}</span>{' '}
                to confirm
              </Label>
              <Input
                id="cleanup-confirmation"
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                disabled={executeMutation.isPending}
                placeholder={expectedPhrase}
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={executeMutation.isPending}
              onClick={() => setDialogOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={!phraseMatches || !previewFresh || executeMutation.isPending}
              onClick={handleExecute}
            >
              {executeMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
              {executeMutation.isPending
                ? 'Running cleanup…'
                : mode === 'full_reset'
                  ? 'Execute Full Testing Reset'
                  : 'Execute Selected Cleanup'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
