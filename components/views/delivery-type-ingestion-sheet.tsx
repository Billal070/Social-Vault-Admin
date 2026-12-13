'use client';

import * as React from 'react';
import { Database, Loader2, Play, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { FieldError } from '@/components/admin/shared';
import {
  useCreateInventorySyncSourceMutation,
  useInventorySyncSourcesQuery,
  useToggleInventorySyncSourceMutation,
  useTriggerGoogleSheetSyncMutation,
  useUpdateInventorySyncSourceMappingMutation,
} from '@/lib/queries/admin-queries';
import type { DeliveryType, InventorySyncSource } from '@/lib/types/admin';
import type { InventorySyncSourceMappingValues } from '@/lib/schemas/admin';

const EMPTY_MAPPING: InventorySyncSourceMappingValues = {
  sourceRecordIdCol: 'record_id',
  usernameCol: 'username',
  passwordCol: 'password',
  statusCol: 'status',
  orderIdCol: 'order_id',
  buyerIdCol: 'buyer_id',
  emailCol: '',
  emailPasswordCol: '',
  twoFactorSecretCol: '',
  recoveryInfoCol: '',
};

const FIELDS: Array<{
  key: keyof InventorySyncSourceMappingValues;
  label: string;
  hint?: string;
}> = [
  { key: 'sourceRecordIdCol', label: 'Record ID column', hint: 'Stable, unique per row' },
  { key: 'usernameCol', label: 'Username column' },
  { key: 'passwordCol', label: 'Password column' },
  { key: 'statusCol', label: 'Status column' },
  { key: 'orderIdCol', label: 'Order ID column' },
  { key: 'buyerIdCol', label: 'Buyer ID column' },
  { key: 'emailCol', label: 'Email column (optional)' },
  { key: 'emailPasswordCol', label: 'Email password column (optional)' },
  { key: 'twoFactorSecretCol', label: '2FA column (optional)' },
  { key: 'recoveryInfoCol', label: 'Recovery info column (optional)' },
];

function mappingFromSource(
  source: InventorySyncSource | null
): InventorySyncSourceMappingValues {
  const mapping = (source?.columnMapping ?? {}) as Record<string, string>;
  return {
    sourceRecordIdCol: mapping.source_record_id_col ?? EMPTY_MAPPING.sourceRecordIdCol,
    usernameCol: mapping.username_col ?? EMPTY_MAPPING.usernameCol,
    passwordCol: mapping.password_col ?? EMPTY_MAPPING.passwordCol,
    statusCol: mapping.status_col ?? EMPTY_MAPPING.statusCol,
    orderIdCol: mapping.order_id_col ?? EMPTY_MAPPING.orderIdCol,
    buyerIdCol: mapping.buyer_id_col ?? EMPTY_MAPPING.buyerIdCol,
    emailCol: mapping.email_col ?? '',
    emailPasswordCol: mapping.email_password_col ?? '',
    twoFactorSecretCol: mapping.two_factor_secret_col ?? '',
    recoveryInfoCol: mapping.recovery_info_col ?? '',
  };
}

/**
 * Remounted (via key) whenever the Delivery Type or its sync source changes,
 * so editable state is initialized without setState-in-effect cascades.
 */
function IngestionForm({
  deliveryType,
  source,
}: {
  deliveryType: DeliveryType;
  source: InventorySyncSource | null;
}) {
  const [fields, setFields] = React.useState<InventorySyncSourceMappingValues>(() =>
    mappingFromSource(source)
  );
  const [enabled, setEnabled] = React.useState(() => source?.isEnabled ?? true);

  const createMutation = useCreateInventorySyncSourceMutation();
  const mappingMutation = useUpdateInventorySyncSourceMappingMutation();
  const toggleMutation = useToggleInventorySyncSourceMutation();
  const triggerMutation = useTriggerGoogleSheetSyncMutation();

  const isSaving = createMutation.isPending || mappingMutation.isPending;

  const handleSave = async () => {
    if (source) {
      const result = await mappingMutation.mutateAsync({
        syncSourceId: source.id,
        input: { ...fields, isEnabled: enabled },
      });
      if (result.ok) toast.success('Inventory mapping updated');
      else toast.error('Failed to update mapping', { description: result.message });
      return;
    }

    const result = await createMutation.mutateAsync({
      label: `${deliveryType.label} inventory`,
      deliveryTypeId: deliveryType.id,
      ...fields,
      isEnabled: enabled,
    });
    if (result.ok) toast.success('Inventory ingestion connected');
    else toast.error('Failed to connect inventory ingestion', { description: result.message });
  };

  const handleRunSync = async () => {
    if (!source) return;
    const result = await triggerMutation.mutateAsync(source.id);
    if (result.ok) {
      toast.success('Inventory sync started', {
        description: `${result.data.imported} imported · ${result.data.skipped} skipped · ${result.data.failed} failed`,
      });
    } else {
      toast.error('Inventory sync failed', { description: result.message });
    }
  };

  return (
    <div className="mt-4 space-y-5">
      <div className="rounded-xl border border-border bg-muted/30 p-4 text-xs text-muted-foreground space-y-1">
        <div className="flex items-center gap-2 text-foreground">
          <Database className="h-4 w-4" />
          <span className="font-medium">
            {source ? `Connected · ${source.status}` : 'Not connected'}
          </span>
        </div>
        {source?.lastSyncedAt && (
          <p>Last sync: {new Date(source.lastSyncedAt).toLocaleString()}</p>
        )}
        {source?.lastError && <p className="text-destructive">Last error: {source.lastError}</p>}
        <p>
          The record ID column is also the identity used for delivery tracking. Never rename it or
          reuse a value.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {FIELDS.map((field) => (
          <div key={field.key} className="space-y-1.5">
            <Label htmlFor={`ingestion-${field.key}`}>{field.label}</Label>
            <Input
              id={`ingestion-${field.key}`}
              value={String(fields[field.key] ?? '')}
              onChange={(event) =>
                setFields((current) => ({ ...current, [field.key]: event.target.value }))
              }
              placeholder="Header name"
            />
            {field.hint && <p className="text-[11px] text-muted-foreground">{field.hint}</p>}
          </div>
        ))}
      </div>

      <FieldError
        message={fields.sourceRecordIdCol.trim() ? undefined : 'Record ID column is required.'}
      />

      <div className="flex items-center justify-between gap-3 rounded-xl border border-border p-4">
        <div>
          <div className="text-sm font-medium text-foreground">Ingestion enabled</div>
          <div className="text-xs text-muted-foreground">
            Disable to pause imports without deleting existing vault rows.
          </div>
        </div>
        <Switch
          aria-label="Inventory ingestion enabled"
          checked={enabled}
          onCheckedChange={setEnabled}
        />
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
        {source && (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleRunSync()}
              disabled={triggerMutation.isPending || !source.isEnabled}
            >
              {triggerMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Play className="h-4 w-4" />
              )}
              <span>Run sync</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                void toggleMutation.mutateAsync({
                  syncSourceId: source.id,
                  isEnabled: !source.isEnabled,
                })
              }
              disabled={toggleMutation.isPending}
            >
              {source.isEnabled ? 'Pause' : 'Resume'}
            </Button>
          </>
        )}
        <Button type="button" onClick={() => void handleSave()} disabled={isSaving}>
          {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          <span>{source ? 'Save mapping' : 'Connect ingestion'}</span>
        </Button>
      </div>
    </div>
  );
}

export function DeliveryTypeIngestionSheet({
  deliveryType,
  open,
  onOpenChange,
}: {
  deliveryType: DeliveryType | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { data: syncSources, isPending } = useInventorySyncSourcesQuery();

  const source = React.useMemo(
    () =>
      deliveryType
        ? (syncSources?.items ?? []).find((item) => item.deliveryTypeId === deliveryType.id) ??
          null
        : null,
    [deliveryType, syncSources]
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="sm:max-w-xl overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Inventory Ingestion</SheetTitle>
          <SheetDescription>
            {deliveryType
              ? `Import account rows for “${deliveryType.label}” from its source tab (gid ${deliveryType.sourceSheetGid}) into the shared vault. Product stock is never changed.`
              : 'Select a Delivery Type.'}
          </SheetDescription>
        </SheetHeader>

        {!deliveryType ? null : isPending ? (
          <p className="mt-6 text-sm text-muted-foreground">Loading ingestion configuration…</p>
        ) : (
          <IngestionForm
            key={`${deliveryType.id}:${source?.id ?? 'new'}`}
            deliveryType={deliveryType}
            source={source}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
