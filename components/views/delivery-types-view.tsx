'use client';

import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import {
  Database,
  Loader2,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  TableProperties,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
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
import {
  DataTablePanel,
  FieldError,
  PageHeader,
  SearchInput,
  SegmentedFilter,
} from '@/components/admin/shared';
import {
  columnMappingToEntries,
  entriesToColumnMapping,
  evaluateStoredTab,
  validateColumnMapping,
  type ColumnMappingEntry,
} from '@/lib/format/delivery';
import {
  useCreateDeliveryTypeMutation,
  useDeliveryTypesQuery,
  useSetDeliveryTypeEnabledMutation,
  useUpdateDeliveryTypeMutation,
} from '@/lib/queries/admin-queries';
import { deliveryTypeFormSchema, type DeliveryTypeFormValues } from '@/lib/schemas/admin';
import { getAdminRepository } from '@/lib/services/unconfigured-adapter';
import { DeliveryTypeIngestionSheet } from '@/components/views/delivery-type-ingestion-sheet';
import type { DeliverySheetTab, DeliveryType } from '@/lib/types/admin';

const COLUMNS = [
  { key: 'type', label: 'Delivery Type' },
  { key: 'platform', label: 'Platform' },
  { key: 'source', label: 'Inventory Source Tab' },
  { key: 'template', label: 'Buyer Template Tab' },
  { key: 'products', label: 'Products', align: 'right' as const },
  { key: 'status', label: 'Status' },
  { key: 'actions', label: 'Actions', align: 'right' as const },
];

const PLATFORM_OPTIONS: DeliveryTypeFormValues['platform'][] = [
  'facebook',
  'instagram',
  'twitter',
  'gmail',
];

const DEFAULT_VALUES: DeliveryTypeFormValues = {
  label: '',
  platform: 'facebook',
  sourceSpreadsheetId: '',
  sourceSheetGid: 0,
  sourceSheetTitle: '',
  templateSpreadsheetId: '',
  templateSheetGid: 0,
  templateSheetTitle: '',
  columnMapping: {},
  isEnabled: true,
};

type EnabledFilter = 'all' | 'active' | 'disabled';

const ENABLED_OPTIONS: { label: string; value: EnabledFilter }[] = [
  { label: 'All', value: 'all' },
  { label: 'Active', value: 'active' },
  { label: 'Disabled', value: 'disabled' },
];

function tabLabel(tab: DeliverySheetTab): string {
  return `${tab.title || 'Untitled tab'} · gid ${tab.sheetId}`;
}

function gidLabel(gid: number, title: string | null): string {
  return title ? `${title} · gid ${gid}` : `gid ${gid}`;
}

export function DeliveryTypesView() {
  const [search, setSearch] = React.useState('');
  const [enabledFilter, setEnabledFilter] = React.useState<EnabledFilter>('all');
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<DeliveryType | null>(null);
  const [ingestionType, setIngestionType] = React.useState<DeliveryType | null>(null);

  const [sourceTabs, setSourceTabs] = React.useState<DeliverySheetTab[] | null>(null);
  const [templateTabs, setTemplateTabs] = React.useState<DeliverySheetTab[] | null>(null);
  const [loadingTabs, setLoadingTabs] = React.useState<'source' | 'template' | null>(null);
  const [mappingRows, setMappingRows] = React.useState<ColumnMappingEntry[]>([]);

  const { data, isPending } = useDeliveryTypesQuery();
  const createMutation = useCreateDeliveryTypeMutation();
  const updateMutation = useUpdateDeliveryTypeMutation();
  const toggleMutation = useSetDeliveryTypeEnabledMutation();

  const form = useForm<DeliveryTypeFormValues>({
    resolver: zodResolver(deliveryTypeFormSchema),
    defaultValues: DEFAULT_VALUES,
  });

  const isSaving = createMutation.isPending || updateMutation.isPending;

  const mappingError = React.useMemo(() => {
    const filled = mappingRows.filter(
      (row) => row.templateColumn.trim() || row.sourceColumn.trim()
    );
    if (filled.some((row) => !row.templateColumn.trim() || !row.sourceColumn.trim())) {
      return 'Each mapping row needs both a template column and a source column.';
    }
    const keys = filled.map((row) => row.templateColumn.trim().toLowerCase());
    if (new Set(keys).size !== keys.length) {
      return 'Duplicate template column in the mapping.';
    }
    return validateColumnMapping(entriesToColumnMapping(filled));
  }, [mappingRows]);

  const openCreate = () => {
    setEditing(null);
    setMappingRows([]);
    setSourceTabs(null);
    setTemplateTabs(null);
    form.reset(DEFAULT_VALUES);
    setDrawerOpen(true);
  };

  const openEdit = (deliveryType: DeliveryType) => {
    setEditing(deliveryType);
    setMappingRows(columnMappingToEntries(deliveryType.columnMapping));
    setSourceTabs(null);
    setTemplateTabs(null);
    form.reset({
      label: deliveryType.label,
      platform: deliveryType.platform,
      sourceSpreadsheetId: deliveryType.sourceSpreadsheetId,
      sourceSheetGid: deliveryType.sourceSheetGid,
      sourceSheetTitle: deliveryType.sourceSheetTitle ?? '',
      templateSpreadsheetId: deliveryType.templateSpreadsheetId,
      templateSheetGid: deliveryType.templateSheetGid,
      templateSheetTitle: deliveryType.templateSheetTitle ?? '',
      columnMapping: deliveryType.columnMapping,
      isEnabled: deliveryType.isEnabled,
    });
    setDrawerOpen(true);
  };

  const updateMappingRows = (rows: ColumnMappingEntry[]) => {
    setMappingRows(rows);
    form.setValue('columnMapping', entriesToColumnMapping(rows), { shouldValidate: true });
  };

  const loadTabs = async (kind: 'source' | 'template') => {
    const spreadsheetId = form
      .getValues(kind === 'source' ? 'sourceSpreadsheetId' : 'templateSpreadsheetId')
      .trim();
    if (spreadsheetId.length < 10) {
      toast.error('Enter a valid Google Spreadsheet ID first.');
      return;
    }

    setLoadingTabs(kind);
    try {
      const tabs = await getAdminRepository().listDeliveryTypeSheetTabs(spreadsheetId);
      if (kind === 'source') setSourceTabs(tabs);
      else setTemplateTabs(tabs);

      if (tabs.length === 0) {
        toast.info('No tabs were returned. Check sharing or Google credentials.');
      } else {
        toast.success(`${tabs.length} tab${tabs.length === 1 ? '' : 's'} loaded.`);
      }
    } catch (err) {
      toast.error('Unable to load spreadsheet tabs', {
        description: err instanceof Error ? err.message : 'Google Sheets request failed.',
      });
    } finally {
      setLoadingTabs(null);
    }
  };

  const pickTab = (kind: 'source' | 'template', rawGid: string) => {
    const tabs = kind === 'source' ? sourceTabs : templateTabs;
    const tab = tabs?.find((item) => String(item.sheetId) === rawGid);
    const gid = Number(rawGid);
    if (kind === 'source') {
      form.setValue('sourceSheetGid', gid, { shouldValidate: true });
      form.setValue('sourceSheetTitle', tab?.title ?? '', { shouldValidate: true });
    } else {
      form.setValue('templateSheetGid', gid, { shouldValidate: true });
      form.setValue('templateSheetTitle', tab?.title ?? '', { shouldValidate: true });
    }
  };

  const onSubmit = async (values: DeliveryTypeFormValues) => {
    if (mappingError) {
      toast.error(mappingError);
      return;
    }

    const payload: DeliveryTypeFormValues = {
      ...values,
      sourceSheetTitle: values.sourceSheetTitle?.trim() || '',
      templateSheetTitle: values.templateSheetTitle?.trim() || '',
      columnMapping: entriesToColumnMapping(mappingRows),
    };

    const result = editing
      ? await updateMutation.mutateAsync({ deliveryTypeId: editing.id, input: payload })
      : await createMutation.mutateAsync(payload);

    if (result.ok) {
      toast.success(editing ? 'Delivery Type updated' : 'Delivery Type created');
      setDrawerOpen(false);
      setEditing(null);
    } else if (result.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Live data is unavailable', { description: result.message });
    } else {
      toast.error(editing ? 'Failed to update Delivery Type' : 'Failed to create Delivery Type', {
        description: result.message,
      });
    }
  };

  const toggleEnabled = async (deliveryType: DeliveryType) => {
    const result = await toggleMutation.mutateAsync({
      deliveryTypeId: deliveryType.id,
      isEnabled: !deliveryType.isEnabled,
    });
    if (result.ok) {
      toast.success(
        `${deliveryType.label} ${result.data.isEnabled ? 'activated' : 'deactivated'}`
      );
    } else {
      toast.error('Unable to update Delivery Type', { description: result.message });
    }
  };

  const isConnected = data?.meta.backendStatus === 'connected';
  const items = (data?.items ?? []).filter((item) => {
    if (enabledFilter === 'active' && !item.isEnabled) return false;
    if (enabledFilter === 'disabled' && item.isEnabled) return false;
    const needle = search.trim().toLowerCase();
    if (!needle) return true;
    return (
      item.label.toLowerCase().includes(needle) ||
      item.platform.toLowerCase().includes(needle) ||
      String(item.sourceSheetGid).includes(needle) ||
      String(item.templateSheetGid).includes(needle)
    );
  });

  const renderTabPicker = (kind: 'source' | 'template') => {
    const tabs = kind === 'source' ? sourceTabs : templateTabs;
    const gidField = kind === 'source' ? 'sourceSheetGid' : 'templateSheetGid';
    const titleField = kind === 'source' ? 'sourceSheetTitle' : 'templateSheetTitle';
    const spreadsheetField =
      kind === 'source' ? 'sourceSpreadsheetId' : 'templateSpreadsheetId';
    const gid = form.watch(gidField);
    const storedTab = evaluateStoredTab(gid, tabs);

    return (
      <div className="space-y-3 rounded-xl border border-border p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-sm font-medium text-foreground">
              {kind === 'source' ? 'Inventory Source Tab' : 'Buyer Template Tab'}
            </div>
            <div className="text-xs text-muted-foreground">
              gid identifies the tab. Renaming a tab never breaks routing.
            </div>
          </div>
          <span className="rounded-md bg-muted px-2 py-1 font-mono text-[11px] text-muted-foreground">
            gid {Number.isFinite(gid) ? gid : '—'}
          </span>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${kind}-spreadsheet`}>Spreadsheet ID</Label>
          <Input
            id={`${kind}-spreadsheet`}
            className="font-mono text-xs"
            placeholder="1AbC..."
            {...form.register(spreadsheetField, {
              onChange: () => {
                if (kind === 'source') setSourceTabs(null);
                else setTemplateTabs(null);
                form.setValue(titleField, '');
              },
            })}
          />
          <FieldError message={form.formState.errors[spreadsheetField]?.message} />
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="w-full space-y-1.5 sm:max-w-[180px]">
            <Label htmlFor={`${kind}-gid`}>Tab GID</Label>
            <Input
              id={`${kind}-gid`}
              type="number"
              min={0}
              step={1}
              className="font-mono tabular-nums"
              {...form.register(gidField, { valueAsNumber: true })}
            />
            <FieldError message={form.formState.errors[gidField]?.message} />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9"
            onClick={() => loadTabs(kind)}
            disabled={loadingTabs === kind}
          >
            {loadingTabs === kind ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <RefreshCw className="h-4 w-4" />
            )}
            <span>Refresh tabs</span>
          </Button>
        </div>

        {storedTab.status === 'missing' && (
          <p className="text-xs text-amber-600 dark:text-amber-400">
            Stored GID {gid} no longer exists in this spreadsheet. Pick a tab below and save to
            remap it.
          </p>
        )}
        {storedTab.status === 'found' && (
          <p className="text-xs text-emerald-600 dark:text-emerald-400">
            GID {gid} matched “{storedTab.title}”. Renaming a tab does not break this mapping.
          </p>
        )}

        {tabs && tabs.length > 0 && (
          <div className="space-y-1.5">
            <Label>Detected tab</Label>
            <Select value={String(gid)} onValueChange={(value) => pickTab(kind, value)}>
              <SelectTrigger aria-label="Detected tab">
                <SelectValue placeholder="Select a tab" />
              </SelectTrigger>
              <SelectContent>
                {tabs.map((tab) => (
                  <SelectItem key={tab.sheetId} value={String(tab.sheetId)}>
                    {tabLabel(tab)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor={`${kind}-title`}>Tab Title (display only)</Label>
          <Input
            id={`${kind}-title`}
            placeholder="Captured when you pick a tab"
            {...form.register(titleField)}
          />
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Delivery Types"
        description="Shared spreadsheet delivery mappings: platform, source tab GID, buyer template tab GID, and column routing. Many products can use one Delivery Type."
        actions={
          <Button type="button" size="sm" className="h-9" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            <span>New Delivery Type</span>
          </Button>
        }
      />

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search label, platform, or GID..."
          ariaLabel="Search delivery types"
        />
        <SegmentedFilter
          ariaLabel="Filter delivery types"
          options={ENABLED_OPTIONS}
          value={enabledFilter}
          onChange={setEnabledFilter}
        />
      </div>

      <DataTablePanel
        columns={COLUMNS}
        isLoading={isPending}
        isEmpty={items.length === 0}
        emptyIcon={TableProperties}
        emptyTitle={isConnected ? 'No Delivery Types yet' : 'Delivery Types are unavailable'}
        emptyDescription={
          isConnected
            ? 'Create a Delivery Type to route a product to its inventory and template tabs.'
            : 'Connect the Supabase backend to manage production Delivery Types.'
        }
        emptyAction={
          <Button type="button" variant="outline" size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            <span>Create Delivery Type</span>
          </Button>
        }
      >
        {items.map((deliveryType) => (
          <TableRow key={deliveryType.id}>
            <TableCell>
              <div className="font-medium text-foreground">{deliveryType.label}</div>
              <div className="text-[11px] text-muted-foreground">
                {Object.keys(deliveryType.columnMapping).length} column mapping
                {Object.keys(deliveryType.columnMapping).length === 1 ? '' : 's'}
              </div>
              <div className="text-[11px] text-muted-foreground">
                {deliveryType.ingestion?.syncSourceId
                  ? `Ingestion: ${deliveryType.ingestion.availableCount} available · ${deliveryType.ingestion.status}`
                  : 'Ingestion: not connected'}
              </div>
            </TableCell>
            <TableCell className="text-xs capitalize text-muted-foreground">
              {deliveryType.platform}
            </TableCell>
            <TableCell className="max-w-[220px] truncate font-mono text-[11px] text-muted-foreground">
              {gidLabel(deliveryType.sourceSheetGid, deliveryType.sourceSheetTitle)}
            </TableCell>
            <TableCell className="max-w-[220px] truncate font-mono text-[11px] text-muted-foreground">
              {gidLabel(deliveryType.templateSheetGid, deliveryType.templateSheetTitle)}
            </TableCell>
            <TableCell className="text-right font-mono text-xs tabular-nums">
              {deliveryType.productCount}
            </TableCell>
            <TableCell>
              <span
                className={
                  deliveryType.isEnabled
                    ? 'text-[11px] font-medium text-emerald-600 dark:text-emerald-400'
                    : 'text-[11px] font-medium text-muted-foreground'
                }
              >
                {deliveryType.isEnabled ? 'Active' : 'Disabled'}
              </span>
            </TableCell>
            <TableCell className="text-right">
              <div className="flex items-center justify-end gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => setIngestionType(deliveryType)}
                >
                  <Database className="h-3.5 w-3.5" />
                  <span>Inventory</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => openEdit(deliveryType)}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>Edit</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => toggleEnabled(deliveryType)}
                  disabled={toggleMutation.isPending}
                >
                  <Power className="h-3.5 w-3.5" />
                  <span>{deliveryType.isEnabled ? 'Deactivate' : 'Activate'}</span>
                </Button>
              </div>
            </TableCell>
          </TableRow>
        ))}
      </DataTablePanel>

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent side="right" className="sm:max-w-2xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>
              {editing ? 'Edit Delivery Type' : 'Create Delivery Type'}
            </SheetTitle>
            <SheetDescription>
              Platform is explicit configuration, never inferred from a product name. GIDs route
              delivery; tab titles are display labels only.
            </SheetDescription>
          </SheetHeader>

          <form onSubmit={form.handleSubmit(onSubmit)} className="mt-2 space-y-5" noValidate>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="delivery-type-label">Label</Label>
                <Input
                  id="delivery-type-label"
                  placeholder="e.g., ID + BM"
                  {...form.register('label')}
                />
                <FieldError message={form.formState.errors.label?.message} />
              </div>
              <div className="space-y-1.5">
                <Label>Platform</Label>
                <Select
                  value={form.watch('platform')}
                  onValueChange={(value) =>
                    form.setValue('platform', value as DeliveryTypeFormValues['platform'], {
                      shouldValidate: true,
                    })
                  }
                >
                  <SelectTrigger aria-label="Delivery platform">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PLATFORM_OPTIONS.map((platform) => (
                      <SelectItem key={platform} value={platform} className="capitalize">
                        {platform}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError message={form.formState.errors.platform?.message} />
              </div>
            </div>

            {renderTabPicker('source')}
            {renderTabPicker('template')}

            <div className="space-y-3 rounded-xl border border-border p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-foreground">Column Mapping</div>
                  <div className="text-xs text-muted-foreground">
                    Buyer template header → Inventory source header. Optional; stored per
                    Delivery Type.
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8"
                  onClick={() =>
                    updateMappingRows([
                      ...mappingRows,
                      { templateColumn: '', sourceColumn: '' },
                    ])
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add row</span>
                </Button>
              </div>

              {mappingRows.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No column mapping configured. Empty mapping is valid.
                </p>
              ) : (
                <div className="space-y-2">
                  {mappingRows.map((row, index) => (
                    <div
                      key={index}
                      className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto]"
                    >
                      <Input
                        aria-label={`Template column ${index + 1}`}
                        placeholder="Template column"
                        value={row.templateColumn}
                        onChange={(event) => {
                          const next = [...mappingRows];
                          next[index] = { ...next[index], templateColumn: event.target.value };
                          updateMappingRows(next);
                        }}
                      />
                      <Input
                        aria-label={`Source column ${index + 1}`}
                        placeholder="Source column"
                        value={row.sourceColumn}
                        onChange={(event) => {
                          const next = [...mappingRows];
                          next[index] = { ...next[index], sourceColumn: event.target.value };
                          updateMappingRows(next);
                        }}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-9 px-2.5"
                        aria-label={`Remove mapping row ${index + 1}`}
                        onClick={() =>
                          updateMappingRows(mappingRows.filter((_, i) => i !== index))
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
              <FieldError message={mappingError ?? undefined} />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl border border-border p-4">
              <div>
                <div className="text-sm font-medium text-foreground">Enabled</div>
                <div className="text-xs text-muted-foreground">
                  Disabled types cannot be used by an enabled product delivery config.
                </div>
              </div>
              <Switch
                aria-label="Delivery Type enabled"
                checked={form.watch('isEnabled')}
                onCheckedChange={(checked) =>
                  form.setValue('isEnabled', checked, { shouldValidate: true })
                }
              />
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setDrawerOpen(false);
                  setEditing(null);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSaving}>
                {isSaving ? 'Saving…' : editing ? 'Save Changes' : 'Create Delivery Type'}
              </Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>

      <DeliveryTypeIngestionSheet
        deliveryType={ingestionType}
        open={Boolean(ingestionType)}
        onOpenChange={(open) => {
          if (!open) setIngestionType(null);
        }}
      />
    </div>
  );
}
