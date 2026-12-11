'use client';

import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import {
  Ban,
  Copy,
  Download,
  Eye,
  FileKey2,
  FileSpreadsheet,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Upload,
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { TableCell, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  DataTablePanel,
  FieldError,
  PageHeader,
  SearchInput,
  SegmentedFilter,
} from '@/components/admin/shared';
import {
  useCreateInventorySyncSourceMutation,
  useExportVaultItemsMutation,
  useImportVaultBatchMutation,
  useInventorySyncSourcesQuery,
  useProductsQuery,
  useRevealVaultSecretMutation,
  useRotateVaultKeysMutation,
  useToggleInventorySyncSourceMutation,
  useTriggerGoogleSheetSyncMutation,
  useUpdateVaultItemStatusMutation,
  useVaultItemsQuery,
} from '@/lib/queries/admin-queries';
import {
  inventorySyncSourceFormSchema,
  type InventorySyncSourceFormValues,
} from '@/lib/schemas/admin';
import { useWorkspaceStore } from '@/lib/store/workspace-store';
import type {
  VaultExportPayload,
  VaultItemStatus,
  VaultItemSummary,
  VaultSecretPayload,
} from '@/lib/types/admin';
import { VAULT_TEMPLATES, validateVaultBatchLines } from '@/lib/vault/parser';

const VAULT_STATUS_OPTIONS: { label: string; value: VaultItemStatus | 'all' }[] = [
  { label: 'All', value: 'all' },
  { label: 'Available', value: 'available' },
  { label: 'Reserved', value: 'reserved' },
  { label: 'Delivered', value: 'delivered' },
  { label: 'Quarantined', value: 'quarantined' },
];

const VAULT_COLUMNS = [
  { key: 'select', label: 'Select' },
  { key: 'id', label: 'Vault Item ID' },
  { key: 'product', label: 'Linked Product' },
  { key: 'source', label: 'Batch / Source' },
  { key: 'identifier', label: 'Masked Identifier' },
  { key: 'privateFile', label: 'Private File' },
  { key: 'status', label: 'Status' },
  { key: 'actions', label: 'Protected Actions', align: 'right' as const },
];

const SYNC_COLUMNS = [
  { key: 'label', label: 'Sync Mapping' },
  { key: 'sheet', label: 'Spreadsheet / Tab (Internal)' },
  { key: 'product', label: 'Target Product' },
  { key: 'enabled', label: 'Enabled' },
  { key: 'syncedAt', label: 'Last Sync' },
  { key: 'status', label: 'State' },
  { key: 'actions', label: 'Action', align: 'right' as const },
];

const DEFAULT_SYNC_SOURCE_VALUES: InventorySyncSourceFormValues = {
  label: '',
  spreadsheetId: '',
  sheetTabName: 'Inventory',
  targetProductId: '',
  sourceRecordIdCol: 'record_id',
  usernameCol: 'username',
  passwordCol: 'password',
  statusCol: 'status',
  orderIdCol: 'order_id',
  buyerIdCol: 'buyer_id',
  emailCol: 'email',
  emailPasswordCol: 'email_password',
  twoFactorSecretCol: 'two_factor_secret',
  recoveryInfoCol: 'recovery_info',
  isEnabled: true,
};

export function VaultView() {
  const [search, setSearch] = React.useState('');
  const [status, setStatus] = React.useState<VaultItemStatus | 'all'>('all');
  const [validatorOpen, setValidatorOpen] = React.useState(false);
  const [selectedProductId, setSelectedProductId] = React.useState('');
  const [batchCode, setBatchCode] = React.useState('');

  // Ephemeral in-memory state ONLY. Never stored in browser storage, Zustand, or logs.
  const [templateId, setTemplateId] = React.useState<'fb-standard-4' | 'fb-2fa-5' | 'fb-full-6'>(
    'fb-2fa-5'
  );
  const [ephemeralRawInput, setEphemeralRawInput] = React.useState('');

  // Protected Reveal dialog state (strictly ephemeral memory)
  const [revealTarget, setRevealTarget] = React.useState<VaultItemSummary | null>(null);
  const [revealReason, setRevealReason] = React.useState('');
  const [revealedSecret, setRevealedSecret] = React.useState<VaultSecretPayload | null>(null);

  // Scoped Audit Export state (strictly ephemeral memory, max 50 items)
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [exportOpen, setExportOpen] = React.useState(false);
  const [exportReason, setExportReason] = React.useState('');
  const [exportedPayload, setExportedPayload] = React.useState<VaultExportPayload | null>(null);

  // Google Sheets sync source modal
  const [syncSourceModalOpen, setSyncSourceModalOpen] = React.useState(false);

  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const vaultQuery = useVaultItemsQuery({ search, status });
  const syncQuery = useInventorySyncSourcesQuery();
  const productsQuery = useProductsQuery({ status: 'all' });

  const importMutation = useImportVaultBatchMutation();
  const revealMutation = useRevealVaultSecretMutation();
  const exportMutation = useExportVaultItemsMutation();
  const statusMutation = useUpdateVaultItemStatusMutation();
  const rotateKeysMutation = useRotateVaultKeysMutation();
  const syncSheetMutation = useTriggerGoogleSheetSyncMutation();
  const createSyncSourceMutation = useCreateInventorySyncSourceMutation();
  const toggleSyncSourceMutation = useToggleInventorySyncSourceMutation();

  const syncSourceForm = useForm<InventorySyncSourceFormValues>({
    resolver: zodResolver(inventorySyncSourceFormSchema),
    defaultValues: DEFAULT_SYNC_SOURCE_VALUES,
  });

  const isConnected = vaultQuery.data?.meta.backendStatus === 'connected';
  const selectedTemplate =
    VAULT_TEMPLATES.find((item) => item.id === templateId) ?? VAULT_TEMPLATES[0];

  const validationSummary = React.useMemo(
    () => validateVaultBatchLines(ephemeralRawInput, selectedTemplate),
    [ephemeralRawInput, selectedTemplate]
  );

  const handleValidatorOpenChange = (open: boolean) => {
    if (!open) {
      setEphemeralRawInput('');
      setBatchCode('');
    }
    setValidatorOpen(open);
  };

  const handleCloseReveal = () => {
    setRevealTarget(null);
    setRevealReason('');
    setRevealedSecret(null);
  };

  const handleCloseExport = () => {
    setExportOpen(false);
    setExportReason('');
    setExportedPayload(null);
  };

  React.useEffect(() => {
    return () => {
      setEphemeralRawInput('');
      setRevealedSecret(null);
      setExportedPayload(null);
    };
  }, []);

  const toggleSelectItem = (id: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(id)) {
        return prev.filter((item) => item !== id);
      }
      if (prev.length >= 50) {
        toast.error('Maximum 50 vault items can be selected per scoped audit export.');
        return prev;
      }
      return [...prev, id];
    });
  };

  const handleClearBuffer = () => {
    setEphemeralRawInput('');
    toast.info('Sensitive buffer cleared from memory');
  };

  const handleEncryptedImport = async () => {
    if (!selectedProductId) {
      toast.error('Select a target product before encrypting and importing.');
      return;
    }
    if (validationSummary.validCount === 0 || validationSummary.invalidCount > 0) {
      toast.error('Fix all format errors before importing.');
      return;
    }

    const res = await importMutation.mutateAsync({
      productId: selectedProductId,
      templateId,
      batchCode: batchCode.trim() || undefined,
      rawLines: ephemeralRawInput,
    });

    if (res.ok) {
      toast.success(`Encrypted & imported ${res.data.importedCount} vault item(s)`, {
        description: `Batch code: ${res.data.batchCode}`,
      });
      handleValidatorOpenChange(false);
    } else if (res.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Supabase backend not connected', { description: res.message });
    } else {
      toast.error('Encrypted batch import failed', { description: res.message });
    }
  };

  const handleRevealSubmit = async () => {
    if (!revealTarget || revealReason.trim().length < 5) {
      toast.error('Enter an audit reason (minimum 5 characters).');
      return;
    }

    const res = await revealMutation.mutateAsync({
      vaultItemId: revealTarget.id,
      reason: revealReason.trim(),
    });

    if (res.ok) {
      setRevealedSecret(res.data);
      toast.success('Credential decrypted (critical audit log recorded)');
    } else {
      toast.error('Reveal denied', { description: res.message });
    }
  };

  const handleExportSubmit = async () => {
    if (selectedIds.length === 0) {
      toast.error('Select at least one vault item to export.');
      return;
    }
    if (exportReason.trim().length < 6) {
      toast.error('Enter an audit reason (minimum 6 characters).');
      return;
    }

    const res = await exportMutation.mutateAsync({
      vaultItemIds: selectedIds,
      reason: exportReason.trim(),
    });

    if (res.ok) {
      setExportedPayload(res.data);
      toast.success(`Decrypted ${res.data.exportedCount} item(s) (critical audit log recorded)`);
    } else if (res.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Supabase backend not connected', { description: res.message });
    } else {
      toast.error('Scoped export failed', { description: res.message });
    }
  };

  const handleDownloadExport = () => {
    if (!exportedPayload) return;
    const blob = new Blob([exportedPayload.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `social-vault-audit-export-${exportedPayload.auditLogId.slice(0, 8)}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleToggleQuarantine = async (item: VaultItemSummary) => {
    const nextStatus = item.status === 'quarantined' ? 'available' : 'quarantined';
    const res = await statusMutation.mutateAsync({
      vaultItemId: item.id,
      status: nextStatus,
    });

    if (res.ok) {
      toast.success(
        nextStatus === 'quarantined'
          ? 'Vault item quarantined'
          : 'Vault item restored to available stock'
      );
    } else if (res.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Supabase backend not connected', { description: res.message });
    } else {
      toast.error('Status update failed', { description: res.message });
    }
  };

  const handleRotateKeys = async () => {
    const res = await rotateKeysMutation.mutateAsync();
    if (res.ok) {
      toast.success(
        `Rotated ${res.data.rotatedCount} secret(s) to Key v${res.data.activeKeyVersion}`,
        {
          description: `${res.data.remainingOldVersionCount} old-version secret(s) remaining.`,
        }
      );
    } else if (res.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Supabase backend not connected', { description: res.message });
    } else {
      toast.error('Key rotation failed', { description: res.message });
    }
  };

  const handleTriggerSheetSync = async (syncSourceId: string) => {
    const res = await syncSheetMutation.mutateAsync(syncSourceId);
    if (res.ok) {
      toast.success(`Imported ${res.data.imported} row(s) from Google Sheets`, {
        description: `Scanned ${res.data.scanned}, skipped ${res.data.skipped}, failed ${res.data.failed}.`,
      });
    } else {
      toast.error('Google Sheets sync failed', { description: res.message });
    }
  };

  const handleCreateSyncSource = async (values: InventorySyncSourceFormValues) => {
    const res = await createSyncSourceMutation.mutateAsync(values);
    if (res.ok) {
      toast.success('Google Sheets sync source created');
      syncSourceForm.reset(DEFAULT_SYNC_SOURCE_VALUES);
      setSyncSourceModalOpen(false);
    } else if (res.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Supabase backend not connected', { description: res.message });
    } else {
      toast.error('Failed to create sync source', { description: res.message });
    }
  };

  const handleToggleSyncSource = async (id: string, isEnabled: boolean) => {
    const res = await toggleSyncSourceMutation.mutateAsync({ syncSourceId: id, isEnabled });
    if (res.ok) {
      toast.success(isEnabled ? 'Sync source enabled' : 'Sync source paused');
    } else if (res.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Supabase backend not connected', { description: res.message });
    } else {
      toast.error('Failed to update sync source', { description: res.message });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Credential Vault"
        description="High-sensitivity inventory management for social accounts, paired emails, recovery data, and 2FA secrets. Protected reveal and export require server-side authorization."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isConnected && selectedIds.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9"
                onClick={() => {
                  setExportReason('');
                  setExportedPayload(null);
                  setExportOpen(true);
                }}
              >
                <Download className="h-4 w-4" />
                <span>Audit Export ({selectedIds.length})</span>
              </Button>
            )}
            {isConnected && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9"
                disabled={rotateKeysMutation.isPending}
                onClick={handleRotateKeys}
              >
                <RefreshCw className="h-4 w-4" />
                <span>Rotate Keys</span>
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              className="h-9"
              onClick={() => setValidatorOpen(true)}
            >
              <KeyRound className="h-4 w-4" />
              <span>{isConnected ? 'Import & Encrypt Batch' : 'Validate Batch Format'}</span>
            </Button>
          </div>
        }
      />

      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
              <Lock className="h-4 w-4" />
            </div>
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-foreground">
                Minimum Exposure & AES-256-GCM Encryption Architecture
              </h2>
              <p className="text-xs leading-relaxed text-muted-foreground max-w-3xl">
                Raw usernames, passwords, email logins, recovery keys, and 2FA secrets are never
                returned in list queries, never cached in browser storage, and never written to
                client logs. Server-side AES-256-GCM encryption uses random 12-byte IVs, row-bound
                AAD, and mandatory critical audit logging before every reveal or export.
              </p>
            </div>
          </div>
          <span className="font-mono text-[11px] text-muted-foreground whitespace-nowrap shrink-0">
            Reveal / Export: server-gated
          </span>
        </div>
      </div>

      <Tabs defaultValue="pool">
        <TabsList>
          <TabsTrigger value="pool">Vault Stock Pool</TabsTrigger>
          <TabsTrigger value="sources">Google Sheets & Private Files</TabsTrigger>
        </TabsList>

        <TabsContent value="pool" className="space-y-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <SearchInput
              value={search}
              onChange={setSearch}
              placeholder="Search vault ID, product, or batch code..."
              ariaLabel="Search credential vault"
            />
            <SegmentedFilter
              ariaLabel="Filter vault stock by status"
              options={VAULT_STATUS_OPTIONS}
              value={status}
              onChange={setStatus}
            />
          </div>

          <DataTablePanel
            columns={VAULT_COLUMNS}
            isLoading={vaultQuery.isPending || previewSkeletons}
            isEmpty={!vaultQuery.data || vaultQuery.data.items.length === 0}
            emptyIcon={KeyRound}
            emptyTitle="No encrypted vault records loaded"
            emptyDescription="List views display masked identifiers and batch metadata only. Connect Supabase PostgreSQL and encrypted vault endpoints to import, inspect, or audit-reveal live inventory."
            emptyAction={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setValidatorOpen(true)}
              >
                <KeyRound className="h-4 w-4" />
                <span>
                  {isConnected ? 'Import Encrypted Batch' : 'Open In-Memory Format Validator'}
                </span>
              </Button>
            }
          >
            {vaultQuery.data?.items.map((item) => {
              const isSelected = selectedIds.includes(item.id);
              const canToggleQuarantine =
                item.status === 'available' || item.status === 'quarantined';
              return (
                <TableRow key={item.id}>
                  <TableCell>
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelectItem(item.id)}
                      aria-label={`Select vault item ${item.id.slice(0, 8)} for scoped export`}
                      className="h-4 w-4 cursor-pointer rounded border-border accent-primary"
                    />
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {item.id.slice(0, 8)}
                  </TableCell>
                  <TableCell className="text-sm font-medium text-foreground">
                    {item.productTitle}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    <span className="font-mono text-foreground">{item.batchCode}</span> ·{' '}
                    {item.sourceType === 'google_sheets' ? 'Google Sheets' : 'Manual Batch'}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-foreground">
                    {item.maskedIdentifier}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {item.hasPrivateDeliveryFile ? 'Delivered XLSX' : '—'}
                  </TableCell>
                  <TableCell className="text-xs font-medium capitalize text-foreground">
                    {item.status}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      {canToggleQuarantine && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          disabled={statusMutation.isPending}
                          onClick={() => handleToggleQuarantine(item)}
                        >
                          {item.status === 'quarantined' ? (
                            <>
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Restore</span>
                            </>
                          ) : (
                            <>
                              <Ban className="h-3.5 w-3.5" />
                              <span>Quarantine</span>
                            </>
                          )}
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        onClick={() => {
                          setRevealTarget(item);
                          setRevealReason('');
                          setRevealedSecret(null);
                        }}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>Audit Reveal</span>
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </DataTablePanel>
        </TabsContent>

        <TabsContent value="sources" className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-border bg-card p-5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <FileSpreadsheet className="h-4 w-4 text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">
                    Two-Way Google Sheets Sync (Internal Only)
                  </h3>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  onClick={() => {
                    syncSourceForm.reset(DEFAULT_SYNC_SOURCE_VALUES);
                    setSyncSourceModalOpen(true);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Sync Source</span>
                </Button>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Imports rows with mandatory stable source record IDs and HMAC fingerprints into
                encrypted Supabase vault records, and safely writes back Sold, Order ID, and Buyer
                ID cells only after fingerprint verification.
              </p>
            </div>

            <div className="rounded-xl border border-border bg-card p-5 space-y-2">
              <div className="flex items-center gap-2">
                <FileKey2 className="h-4 w-4 text-primary" />
                <h3 className="text-sm font-semibold text-foreground">
                  Private Delivery File Storage (Internal Only)
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Generates deterministic per-order XLSX workbooks stored in the private Supabase
                Storage bucket with composite order-ownership RLS and short-lived signed downloads.
              </p>
            </div>
          </div>

          <DataTablePanel
            columns={SYNC_COLUMNS}
            isLoading={syncQuery.isPending || previewSkeletons}
            isEmpty={!syncQuery.data || syncQuery.data.items.length === 0}
            emptyIcon={FileSpreadsheet}
            emptyTitle="No Google Sheets inventory sources configured"
            emptyDescription="Register a mapped Google Spreadsheet and tab with stable record_id headers to import inventory into the encrypted Credential Vault."
            emptyAction={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  syncSourceForm.reset(DEFAULT_SYNC_SOURCE_VALUES);
                  setSyncSourceModalOpen(true);
                }}
              >
                <Plus className="h-4 w-4" />
                <span>Add Sync Source</span>
              </Button>
            }
          >
            {syncQuery.data?.items.map((src) => (
              <TableRow key={src.id}>
                <TableCell>
                  <div className="text-sm font-medium text-foreground">{src.label}</div>
                  {src.lastError && (
                    <div className="mt-0.5 text-[11px] text-destructive max-w-xs truncate">
                      {src.lastError}
                    </div>
                  )}
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {src.spreadsheetRef.slice(0, 12)}… / {src.sheetTabName}
                </TableCell>
                <TableCell className="text-xs text-foreground">
                  <div>{src.targetProductTitle}</div>
                  <div className="text-[11px] text-muted-foreground">{src.targetCategoryName}</div>
                </TableCell>
                <TableCell>
                  <Switch
                    checked={src.isEnabled}
                    disabled={toggleSyncSourceMutation.isPending}
                    aria-label={`Enable or pause sync source ${src.label}`}
                    onCheckedChange={(checked) => handleToggleSyncSource(src.id, checked)}
                  />
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {src.lastSyncedAt ? new Date(src.lastSyncedAt).toLocaleString() : 'Never'}
                </TableCell>
                <TableCell className="text-xs font-medium capitalize text-foreground">
                  {src.status}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    disabled={syncSheetMutation.isPending || !src.isEnabled}
                    onClick={() => handleTriggerSheetSync(src.id)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Sync Now</span>
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </DataTablePanel>
        </TabsContent>
      </Tabs>

      {/* Local Ephemeral Validator & Server-Side Encrypted Batch Import Drawer */}
      <Sheet open={validatorOpen} onOpenChange={handleValidatorOpenChange}>
        <SheetContent side="right" className="sm:max-w-xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>
              {isConnected ? 'Validate & Encrypt Vault Batch' : 'Local Credential Format Validator'}
            </SheetTitle>
            <SheetDescription>
              Check line structure in memory before server-side AES-256-GCM encryption. Nothing
              typed here is ever saved to browser storage or client logs.
            </SheetDescription>
          </SheetHeader>

          <div className="mt-2 space-y-4">
            <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/50 px-3.5 py-2.5 text-xs text-muted-foreground">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                Transient memory only: closing this drawer or clicking Clear Sensitive Buffer
                immediately wipes the input. Diagnostics display masked identifiers only.
              </span>
            </div>

            {isConnected && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Target Product</Label>
                  <Select value={selectedProductId} onValueChange={setSelectedProductId}>
                    <SelectTrigger aria-label="Target Product">
                      <SelectValue placeholder="Select product..." />
                    </SelectTrigger>
                    <SelectContent>
                      {(productsQuery.data?.items ?? []).map((prod) => (
                        <SelectItem key={prod.id} value={prod.id}>
                          {prod.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="vault-batch-code">Batch Code (Optional)</Label>
                  <Input
                    id="vault-batch-code"
                    value={batchCode}
                    onChange={(e) => setBatchCode(e.target.value)}
                    placeholder="Auto-generated if blank"
                    className="font-mono text-xs"
                  />
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <Label>Expected Credential Template</Label>
              <Select
                value={templateId}
                onValueChange={(val) =>
                  setTemplateId(val as 'fb-standard-4' | 'fb-2fa-5' | 'fb-full-6')
                }
              >
                <SelectTrigger aria-label="Expected Credential Template">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {VAULT_TEMPLATES.map((tpl) => (
                    <SelectItem key={tpl.id} value={tpl.id}>
                      {tpl.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="font-mono text-[11px] text-muted-foreground">
                Columns: {selectedTemplate.columns.join(` ${selectedTemplate.delimiter} `)}
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="vault-batch-input">
                  Delimited Credential Lines (Ephemeral Memory)
                </Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleClearBuffer}
                  disabled={!ephemeralRawInput}
                  className="h-7 px-2 text-xs"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Clear Sensitive Buffer</span>
                </Button>
              </div>
              <Textarea
                id="vault-batch-input"
                rows={6}
                autoComplete="off"
                spellCheck={false}
                value={ephemeralRawInput}
                onChange={(event) => setEphemeralRawInput(event.target.value)}
                placeholder={`Paste one record per line using "${selectedTemplate.delimiter}" as delimiter...`}
                className="font-mono text-xs"
              />
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-lg border border-border bg-card p-3">
                <p className="text-[11px] text-muted-foreground">Lines Checked</p>
                <p className="mt-1 font-mono text-lg font-semibold text-foreground tabular-nums">
                  {validationSummary.totalNonEmptyLines}
                </p>
              </div>
              <div className="rounded-lg border border-border bg-card p-3">
                <p className="text-[11px] text-muted-foreground">Valid Format</p>
                <p className="mt-1 font-mono text-lg font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {validationSummary.validCount}
                </p>
              </div>
              <div className="rounded-lg border border-border bg-card p-3">
                <p className="text-[11px] text-muted-foreground">Format Errors</p>
                <p className="mt-1 font-mono text-lg font-semibold text-destructive tabular-nums">
                  {validationSummary.invalidCount}
                </p>
              </div>
            </div>

            {validationSummary.diagnostics.length > 0 && (
              <div className="rounded-lg border border-border divide-y divide-border max-h-56 overflow-y-auto">
                {validationSummary.diagnostics.map((row) => (
                  <div key={row.lineNumber} className="px-3.5 py-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-foreground tabular-nums">
                        Line {row.lineNumber} · {row.maskedPrimaryIdentifier}
                      </span>
                      <span
                        className={
                          row.valid
                            ? 'font-medium text-emerald-600 dark:text-emerald-400'
                            : 'font-medium text-destructive'
                        }
                      >
                        {row.valid ? 'Valid structure' : 'Invalid'}
                      </span>
                    </div>
                    {row.issues.length > 0 && (
                      <ul className="mt-1 list-disc pl-4 text-muted-foreground space-y-0.5">
                        {row.issues.map((issue) => (
                          <li key={issue}>{issue}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between border-t border-border pt-4 gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => handleValidatorOpenChange(false)}
              >
                Close & Wipe Buffer
              </Button>
              {isConnected ? (
                <Button
                  type="button"
                  disabled={
                    importMutation.isPending ||
                    validationSummary.validCount === 0 ||
                    validationSummary.invalidCount > 0 ||
                    !selectedProductId
                  }
                  onClick={handleEncryptedImport}
                >
                  <Upload className="h-4 w-4" />
                  <span>
                    {importMutation.isPending
                      ? 'Encrypting…'
                      : `Encrypt & Import (${validationSummary.validCount})`}
                  </span>
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">
                  Encrypted import requires Supabase backend.
                </span>
              )}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/* Protected Audit-Logged Single-Item Credential Reveal Dialog */}
      <Dialog open={Boolean(revealTarget)} onOpenChange={(open) => !open && handleCloseReveal()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Protected Credential Reveal</DialogTitle>
            <DialogDescription>
              Decrypting this record writes an immutable CRITICAL event to the audit log before
              plaintext is returned. Closing this modal clears plaintext from memory.
            </DialogDescription>
          </DialogHeader>

          {!revealedSecret ? (
            <div className="space-y-4">
              <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs space-y-1">
                <p className="font-mono text-foreground">Vault ID: {revealTarget?.id}</p>
                <p className="text-muted-foreground">
                  Product: {revealTarget?.productTitle} · Masked: {revealTarget?.maskedIdentifier}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="reveal-reason">Mandatory Audit Reason</Label>
                <Textarea
                  id="reveal-reason"
                  rows={3}
                  value={revealReason}
                  onChange={(e) => setRevealReason(e.target.value)}
                  placeholder="e.g., Verifying buyer warranty claim for Order SV-..."
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={handleCloseReveal}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={revealMutation.isPending || revealReason.trim().length < 5}
                  onClick={handleRevealSubmit}
                >
                  <Eye className="h-4 w-4" />
                  <span>{revealMutation.isPending ? 'Decrypting…' : 'Log & Decrypt'}</span>
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-lg border border-border bg-muted/40 p-3.5 font-mono text-xs space-y-2 break-all">
                <div>
                  <span className="text-muted-foreground">Username: </span>
                  <span className="text-foreground">{revealedSecret.username}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Password: </span>
                  <span className="text-foreground">{revealedSecret.password}</span>
                </div>
                {revealedSecret.email && (
                  <div>
                    <span className="text-muted-foreground">Email: </span>
                    <span className="text-foreground">{revealedSecret.email}</span>
                  </div>
                )}
                {revealedSecret.emailPassword && (
                  <div>
                    <span className="text-muted-foreground">Email Pass: </span>
                    <span className="text-foreground">{revealedSecret.emailPassword}</span>
                  </div>
                )}
                {revealedSecret.twoFactorSecret && (
                  <div>
                    <span className="text-muted-foreground">2FA Secret: </span>
                    <span className="text-foreground">{revealedSecret.twoFactorSecret}</span>
                  </div>
                )}
                {revealedSecret.recoveryInfo && (
                  <div>
                    <span className="text-muted-foreground">Recovery: </span>
                    <span className="text-foreground">{revealedSecret.recoveryInfo}</span>
                  </div>
                )}
              </div>
              <p className="font-mono text-[11px] text-muted-foreground">
                Audit Log ID: {revealedSecret.auditLogId}
              </p>
              <DialogFooter>
                <Button type="button" onClick={handleCloseReveal}>
                  Close & Wipe Plaintext
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Scoped Audit Export Dialog (Max 50 items) */}
      <Dialog open={exportOpen} onOpenChange={(open) => !open && handleCloseExport()}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Scoped Audit Credential Export</DialogTitle>
            <DialogDescription>
              Exports {selectedIds.length} selected item(s) (limit 50). A CRITICAL audit event is
              logged before decryption and plaintext is wiped when this dialog closes.
            </DialogDescription>
          </DialogHeader>

          {!exportedPayload ? (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="export-reason">Mandatory Audit Reason (min 6 chars)</Label>
                <Textarea
                  id="export-reason"
                  rows={3}
                  value={exportReason}
                  onChange={(e) => setExportReason(e.target.value)}
                  placeholder="e.g., Auditing batch quality following buyer ticket escalation..."
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={handleCloseExport}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={exportMutation.isPending || exportReason.trim().length < 6}
                  onClick={handleExportSubmit}
                >
                  <Download className="h-4 w-4" />
                  <span>{exportMutation.isPending ? 'Decrypting…' : 'Log & Export'}</span>
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <div className="space-y-4">
              <Textarea
                readOnly
                rows={7}
                value={exportedPayload.content}
                className="font-mono text-xs"
              />
              <p className="font-mono text-[11px] text-muted-foreground">
                Audit Log ID: {exportedPayload.auditLogId} · {exportedPayload.exportedCount} item(s)
              </p>
              <DialogFooter className="gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(exportedPayload.content);
                      toast.success('Copied export to clipboard');
                    } catch {
                      toast.error('Unable to copy to clipboard');
                    }
                  }}
                >
                  <Copy className="h-4 w-4" />
                  <span>Copy</span>
                </Button>
                <Button type="button" variant="outline" onClick={handleDownloadExport}>
                  <Download className="h-4 w-4" />
                  <span>Download .txt</span>
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    setSelectedIds([]);
                    handleCloseExport();
                  }}
                >
                  Close & Wipe
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Register Google Sheets Sync Source Dialog */}
      <Dialog open={syncSourceModalOpen} onOpenChange={setSyncSourceModalOpen}>
        <DialogContent className="sm:max-w-xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Register Google Sheets Sync Source</DialogTitle>
            <DialogDescription>
              Map an internal Google Sheet tab to a catalog product. Share the spreadsheet with your
              Google Service Account email before triggering a sync.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={syncSourceForm.handleSubmit(handleCreateSyncSource)}
            className="space-y-4"
            noValidate
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="sync-label">Source Label</Label>
                <Input
                  id="sync-label"
                  placeholder="e.g., FB Aged Sheet — Tier A"
                  {...syncSourceForm.register('label')}
                />
                <FieldError message={syncSourceForm.formState.errors.label?.message} />
              </div>

              <div className="space-y-1.5">
                <Label>Target Product</Label>
                <Select
                  value={syncSourceForm.watch('targetProductId')}
                  onValueChange={(value) =>
                    syncSourceForm.setValue('targetProductId', value, { shouldValidate: true })
                  }
                >
                  <SelectTrigger aria-label="Target Product">
                    <SelectValue placeholder="Select product..." />
                  </SelectTrigger>
                  <SelectContent>
                    {(productsQuery.data?.items ?? []).map((prod) => (
                      <SelectItem key={prod.id} value={prod.id}>
                        {prod.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError message={syncSourceForm.formState.errors.targetProductId?.message} />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="sync-spreadsheet-id">Google Spreadsheet ID</Label>
                <Input
                  id="sync-spreadsheet-id"
                  placeholder="1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms"
                  className="font-mono text-xs"
                  {...syncSourceForm.register('spreadsheetId')}
                />
                <FieldError message={syncSourceForm.formState.errors.spreadsheetId?.message} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sync-tab-name">Sheet Tab Name</Label>
                <Input
                  id="sync-tab-name"
                  placeholder="Inventory"
                  {...syncSourceForm.register('sheetTabName')}
                />
                <FieldError message={syncSourceForm.formState.errors.sheetTabName?.message} />
              </div>
            </div>

            <div className="space-y-2 rounded-lg border border-border bg-muted/30 p-3.5">
              <p className="text-xs font-semibold text-foreground">
                Required Column Headers (Row 1)
              </p>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="col-record-id" className="text-[11px]">
                    Record ID
                  </Label>
                  <Input
                    id="col-record-id"
                    className="h-8 font-mono text-xs"
                    {...syncSourceForm.register('sourceRecordIdCol')}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="col-username" className="text-[11px]">
                    Username / UID
                  </Label>
                  <Input
                    id="col-username"
                    className="h-8 font-mono text-xs"
                    {...syncSourceForm.register('usernameCol')}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="col-password" className="text-[11px]">
                    Password
                  </Label>
                  <Input
                    id="col-password"
                    className="h-8 font-mono text-xs"
                    {...syncSourceForm.register('passwordCol')}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="col-status" className="text-[11px]">
                    Status
                  </Label>
                  <Input
                    id="col-status"
                    className="h-8 font-mono text-xs"
                    {...syncSourceForm.register('statusCol')}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="col-order-id" className="text-[11px]">
                    Order ID (Write-back)
                  </Label>
                  <Input
                    id="col-order-id"
                    className="h-8 font-mono text-xs"
                    {...syncSourceForm.register('orderIdCol')}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="col-buyer-id" className="text-[11px]">
                    Buyer ID (Write-back)
                  </Label>
                  <Input
                    id="col-buyer-id"
                    className="h-8 font-mono text-xs"
                    {...syncSourceForm.register('buyerIdCol')}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2 rounded-lg border border-border p-3.5">
              <p className="text-xs font-medium text-muted-foreground">
                Optional Credential Headers
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="col-email" className="text-[11px]">
                    Email
                  </Label>
                  <Input
                    id="col-email"
                    className="h-8 font-mono text-xs"
                    {...syncSourceForm.register('emailCol')}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="col-email-pass" className="text-[11px]">
                    Email Password
                  </Label>
                  <Input
                    id="col-email-pass"
                    className="h-8 font-mono text-xs"
                    {...syncSourceForm.register('emailPasswordCol')}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="col-2fa" className="text-[11px]">
                    2FA Secret
                  </Label>
                  <Input
                    id="col-2fa"
                    className="h-8 font-mono text-xs"
                    {...syncSourceForm.register('twoFactorSecretCol')}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="col-recovery" className="text-[11px]">
                    Recovery Info
                  </Label>
                  <Input
                    id="col-recovery"
                    className="h-8 font-mono text-xs"
                    {...syncSourceForm.register('recoveryInfoCol')}
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border px-3.5 py-2.5">
              <div>
                <Label htmlFor="sync-enabled" className="text-xs font-medium">
                  Enable Sync Source Immediately
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Allow manual imports and two-way write-backs for this sheet tab.
                </p>
              </div>
              <Switch
                id="sync-enabled"
                checked={syncSourceForm.watch('isEnabled')}
                onCheckedChange={(checked) => syncSourceForm.setValue('isEnabled', checked)}
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setSyncSourceModalOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={createSyncSourceMutation.isPending}>
                {createSyncSourceMutation.isPending ? 'Saving…' : 'Save Sync Source'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
