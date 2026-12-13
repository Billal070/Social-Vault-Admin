'use client';

import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { History, Package, Pencil, Plus } from 'lucide-react';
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
import { Textarea } from '@/components/ui/textarea';
import {
  BackendNoticeLine,
  DataTablePanel,
  FieldError,
  PageHeader,
  SearchInput,
  SegmentedFilter,
} from '@/components/admin/shared';
import { formatUsdCents, toSlug } from '@/lib/format/currency';
import {
  useAdjustProductStockMutation,
  useCategoriesQuery,
  useCreateProductMutation,
  useDeliveryTypesQuery,
  useProductsQuery,
  useStockAdjustmentsQuery,
  useUpdateProductMutation,
} from '@/lib/queries/admin-queries';
import {
  productFormSchema,
  type ProductFormValues,
} from '@/lib/schemas/admin';
import { useWorkspaceStore } from '@/lib/store/workspace-store';
import type { Product, ProductStatus } from '@/lib/types/admin';

const STATUS_OPTIONS: { label: string; value: ProductStatus | 'all' }[] = [
  { label: 'All', value: 'all' },
  { label: 'Active', value: 'active' },
  { label: 'Draft', value: 'draft' },
  { label: 'Out of Stock', value: 'out_of_stock' },
  { label: 'Archived', value: 'archived' },
];

const COLUMNS = [
  { key: 'title', label: 'Product Listing' },
  { key: 'taxonomy', label: 'Platform / Category' },
  { key: 'price', label: 'Price (USD)', align: 'right' as const },
  { key: 'fulfillment', label: 'Fulfillment Asset' },
  { key: 'stock', label: 'Stock', align: 'right' as const },
  { key: 'status', label: 'Status' },
  { key: 'actions', label: 'Actions', align: 'right' as const },
];

const DEFAULT_VALUES: ProductFormValues = {
  title: '',
  slug: '',
  platformName: 'Facebook',
  categoryName: '',
  priceUsd: '',
  fulfillmentMode: 'credential_vault',
  warrantyHours: 24,
  stockQuantity: 0,
  lowStockThreshold: 10,
  status: 'draft',
  buyerSummary: '',
  internalFulfillmentNote: '',
  deliveryEnabled: false,
  deliveryTypeId: '',
};

function StockBadge({ product }: { product: Product }) {
  if (product.stockQuantity <= 0) {
    return <span className="text-[11px] font-medium text-destructive">Out of stock</span>;
  }
  if (product.stockQuantity <= product.lowStockThreshold) {
    return <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">Low stock</span>;
  }
  return null;
}

