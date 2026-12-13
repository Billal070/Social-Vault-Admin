'use client';

import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Loader2, Pencil, Plus, Power, RefreshCw, TableProperties, Trash2 } from 'lucide-react';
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
import { evaluateStoredTab } from '@/lib/format/delivery';
import {
  useCreateDeliveryTypeMutation,
  useDeleteDeliveryTypeMutation,
  useDeliveryTypesQuery,
  useSetDeliveryTypeEnabledMutation,
  useUpdateDeliveryTypeMutation,
} from '@/lib/queries/admin-queries';
import { deliveryTypeFormSchema, type DeliveryTypeFormValues } from '@/lib/schemas/admin';
import { getAdminRepository } from '@/lib/services/unconfigured-adapter';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { DeliverySheetTab, DeliveryType } from '@/lib/types/admin';

const COLUMNS = [
  { key: 'type', label: 'Account Type' },
  { key: 'platform', label: 'Platform' },
  { key: 'source', label: 'Source Tab' },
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
  const [deleteTarget, setDeleteTarget] = React.useState<DeliveryType | null>(null);

  const [sourceTabs, setSourceTabs] = React.useState<DeliverySheetTab[] | null>(null);
  const [loadingTabs, setLoadingTabs] = React.useState(false);

  const { data, isPending } = useDeliveryTypesQuery();
  const createMutation = useCreateDeliveryTypeMutation();
  const updateMutation = useUpdateDeliveryTypeMutation();
  const toggleMutation = useSetDeliveryTypeEnabledMutation();
  const deleteMutation = useDeleteDeliveryTypeMutation();

  const form = useForm<DeliveryTypeFormValues>({
    resolver: zodResolver(deliveryTypeFormSchema),
    defaultValues: DEFAULT_VALUES,
  });

  const isSaving = createMutation.isPending || updateMutation.isPending;

  const openCreate = () => {
    setEditing(null);
    setSourceTabs(null);
    form.reset(DEFAULT_VALUES);
    setDrawerOpen(true);
  };

  const openEdit = (deliveryType: DeliveryType) => {
    setEditing(deliveryType);
    setSourceTabs(null);
    form.reset({
      label: deliveryType.label,
      platform: deliveryType.platform,
      sourceSpreadsheetId: deliveryType.sourceSpreadsheetId,
      sourceSheetGid: deliveryType.sourceSheetGid,
      sourceSheetTitle: deliveryType.sourceSheetTitle ?? '',
      isEnabled: deliveryType.isEnabled,
    });
    setDrawerOpen(true);
  };

  const loadTabs = async () => {
    const spreadsheetId = form.getValues('sourceSpreadsheetId').trim();
    if (spreadsheetId.length < 10) {
      toast.error('Enter a valid Google Spreadsheet ID first.');
      return;
    }

    setLoadingTabs(true);
    try {
      const tabs = await getAdminRepository().listDeliveryTypeSheetTabs(spreadsheetId);
      setSourceTabs(tabs);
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
      setLoadingTabs(false);
    }
  };

  const pickTab = (rawGid: string) => {
    const tab = sourceTabs?.find((item) => String(item.sheetId) === rawGid);
    form.setValue('sourceSheetGid', Number(rawGid), { shouldValidate: true });
    form.setValue('sourceSheetTitle', tab?.title ?? '', { shouldValidate: true });
  };

  const onSubmit = async (values: DeliveryTypeFormValues) => {
    const payload: DeliveryTypeFormValues = {
      ...values,
      sourceSheetTitle: values.sourceSheetTitle?.trim() || '',
    };

    const result = editing
      ? await updateMutation.mutateAsync({ deliveryTypeId: editing.id, input: payload })
      : await createMutation.mutateAsync(payload);

    if (result.ok) {
      toast.success(editing ? 'Account Type updated' : 'Account Type created');
      setDrawerOpen(false);
      setEditing(null);
    } else if (result.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Live data is unavailable', { description: result.message });
    } else {
      toast.error(editing ? 'Failed to update Account Type' : 'Failed to create Account Type', {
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
      String(item.sourceSheetGid).includes(needle)
    );
  });

  const renderSourceTabPicker = () => {
    const gid = form.watch('sourceSheetGid');
    const storedTab = evaluateStoredTab(gid, sourceTabs);

    return (
      <div className="space-y-3 rounded-xl border border-border p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-sm font-medium text-foreground">Source Account Tab</div>
            <div className="text-xs text-muted-foreground">
              gid identifies the tab. Renaming a tab never breaks routing.
            </div>
          </div>
          <span className="rounded-md bg-muted px-2 py-1 font-mono text-[11px] text-muted-foreground">
            gid {Number.isFinite(gid) ? gid : '—'}
          </span>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="source-spreadsheet">Spreadsheet ID</Label>
          <Input
            id="source-spreadsheet"
            className="font-mono text-xs"
            placeholder="1AbC..."
            {...form.register('sourceSpreadsheetId', {
              onChange: () => {
                setSourceTabs(null);
                form.setValue('sourceSheetTitle', '');
              },
            })}
          />
          <FieldError message={form.formState.errors.sourceSpreadsheetId?.message} />
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="w-full space-y-1.5 sm:max-w-[180px]">
            <Label htmlFor="source-gid">Tab GID</Label>
            <Input
              id="source-gid"
              type="number"
              min={0}
              step={1}
              className="font-mono tabular-nums"
              {...form.register('sourceSheetGid', { valueAsNumber: true })}
            />
            <FieldError message={form.formState.errors.sourceSheetGid?.message} />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9"
            onClick={() => loadTabs()}
            disabled={loadingTabs}
          >
            {loadingTabs ? (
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

        {sourceTabs && sourceTabs.length > 0 && (
          <div className="space-y-1.5">
            <Label>Detected tab</Label>
            <Select value={String(gid)} onValueChange={(value) => pickTab(value)}>
              <SelectTrigger aria-label="Detected tab">
                <SelectValue placeholder="Select a tab" />
              </SelectTrigger>
              <SelectContent>
                {sourceTabs.map((tab) => (
                  <SelectItem key={tab.sheetId} value={String(tab.sheetId)}>
                    {tabLabel(tab)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Account Types"
        description="Each Account Type maps one Inventory tab GID to an explicit platform. Products choose the Account Type; fulfillment reads that tab directly."
        actions={
          <Button type="button" size="sm" className="h-9" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            <span>New Account Type</span>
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
        emptyTitle={isConnected ? 'No Account Types yet' : 'Account Types are unavailable'}
        emptyDescription={
          isConnected
            ? 'Create an Account Type by selecting a source tab GID and a platform.'
            : 'Connect the Supabase backend to manage production Account Types.'
        }
        emptyAction={
          <Button type="button" variant="outline" size="sm" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            <span>Create Account Type</span>
          </Button>
        }
      >
        {items.map((deliveryType) => (
          <TableRow key={deliveryType.id}>
            <TableCell>
              <div className="font-medium text-foreground">{deliveryType.label}</div>
              <div className="text-[11px] text-muted-foreground">
                Spreadsheet inventory · FIFO by tab order
              </div>
            </TableCell>
            <TableCell className="text-xs capitalize text-muted-foreground">
              {deliveryType.platform}
            </TableCell>
            <TableCell className="max-w-[220px] truncate font-mono text-[11px] text-muted-foreground">
              {gidLabel(deliveryType.sourceSheetGid, deliveryType.sourceSheetTitle)}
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
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2.5 text-xs text-destructive hover:text-destructive"
                  onClick={() => setDeleteTarget(deliveryType)}
                  disabled={deleteMutation.isPending}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete</span>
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
              {editing ? 'Edit Account Type' : 'Create Account Type'}
            </SheetTitle>
            <SheetDescription>
              Platform is explicit configuration, never inferred from a product name. The numeric
              GID routes delivery; tab titles are display labels only.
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

            {renderSourceTabPicker()}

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
                {isSaving ? 'Saving…' : editing ? 'Save Changes' : 'Create Account Type'}
              </Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Account Type?</DialogTitle>
            <DialogDescription>
              This permanently removes “{deleteTarget?.label}”. It is only allowed when no
              product, order, delivery file or reservation references it. Otherwise deactivate it
              instead.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={async () => {
                if (!deleteTarget) return;
                const result = await deleteMutation.mutateAsync(deleteTarget.id);
                if (result.ok) {
                  toast.success('Account Type deleted');
                  setDeleteTarget(null);
                } else {
                  toast.error('Account Type was not deleted', {
                    description: result.message,
                  });
                }
              }}
            >
              {deleteMutation.isPending ? 'Deleting…' : 'Delete Account Type'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
