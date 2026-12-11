'use client';

import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Package, Pencil, Plus } from 'lucide-react';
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
  useCategoriesQuery,
  useCreateProductMutation,
  useProductsQuery,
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
  { key: 'stock', label: 'Available Stock', align: 'right' as const },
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
  status: 'draft',
  buyerSummary: '',
  internalFulfillmentNote: '',
};

export function ProductsView() {
  const [search, setSearch] = React.useState('');
  const [status, setStatus] = React.useState<ProductStatus | 'all'>('all');
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [editingProduct, setEditingProduct] = React.useState<Product | null>(null);

  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const { data, isPending } = useProductsQuery({ search, status });
  const categoriesQuery = useCategoriesQuery({});
  const createMutation = useCreateProductMutation();
  const updateMutation = useUpdateProductMutation();

  const form = useForm<ProductFormValues>({
    resolver: zodResolver(productFormSchema),
    defaultValues: DEFAULT_VALUES,
  });

  const openCreateDrawer = () => {
    setEditingProduct(null);
    form.reset(DEFAULT_VALUES);
    setDrawerOpen(true);
  };

  const openEditDrawer = (product: Product) => {
    setEditingProduct(product);
    form.reset({
      title: product.title,
      slug: product.slug,
      platformName: product.platformName,
      categoryName: product.categoryName,
      priceUsd: (product.priceUsdCents / 100).toFixed(2),
      fulfillmentMode: product.fulfillmentMode,
      warrantyHours: product.warrantyHours,
      status: product.status,
      buyerSummary: product.buyerSummary,
      internalFulfillmentNote: product.internalFulfillmentNote,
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
      toast.info('Supabase backend not connected', { description: result.message });
    } else {
      toast.error(
        editingProduct ? 'Failed to update product' : 'Failed to create product',
        { description: result.message }
      );
    }
  };

  const isLoading = isPending || previewSkeletons;
  const isConnected = data?.meta.backendStatus === 'connected';
  const isSaving = createMutation.isPending || updateMutation.isPending;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Products"
        description="Manage USD-priced digital listings. Launching with Facebook-related products while keeping platform and category fields extensible."
        actions={
          <Button type="button" size="sm" className="h-9" onClick={openCreateDrawer}>
            <Plus className="h-4 w-4" />
            <span>New Product</span>
          </Button>
        }
      />

      <BackendNoticeLine
        connected={isConnected}
        text="USD-only pricing enforced across all listings. Internal inventory sources and private delivery files remain isolated from buyer-facing fields."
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
        emptyTitle={isConnected ? 'No products created yet' : 'No products loaded from Supabase yet'}
        emptyDescription={
          isConnected
            ? 'Create your first USD-priced Facebook product listing to start accepting orders and syncing Google Sheets stock.'
            : 'Once Supabase PostgreSQL is connected, your Facebook launch catalog—and any future platforms you add—will populate here with live USD pricing and stock counts.'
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
              {product.fulfillmentMode.replace('_', ' ')}
            </TableCell>
            <TableCell className="text-right font-mono text-xs tabular-nums">
              {product.availableStockCount}
            </TableCell>
            <TableCell className="text-xs font-medium capitalize text-foreground">
              {product.status.replace('_', ' ')}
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
        <SheetContent side="right" className="sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>
              {editingProduct ? 'Edit Product Listing' : 'Create Product Listing'}
            </SheetTitle>
            <SheetDescription>
              Facebook-first default with extensible platform naming. Buyer summary stays public on
              the storefront while internal fulfillment notes remain strictly Owner-only.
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
                placeholder="Optional internal Google Sheets tab mapping or private delivery bucket reminder."
                {...form.register('internalFulfillmentNote')}
              />
              <FieldError message={form.formState.errors.internalFulfillmentNote?.message} />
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