export function ProductsView() {
  const [search, setSearch] = React.useState('');
  const [status, setStatus] = React.useState<ProductStatus | 'all'>('all');
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [editingProduct, setEditingProduct] = React.useState<Product | null>(null);
  const [stockDelta, setStockDelta] = React.useState('');
  const [stockReason, setStockReason] = React.useState('');

  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const { data, isPending } = useProductsQuery({ search, status });
  const categoriesQuery = useCategoriesQuery({});
  const deliveryTypesQuery = useDeliveryTypesQuery();
  const createMutation = useCreateProductMutation();
  const updateMutation = useUpdateProductMutation();
  const adjustStockMutation = useAdjustProductStockMutation();
  const adjustmentsQuery = useStockAdjustmentsQuery(editingProduct?.id ?? null);

  const form = useForm<ProductFormValues>({
    resolver: zodResolver(productFormSchema),
    defaultValues: DEFAULT_VALUES,
  });

  const openCreateDrawer = () => {
    setEditingProduct(null);
    setStockDelta('');
    setStockReason('');
    form.reset(DEFAULT_VALUES);
    setDrawerOpen(true);
  };

  const openEditDrawer = (product: Product) => {
    setEditingProduct(product);
    setStockDelta('');
    setStockReason('');
    form.reset({
      title: product.title,
      slug: product.slug,
      platformName: product.platformName,
      categoryName: product.categoryName,
      priceUsd: (product.priceUsdCents / 100).toFixed(2),
      fulfillmentMode: product.fulfillmentMode,
      warrantyHours: product.warrantyHours,
      stockQuantity: product.stockQuantity,
      lowStockThreshold: product.lowStockThreshold,
      status: product.status,
      buyerSummary: product.buyerSummary,
      internalFulfillmentNote: product.internalFulfillmentNote,
      deliveryEnabled: product.deliveryEnabled ?? false,
      deliveryTypeId: product.deliveryTypeId ?? '',
    });
    setDrawerOpen(true);
  };

  const handleTitleChange = (value: string) => {
    form.setValue('title', value, { shouldValidate: true });
    if (!editingProduct && !form.formState.dirtyFields.slug) {
      form.setValue('slug', toSlug(value), { shouldValidate: false });
    }
  };

  const onSubmit = async (values: ProductFormValues) => {
    const result = editingProduct
      ? await updateMutation.mutateAsync({ productId: editingProduct.id, input: values })
      : await createMutation.mutateAsync(values);

    if (result.ok) {
      toast.success(editingProduct ? 'Product listing updated' : 'Product listing created');
      form.reset(DEFAULT_VALUES);
      setEditingProduct(null);
      setDrawerOpen(false);
    } else if (result.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Live data is unavailable', { description: result.message });
    } else {
      toast.error(
        editingProduct ? 'Failed to update product' : 'Failed to create product',
        { description: result.message }
      );
    }
  };

  const handleAdjustStock = async () => {
    if (!editingProduct) return;
    const delta = Number(stockDelta);
    if (!Number.isInteger(delta) || delta === 0) {
      toast.error('Enter a non-zero whole number for the stock change.');
      return;
    }
    if (stockReason.trim().length < 3) {
      toast.error('Provide a short reason for this stock change.');
      return;
    }

    const result = await adjustStockMutation.mutateAsync({
      productId: editingProduct.id,
      delta,
      reason: stockReason.trim(),
    });

    if (result.ok) {
      const nextStock = result.data.stockQuantity;
      setEditingProduct({
        ...editingProduct,
        stockQuantity: nextStock,
        availableStockCount: nextStock,
        status: result.data.status as ProductStatus,
      });
      form.setValue('stockQuantity', nextStock);
      form.setValue('status', result.data.status as ProductStatus);
      setStockDelta('');
      setStockReason('');
      toast.success(`Stock updated to ${nextStock}`);
    } else {
      toast.error('Stock update failed', { description: result.message });
    }
  };

  const isLoading = isPending || previewSkeletons;
  const isConnected = data?.meta.backendStatus === 'connected';
  const isSaving = createMutation.isPending || updateMutation.isPending;
  const previewTitle = form.watch('title');
  const previewPrice = form.watch('priceUsd');
  const previewSummary = form.watch('buyerSummary');
  const previewStock = editingProduct?.stockQuantity ?? form.watch('stockQuantity');
  const deliveryEnabled = form.watch('deliveryEnabled') ?? false;
  const deliveryTypeId = form.watch('deliveryTypeId') ?? '';
  const deliveryTypes = deliveryTypesQuery.data?.items ?? [];
  const selectedDeliveryType =
    deliveryTypes.find((deliveryType) => deliveryType.id === deliveryTypeId) ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Products"
        description="Manage USD-priced digital listings, Owner-controlled stock, and delivery settings from one place."
        actions={
          <Button type="button" size="sm" className="h-9" onClick={openCreateDrawer}>
            <Plus className="h-4 w-4" />
            <span>New Product</span>
          </Button>
        }
      />

      <BackendNoticeLine
        connected={isConnected}
        text="USD-only pricing enforced across all listings. Stock is managed here by the Owner and is never derived from delivery spreadsheets."
      />

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search product title, slug, or category..."
          ariaLabel="Search products"
        />
        <SegmentedFilter
          ariaLabel="Filter products by status"
          options={STATUS_OPTIONS}
          value={status}
          onChange={setStatus}
        />
      </div>

      <DataTablePanel
        columns={COLUMNS}
        isLoading={isLoading}
        isEmpty={!data || data.items.length === 0}
        emptyIcon={Package}
        emptyTitle={isConnected ? 'No products created yet' : 'Products are temporarily unavailable'}
        emptyDescription={
          isConnected
            ? 'Create your first product listing with its initial stock to start accepting orders.'
            : 'Please refresh in a moment or try again later.'
        }
        emptyAction={
          <Button type="button" variant="outline" size="sm" onClick={openCreateDrawer}>
            <Plus className="h-4 w-4" />
            <span>Create First Product</span>
          </Button>
        }
      >
        {data?.items.map((product) => (
          <TableRow key={product.id}>
            <TableCell>
              <div className="font-medium text-foreground">{product.title}</div>
              <div className="font-mono text-[11px] text-muted-foreground">{product.slug}</div>
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">
              {product.platformName} · {product.categoryName}
            </TableCell>
            <TableCell className="text-right font-mono text-xs font-medium tabular-nums">
              {formatUsdCents(product.priceUsdCents)}
            </TableCell>
            <TableCell className="text-xs capitalize text-muted-foreground">
              <div>{product.fulfillmentMode.replace('_', ' ')}</div>
              {product.deliveryTypeLabel && (
                <div className="text-[11px] normal-case text-foreground/70">
                  {product.deliveryTypeLabel}
                  {product.deliveryEnabled ? '' : ' (off)'}
                </div>
              )}
            </TableCell>
            <TableCell className="text-right">
              <div className="font-mono text-xs tabular-nums">{product.stockQuantity}</div>
              <StockBadge product={product} />
            </TableCell>
            <TableCell className="text-xs font-medium capitalize text-foreground">
              {product.status.replace(/_/g, ' ')}
            </TableCell>
            <TableCell className="text-right">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => openEditDrawer(product)}
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>Edit</span>
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </DataTablePanel>

      <Sheet
        open={drawerOpen}
        onOpenChange={(open) => {
          setDrawerOpen(open);
          if (!open) setEditingProduct(null);
        }}
      >
        <SheetContent side="right" className="sm:max-w-xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>
              {editingProduct ? 'Edit Product Listing' : 'Create Product Listing'}
            </SheetTitle>
            <SheetDescription>
              Stock entered here is the single source of availability. Checkout deducts it
              automatically and customers can never change it.
            </SheetDescription>
          </SheetHeader>

          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className="mt-2 space-y-4"
            noValidate
          >
            <div className="space-y-1.5">
              <Label htmlFor="product-title">Listing Title</Label>
              <Input
                id="product-title"
                placeholder="e.g., Facebook Aged Profile — Verified Email"
                value={form.watch('title')}
                onChange={(e) => handleTitleChange(e.target.value)}
              />
              <FieldError message={form.formState.errors.title?.message} />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="product-slug">URL Slug</Label>
                <Input
                  id="product-slug"
                  placeholder="facebook-aged-profile"
                  className="font-mono text-xs"
                  {...form.register('slug')}
                />
                <FieldError message={form.formState.errors.slug?.message} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="product-platform">Platform (Extensible)</Label>
                <Input
                  id="product-platform"
                  placeholder="Facebook"
                  {...form.register('platformName')}
                />
                <FieldError message={form.formState.errors.platformName?.message} />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="product-category">Category</Label>
                <Input
                  id="product-category"
                  list="product-category-suggestions"
                  placeholder="e.g., Facebook Business Managers"
                  {...form.register('categoryName')}
                />
                <datalist id="product-category-suggestions">
                  {categoriesQuery.data?.items.map((cat) => (
                    <option key={cat.id} value={cat.name} />
                  ))}
                </datalist>
                <FieldError message={form.formState.errors.categoryName?.message} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="product-price">Price (USD only)</Label>
                <Input
                  id="product-price"
                  inputMode="decimal"
                  placeholder="29.00"
                  className="font-mono tabular-nums"
                  {...form.register('priceUsd')}
                />
                <FieldError message={form.formState.errors.priceUsd?.message} />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-1.5 sm:col-span-1">
                <Label htmlFor="product-warranty">Warranty (Hours)</Label>
                <Input
                  id="product-warranty"
                  type="number"
                  min={0}
                  max={720}
                  className="font-mono tabular-nums"
                  {...form.register('warrantyHours', { valueAsNumber: true })}
                />
                <FieldError message={form.formState.errors.warrantyHours?.message} />
              </div>

              <div className="space-y-1.5 sm:col-span-1">
                <Label>Fulfillment Asset</Label>
                <Select
                  value={form.watch('fulfillmentMode')}
                  onValueChange={(value) =>
                    form.setValue(
                      'fulfillmentMode',
                      value as ProductFormValues['fulfillmentMode'],
                      { shouldValidate: true }
                    )
                  }
                >
                  <SelectTrigger aria-label="Fulfillment Asset">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="credential_vault">Google Sheets Delivery</SelectItem>
                    <SelectItem value="private_file">Private Delivery File</SelectItem>
                    <SelectItem value="combined">Sheets + Private File</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5 sm:col-span-1">
                <Label>Listing Status</Label>
                <Select
                  value={form.watch('status')}
                  onValueChange={(value) =>
                    form.setValue('status', value as ProductStatus, {
                      shouldValidate: true,
                    })
                  }
                >
                  <SelectTrigger aria-label="Listing Status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="draft">Draft</SelectItem>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="out_of_stock">Out of Stock</SelectItem>
                    <SelectItem value="archived">Archived</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-border p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium text-foreground">Automated Delivery</div>
                  <div className="text-xs text-muted-foreground">
                    Route this product to a shared Delivery Type. Stock stays Owner-managed.
                  </div>
                </div>
                <Switch
                  aria-label="Automated delivery enabled"
                  checked={deliveryEnabled}
                  onCheckedChange={(checked) =>
                    form.setValue('deliveryEnabled', checked, { shouldValidate: true })
                  }
                />
              </div>

              <div className="space-y-1.5">
                <Label>Delivery Type</Label>
                <Select
                  value={deliveryTypeId}
                  onValueChange={(value) =>
                    form.setValue('deliveryTypeId', value, { shouldValidate: true })
                  }
                >
                  <SelectTrigger aria-label="Delivery Type">
                    <SelectValue placeholder="Select a Delivery Type" />
                  </SelectTrigger>
                  <SelectContent>
                    {deliveryTypes.length === 0 ? (
                      <SelectItem value="__none" disabled>
                        No Delivery Types configured
                      </SelectItem>
                    ) : (
                      deliveryTypes.map((deliveryType) => (
                        <SelectItem key={deliveryType.id} value={deliveryType.id}>
                          {deliveryType.label} · {deliveryType.platform}
                          {deliveryType.isEnabled ? '' : ' (disabled)'}
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
                <FieldError message={form.formState.errors.deliveryTypeId?.message} />
              </div>

              {selectedDeliveryType && (
                <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="text-muted-foreground">Platform</dt>
                    <dd className="font-medium capitalize text-foreground">
                      {selectedDeliveryType.platform}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Source tab</dt>
                    <dd className="truncate font-mono text-[11px] text-foreground">
                      {selectedDeliveryType.sourceSheetTitle ?? 'Tab'} · gid{' '}
                      {selectedDeliveryType.sourceSheetGid}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Template tab</dt>
                    <dd className="truncate font-mono text-[11px] text-foreground">
                      {selectedDeliveryType.templateSheetTitle ?? 'Tab'} · gid{' '}
                      {selectedDeliveryType.templateSheetGid}
                    </dd>
                  </div>
                </dl>
              )}

              {selectedDeliveryType && !selectedDeliveryType.isEnabled && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  This Delivery Type is deactivated. Turn off automated delivery or pick an
                  active type before saving.
                </p>
              )}
            </div>

            {!editingProduct && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="product-stock">Initial Stock</Label>
                  <Input
                    id="product-stock"
                    type="number"
                    min={0}
                    step={1}
                    className="font-mono tabular-nums"
                    {...form.register('stockQuantity', { valueAsNumber: true })}
                  />
                  <FieldError message={form.formState.errors.stockQuantity?.message} />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="product-low-stock">Low-Stock Threshold</Label>
                  <Input
                    id="product-low-stock"
                    type="number"
                    min={0}
                    step={1}
                    className="font-mono tabular-nums"
                    {...form.register('lowStockThreshold', { valueAsNumber: true })}
                  />
                  <FieldError message={form.formState.errors.lowStockThreshold?.message} />
                </div>
              </div>
            )}

            {editingProduct && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="product-low-stock-edit">Low-Stock Threshold</Label>
                  <Input
                    id="product-low-stock-edit"
                    type="number"
                    min={0}
                    step={1}
                    className="font-mono tabular-nums"
                    {...form.register('lowStockThreshold', { valueAsNumber: true })}
                  />
                  <FieldError message={form.formState.errors.lowStockThreshold?.message} />
                </div>

                <div className="rounded-xl border border-border bg-muted/40 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-medium text-foreground">Stock Control</div>
                      <div className="text-xs text-muted-foreground">
                        Available: <span className="font-mono tabular-nums">{editingProduct.stockQuantity}</span> · Threshold:{' '}
                        <span className="font-mono tabular-nums">{form.watch('lowStockThreshold')}</span>
                      </div>
                    </div>
                    <StockBadge product={editingProduct} />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-[120px_1fr]">
                    <div className="space-y-1.5">
                      <Label htmlFor="stock-delta">Change</Label>
                      <Input
                        id="stock-delta"
                        type="number"
                        step={1}
                        placeholder="+10 / -2"
                        className="font-mono tabular-nums"
                        value={stockDelta}
                        onChange={(e) => setStockDelta(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="stock-reason">Reason</Label>
                      <Input
                        id="stock-reason"
                        placeholder="New batch received / manual recount"
                        value={stockReason}
                        onChange={(e) => setStockReason(e.target.value)}
                      />
                    </div>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleAdjustStock}
                    disabled={adjustStockMutation.isPending}
                  >
                    {adjustStockMutation.isPending ? 'Updating…' : 'Apply Stock Change'}
                  </Button>

                  <div className="space-y-2 border-t border-border pt-3">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                      <History className="h-3.5 w-3.5" />
                      <span>Stock History</span>
                    </div>
                    {adjustmentsQuery.isPending ? (
                      <p className="text-xs text-muted-foreground">Loading history…</p>
                    ) : (adjustmentsQuery.data ?? []).length === 0 ? (
                      <p className="text-xs text-muted-foreground">No stock changes recorded yet.</p>
                    ) : (
                      <ul className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                        {(adjustmentsQuery.data ?? []).slice(0, 12).map((adj) => (
                          <li
                            key={adj.id}
                            className="flex items-start justify-between gap-3 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="truncate text-foreground">{adj.reason}</div>
                              <div className="text-[11px] text-muted-foreground">
                                {new Date(adj.createdAt).toLocaleString()} · {adj.source}
                              </div>
                            </div>
                            <span
                              className={
                                adj.delta > 0
                                  ? 'font-mono tabular-nums text-emerald-600 dark:text-emerald-400'
                                  : 'font-mono tabular-nums text-orange-600 dark:text-orange-400'
                              }
                            >
                              {adj.delta > 0 ? `+${adj.delta}` : adj.delta}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="product-buyer-summary">
                Buyer-Facing Summary (Never include internal sourcing details)
              </Label>
              <Textarea
                id="product-buyer-summary"
                rows={3}
                placeholder="Describe account age tier, included email access, and warranty coverage visible to buyers."
                {...form.register('buyerSummary')}
              />
              <FieldError message={form.formState.errors.buyerSummary?.message} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="product-internal-note">
                Internal Fulfillment Note (Owner-only · hidden from storefront)
              </Label>
              <Textarea
                id="product-internal-note"
                rows={2}
                placeholder="Optional internal delivery checklist or spreadsheet reminder."
                {...form.register('internalFulfillmentNote')}
              />
              <FieldError message={form.formState.errors.internalFulfillmentNote?.message} />
            </div>

            <div className="rounded-xl border border-dashed border-border p-4 space-y-1.5">
              <div className="text-xs font-medium text-muted-foreground">Buyer Preview</div>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-foreground">
                    {previewTitle || 'Untitled product'}
                  </div>
                  <p className="line-clamp-2 text-xs text-muted-foreground">
                    {previewSummary || 'Buyer-facing summary will appear here.'}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono text-sm font-semibold tabular-nums text-foreground">
                    {previewPrice ? `$${previewPrice}` : '$0.00'}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {Number(previewStock) > 0 ? `${previewStock} in stock` : 'Out of stock'}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  form.reset(DEFAULT_VALUES);
                  setEditingProduct(null);
                  setDrawerOpen(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSaving}>
                {isSaving
                  ? 'Saving…'
                  : editingProduct
                    ? 'Save Changes'
                    : 'Create Listing'}
              </Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
