'use client';

import * as React from 'react';
import {
  FileKey2,
  FileSpreadsheet,
  KeyRound,
  Lock,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  DataTablePanel,
  PageHeader,
  SearchInput,
  SegmentedFilter,
} from '@/components/admin/shared';
import {
  useInventorySyncSourcesQuery,
  useVaultItemsQuery,
} from '@/lib/queries/admin-queries';
import { useWorkspaceStore } from '@/lib/store/workspace-store';
import type { VaultItemStatus } from '@/lib/types/admin';
import {
  VAULT_TEMPLATES,
  validateVaultBatchLines,
} from '@/lib/vault/parser';

const VAULT_STATUS_OPTIONS: { label: string; value: VaultItemStatus | 'all' }[] = [
  { label: 'All', value: 'all' },
  { label: 'Available', value: 'available' },
  { label: 'Reserved', value: 'reserved' },
  { label: 'Delivered', value: 'delivered' },
  { label: 'Quarantined', value: 'quarantined' },
];

const VAULT_COLUMNS = [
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
  { key: 'category', label: 'Target Category' },
  { key: 'syncedAt', label: 'Last Sync' },
  { key: 'status', label: 'State' },
];

export function VaultView() {
  const [search, setSearch] = React.useState('');
  const [status, setStatus] = React.useState<VaultItemStatus | 'all'>('all');
  const [validatorOpen, setValidatorOpen] = React.useState(false);

  // Ephemeral in-memory state ONLY. Never stored in localStorage, sessionStorage, Zustand, or logs.
  const [templateId, setTemplateId] = React.useState<string>(VAULT_TEMPLATES[1].id);
  const [ephemeralRawInput, setEphemeralRawInput] = React.useState('');

  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const vaultQuery = useVaultItemsQuery({ search, status });
  const syncQuery = useInventorySyncSourcesQuery();

  const selectedTemplate =
    VAULT_TEMPLATES.find((item) => item.id === templateId) ?? VAULT_TEMPLATES[0];

  const validationSummary = React.useMemo(
    () => validateVaultBatchLines(ephemeralRawInput, selectedTemplate),
    [ephemeralRawInput, selectedTemplate]
  );

  // Automatically wipe ephemeral sensitive buffer on drawer close or component unmount.
  const handleValidatorOpenChange = (open: boolean) => {
    if (!open) {
      setEphemeralRawInput('');
    }
    setValidatorOpen(open);
  };

  React.useEffect(() => {
    return () => {
      setEphemeralRawInput('');
    };
  }, []);

  const handleClearBuffer = () => {
    setEphemeralRawInput('');
    toast.info('Sensitive buffer cleared from memory');
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Credential Vault"
        description="High-sensitivity inventory management for social accounts, paired emails, recovery data, and 2FA secrets. Protected reveal and export require server-side authorization."
        actions={
          <Button
            type="button"
            size="sm"
            className="h-9"
            onClick={() => setValidatorOpen(true)}
          >
            <KeyRound className="h-4 w-4" />
            <span>Validate Batch Format</span>
          </Button>
        }
      />

      {/* Explicit Credential Security Posture Banner */}
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
              <Lock className="h-4 w-4" />
            </div>
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-foreground">
                Minimum Exposure & Encryption Architecture
              </h2>
              <p className="text-xs leading-relaxed text-muted-foreground max-w-3xl">
                Raw usernames, passwords, email logins, recovery keys, and 2FA secrets are never returned in list queries, never cached in browser storage, and never written to client logs. Future Supabase integration enforces encryption at rest, Owner-only server authorization, protected reveal/export actions, and mandatory audit logging on every access.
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
                <span>Open In-Memory Format Validator</span>
              </Button>
            }
          />
        </TabsContent>

        <TabsContent value="sources" className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-border bg-card p-5 space-y-2">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="h-4 w-4 text-primary" />
                <h3 className="text-sm font-semibold text-foreground">
                  Google Sheets Inventory Integration (Internal Only)
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Prepared for future server-side sync from private Owner Google Sheets into encrypted Supabase vault rows. Sheet identifiers, sync status, and column mappings are strictly internal and never exposed to buyer-facing pages.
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
                Supports attaching private downloadable asset files (such as encrypted cookies, backup kits, or structured credential documents) stored in private server buckets with authorized, expiring delivery access—never public URLs.
              </p>
            </div>
          </div>

          <DataTablePanel
            columns={SYNC_COLUMNS}
            isLoading={syncQuery.isPending || previewSkeletons}
            isEmpty={!syncQuery.data || syncQuery.data.items.length === 0}
            emptyIcon={FileSpreadsheet}
            emptyTitle="No Google Sheets inventory sources configured"
            emptyDescription="Once server-side Google Sheets integration is connected, mapped tabs and sync runs will appear here for Owner review."
          />
        </TabsContent>
      </Tabs>

      {/* Local Ephemeral Batch Format Validator Drawer */}
      <Sheet open={validatorOpen} onOpenChange={handleValidatorOpenChange}>
        <SheetContent side="right" className="sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>Local Credential Format Validator</SheetTitle>
            <SheetDescription>
              Check line structure in memory before future encrypted upload. Nothing typed here is saved to browser storage, logged, or transmitted.
            </SheetDescription>
          </SheetHeader>

          <div className="mt-2 space-y-4">
            <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/50 px-3.5 py-2.5 text-xs text-muted-foreground">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                Transient memory only: closing this drawer or clicking Clear Sensitive Buffer immediately wipes the input. Diagnostics display masked identifiers only.
              </span>
            </div>

            <div className="space-y-1.5">
              <Label>Expected Credential Template</Label>
              <Select value={templateId} onValueChange={setTemplateId}>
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
                <Label htmlFor="vault-batch-input">Test Delimited Lines (Synthetic Samples Recommended)</Label>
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

            <div className="flex items-center justify-between border-t border-border pt-4">
              <span className="text-xs text-muted-foreground">
                Encrypted import requires Supabase backend.
              </span>
              <Button
                type="button"
                variant="outline"
                onClick={() => handleValidatorOpenChange(false)}
              >
                Close & Wipe Buffer
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
