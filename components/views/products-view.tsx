'use client';

import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import {
  ArrowDown,
  ArrowUp,
  History,
  Image as ImageIcon,
  ListChecks,
  Loader2,
  Package,
  Pencil,
  Plus,
  Star,
  Trash2,
  UploadCloud,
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
import { ProductDeleteDialog } from '@/components/views/product-delete-dialog';
import {
  productFormSchema,
  type ProductFormValues,
} from '@/lib/schemas/admin';
import { useWorkspaceStore } from '@/lib/store/workspace-store';
import type { Product, ProductImage, ProductStatus } from '@/lib/types/admin';

const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_SPEC_ROWS = 40;

interface StagedImage {
  key: string;
  file: File;
  previewUrl: string;
}

interface SpecRow {
  key: string;
  label: string;
  value: string;
}

function newSpecRow(label = '', value = ''): SpecRow {
  return { key: crypto.randomUUID(), label, value };
}

/** Multipart upload with real byte progress (fetch cannot report upload progress). */
function uploadWithProgress(
  url: string,
  form: FormData,
  onProgress: (percent: number) => void
): Promise<{ ok: boolean; status: number; json: Record<string, unknown> }> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(xhr.responseText) as Record<string, unknown>;
      } catch {
        json = {};
      }
      resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, json });
    };
    xhr.onerror = () => resolve({ ok: false, status: 0, json: {} });
    xhr.send(form);
  });
}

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
  categoryId: '',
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
  const [deletingProduct, setDeletingProduct] = React.useState<Product | null>(null);
  const [stockDelta, setStockDelta] = React.useState('');
  const [stockReason, setStockReason] = React.useState('');

  // Product media (images + specifications) - display content only.
  const [productImages, setProductImages] = React.useState<ProductImage[]>([]);
  const [stagedImages, setStagedImages] = React.useState<StagedImage[]>([]);
  const [specRows, setSpecRows] = React.useState<SpecRow[]>([newSpecRow()]);
  const [specsTouched, setSpecsTouched] = React.useState(false);
  const [contentLoading, setContentLoading] = React.useState(false);
  const [contentError, setContentError] = React.useState<string | null>(null);
  const [imageBusy, setImageBusy] = React.useState(false);
  const [imageProgress, setImageProgress] = React.useState<{
    label: string;
    percent: number;
  } | null>(null);
  const [imageError, setImageError] = React.useState<string | null>(null);
  const [replacingImageId, setReplacingImageId] = React.useState<string | null>(null);
  const imageInputRef = React.useRef<HTMLInputElement | null>(null);
  const replaceInputRef = React.useRef<HTMLInputElement | null>(null);
  const stagedImagesRef = React.useRef<StagedImage[]>([]);
  stagedImagesRef.current = stagedImages;

  React.useEffect(
    () => () => {
      for (const image of stagedImagesRef.current) URL.revokeObjectURL(image.previewUrl);
    },
    []
  );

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
    setProductImages([]);
    setStagedImages([]);
    setSpecRows([newSpecRow()]);
    setSpecsTouched(false);
    setContentError(null);
    setImageError(null);
    form.reset(DEFAULT_VALUES);
    setDrawerOpen(true);
  };

  const openEditDrawer = (product: Product) => {
    setEditingProduct(product);
    setStockDelta('');
    setStockReason('');
    setProductImages([]);
    setStagedImages([]);
    setSpecRows([]);
    setSpecsTouched(false);
    setContentError(null);
    setImageError(null);
    form.reset({
      title: product.title,
      slug: product.slug,
      platformName: product.platformName,
      categoryId: product.categoryId,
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
    void loadProductContent(product.id);
  };

  const loadProductContent = async (productId: string) => {
    setContentLoading(true);
    setContentError(null);
    try {
      const response = await fetch(`/api/admin/products/${encodeURIComponent(productId)}/content`, {
        cache: 'no-store',
      });
      const json = (await response.json().catch(() => ({}))) as {
        images?: ProductImage[];
        specs?: Array<{ id: string; label: string; value: string }>;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(json.message ?? 'Could not load product media.');
      }
      setProductImages(json.images ?? []);
      setSpecRows(
        (json.specs ?? []).map((spec) => ({
          key: spec.id,
          label: spec.label,
          value: spec.value,
        }))
      );
      setSpecsTouched(false);
    } catch (error) {
      setContentError(
        error instanceof Error ? error.message : 'Could not load product media.'
      );
    } finally {
      setContentLoading(false);
    }
  };

  const validateImageFile = (file: File): string | null => {
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      return `${file.name}: use a PNG, JPG or WebP image.`;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      return `${file.name}: each image must be 2 MB or smaller.`;
    }
    return null;
  };

  /** New products stage files locally; they upload right after the product exists. */
  const handleSelectImages = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setImageError(null);
    if (editingProduct) {
      void uploadImages(Array.from(files));
      return;
    }
    const next: StagedImage[] = [];
    for (const file of Array.from(files)) {
      const problem = validateImageFile(file);
      if (problem) {
        setImageError(problem);
        continue;
      }
      next.push({
        key: crypto.randomUUID(),
        file,
        previewUrl: URL.createObjectURL(file),
      });
    }
    setStagedImages((prev) => [...prev, ...next]);
    if (imageInputRef.current) imageInputRef.current.value = '';
  };

  const uploadImages = async (files: File[]) => {
    if (!editingProduct || files.length === 0) return;
    setImageBusy(true);
    setImageError(null);
    let uploaded = 0;
    for (const [index, file] of files.entries()) {
      const problem = validateImageFile(file);
      if (problem) {
        setImageError(problem);
        continue;
      }
      const form = new FormData();
      form.append('file', file);
      const result = await uploadWithProgress(
        `/api/admin/products/${editingProduct.id}/images`,
        form,
        (percent) =>
          setImageProgress({
            label: `Uploading ${index + 1} of ${files.length}`,
            percent,
          })
      );
      if (!result.ok) {
        setImageError((result.json.message as string) ?? 'Upload failed.');
        continue;
      }
      uploaded += 1;
      setProductImages((prev) => [...prev, result.json.data as ProductImage]);
    }
    setImageProgress(null);
    setImageBusy(false);
    if (uploaded > 0) toast.success(`${uploaded} image${uploaded === 1 ? '' : 's'} uploaded`);
    if (imageInputRef.current) imageInputRef.current.value = '';
  };

  const applyGalleryOrder = async (images: ProductImage[], primaryId: string) => {
    if (!editingProduct) return;
    setImageBusy(true);
    setImageError(null);
    try {
      const response = await fetch(
        `/api/admin/products/${encodeURIComponent(editingProduct.id)}/images`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderedIds: images.map((image) => image.id), primaryId }),
        }
      );
      const json = (await response.json().catch(() => ({}))) as {
        data?: ProductImage[];
        message?: string;
      };
      if (!response.ok || !json.data) {
        throw new Error(json.message ?? 'Could not update the gallery.');
      }
      setProductImages(json.data);
    } catch (error) {
      setImageError(error instanceof Error ? error.message : 'Could not update the gallery.');
    } finally {
      setImageBusy(false);
    }
  };

  const setCoverImage = (imageId: string) =>
    void applyGalleryOrder(productImages, imageId);

  const moveImage = (imageId: string, direction: -1 | 1) => {
    const index = productImages.findIndex((image) => image.id === imageId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= productImages.length) return;
    const next = [...productImages];
    [next[index], next[target]] = [next[target], next[index]];
    const primaryId =
      productImages.find((image) => image.isPrimary)?.id ?? next[0]?.id ?? '';
    void applyGalleryOrder(next, primaryId);
  };

  const removeImage = async (imageId: string) => {
    if (!editingProduct) return;
    setImageBusy(true);
    setImageError(null);
    try {
      const response = await fetch(
        `/api/admin/products/${encodeURIComponent(editingProduct.id)}/images/${encodeURIComponent(imageId)}`,
        { method: 'DELETE' }
      );
      const json = (await response.json().catch(() => ({}))) as { message?: string };
      if (!response.ok) throw new Error(json.message ?? 'Could not remove the image.');
      setProductImages((prev) => {
        const wasPrimary = prev.find((image) => image.id === imageId)?.isPrimary ?? false;
        const next = prev.filter((image) => image.id !== imageId);
        // The API promotes the next image; mirror that so the cover badge stays accurate.
        if (wasPrimary && next.length > 0) next[0] = { ...next[0], isPrimary: true };
        return next;
      });
      toast.success('Image removed');
    } catch (error) {
      setImageError(error instanceof Error ? error.message : 'Could not remove the image.');
    } finally {
      setImageBusy(false);
    }
  };

  const handleReplaceFile = async (file: File | undefined) => {
    if (!file || !editingProduct || !replacingImageId) return;
    const problem = validateImageFile(file);
    if (problem) {
      setImageError(problem);
      return;
    }
    setImageBusy(true);
    setImageError(null);
    const form = new FormData();
    form.append('file', file);
    const result = await uploadWithProgress(
      `/api/admin/products/${editingProduct.id}/images/${replacingImageId}`,
      form,
      (percent) => setImageProgress({ label: 'Replacing image', percent })
    );
    if (result.ok && result.json.data) {
      const replaced = result.json.data as ProductImage;
      setProductImages((prev) =>
        prev.map((image) => (image.id === replaced.id ? replaced : image))
      );
      toast.success('Image replaced');
    } else {
      setImageError((result.json.message as string) ?? 'Could not replace the image.');
    }
    setImageProgress(null);
    setImageBusy(false);
    setReplacingImageId(null);
    if (replaceInputRef.current) replaceInputRef.current.value = '';
  };

  const removeStagedImage = (key: string) => {
    setStagedImages((prev) => {
      const target = prev.find((image) => image.key === key);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((image) => image.key !== key);
    });
  };

  const moveStagedImage = (key: string, direction: -1 | 1) => {
    setStagedImages((prev) => {
      const index = prev.findIndex((image) => image.key === key);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const updateSpecRow = (key: string, patch: Partial<Pick<SpecRow, 'label' | 'value'>>) => {
    setSpecsTouched(true);
    setSpecRows((prev) =>
      prev.map((row) => (row.key === key ? { ...row, ...patch } : row))
    );
  };

  const moveSpecRow = (key: string, direction: -1 | 1) => {
    setSpecsTouched(true);
    setSpecRows((prev) => {
      const index = prev.findIndex((row) => row.key === key);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const removeSpecRow = (key: string) => {
    setSpecsTouched(true);
    setSpecRows((prev) => prev.filter((row) => row.key !== key));
  };

  const saveSpecs = async (productId: string): Promise<string | null> => {
    const cleaned = specRows
      .map((row) => ({ label: row.label.trim(), value: row.value.trim() }))
      .filter((row) => row.label || row.value);

    const incomplete = cleaned.find((row) => !row.label || !row.value);
    if (incomplete) {
      return 'Every specification needs both a label and a value.';
    }

    const response = await fetch(
      `/api/admin/products/${encodeURIComponent(productId)}/specs`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ specs: cleaned }),
      }
    );
    const json = (await response.json().catch(() => ({}))) as {
      specs?: Array<{ id: string; label: string; value: string }>;
      message?: string;
    };
    if (!response.ok) {
      return json.message ?? 'Could not save specifications.';
    }
    setSpecRows(
      (json.specs ?? []).map((spec) => ({
        key: spec.id,
        label: spec.label,
        value: spec.value,
      }))
    );
    setSpecsTouched(false);
    return null;
  };

  const uploadStagedImages = async (productId: string): Promise<number> => {
    const files = stagedImages.map((image) => image.file);
    if (files.length === 0) return 0;
    setImageBusy(true);
    let uploaded = 0;
    for (const [index, file] of files.entries()) {
      const form = new FormData();
      form.append('file', file);
      const result = await uploadWithProgress(
        `/api/admin/products/${productId}/images`,
        form,
        (percent) =>
          setImageProgress({ label: `Uploading ${index + 1} of ${files.length}`, percent })
      );
      if (result.ok) uploaded += 1;
    }
    setImageProgress(null);
    setImageBusy(false);
    for (const image of stagedImages) URL.revokeObjectURL(image.previewUrl);
    setStagedImages([]);
    if (uploaded > 0) {
      toast.success(`${uploaded} image${uploaded === 1 ? '' : 's'} uploaded`);
    }
    return files.length - uploaded;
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
      const productId = editingProduct?.id ?? result.data?.id;
      if (productId) {
        if (!editingProduct) {
          const failedUploads = await uploadStagedImages(productId);
          if (failedUploads > 0) {
            toast.error(`${failedUploads} image(s) could not be uploaded. Open the product to retry.`);
          }
        }
        const hasSpecs = specRows.some((row) => row.label.trim() || row.value.trim());
        if (specsTouched || (!editingProduct && hasSpecs)) {
          const specsError = await saveSpecs(productId);
          if (specsError) {
            toast.error('Product saved, but specifications were not saved', {
              description: specsError,
            });
          }
        }
      }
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
  const categories = categoriesQuery.data?.items ?? [];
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
              <div className="flex items-center justify-end gap-1.5">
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
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2.5 text-xs hover:border-destructive/60 hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => setDeletingProduct(product)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete</span>
                </Button>
              </div>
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
                <Select
                  value={form.watch('categoryId')}
                  onValueChange={(value) =>
                    form.setValue('categoryId', value, { shouldValidate: true })
                  }
                >
                  <SelectTrigger id="product-category" aria-label="Category">
                    <SelectValue placeholder="Select a category" />
                  </SelectTrigger>
                  <SelectContent>
                    {categories.length === 0 ? (
                      <SelectItem value="__none" disabled>
                        No categories configured
                      </SelectItem>
                    ) : (
                      categories.map((cat) => (
                        <SelectItem key={cat.id} value={cat.id}>
                          {cat.name} · {cat.platformName}
                          {cat.isVisible ? '' : ' (hidden)'}
                        </SelectItem>
                      ))
                    )}
                  </SelectContent>
                </Select>
                <p className="text-[11px] text-muted-foreground">
                  Categories are created and edited in Categories &amp; Platforms.
                </p>
                <FieldError message={form.formState.errors.categoryId?.message} />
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
                    Choose the Account Type whose Google Sheet tab supplies this product.
                    Stock stays Owner-managed.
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
                <Label>Account Type</Label>
                <Select
                  value={deliveryTypeId}
                  onValueChange={(value) =>
                    form.setValue('deliveryTypeId', value, { shouldValidate: true })
                  }
                >
                  <SelectTrigger aria-label="Account Type">
                    <SelectValue placeholder="Select an Account Type" />
                  </SelectTrigger>
                  <SelectContent>
                    {deliveryTypes.length === 0 ? (
                      <SelectItem value="__none" disabled>
                        No Account Types configured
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
                <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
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
                </dl>
              )}

              {selectedDeliveryType && !selectedDeliveryType.isEnabled && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  This Account Type is deactivated. Turn off automated delivery or pick an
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

            {/* Product images */}
            <div className="space-y-3 rounded-xl border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ImageIcon className="h-4 w-4 text-muted-foreground" />
                  <span className="text-sm font-medium text-foreground">Product images</span>
                </div>
                <span className="rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                  {editingProduct
                    ? `${productImages.length} saved`
                    : `${stagedImages.length} selected`}
                </span>
              </div>

              {editingProduct && contentLoading && (
                <p className="text-xs text-muted-foreground">Loading images…</p>
              )}

              {editingProduct && productImages.length > 0 && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {productImages.map((image, index) => (
                    <div
                      key={image.id}
                      className="overflow-hidden rounded-lg border border-border bg-white"
                    >
                      <div className="relative aspect-[4/3]">
                        {image.url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={image.url}
                            alt={image.altText || 'Product image'}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center text-[10px] text-muted-foreground">
                            No preview
                          </div>
                        )}
                        {image.isPrimary && (
                          <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded bg-primary px-1.5 py-0.5 text-[9px] font-bold text-primary-foreground">
                            <Star className="h-2.5 w-2.5 fill-current" />
                            Cover
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-1 border-t border-border bg-card px-1.5 py-1">
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            aria-label="Move image up"
                            disabled={index === 0 || imageBusy}
                            onClick={() => moveImage(image.id, -1)}
                            className="rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            aria-label="Move image down"
                            disabled={index === productImages.length - 1 || imageBusy}
                            onClick={() => moveImage(image.id, 1)}
                            className="rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                        </div>
                        <div className="flex items-center gap-0.5">
                          {!image.isPrimary && (
                            <button
                              type="button"
                              title="Set as cover"
                              aria-label="Set as cover image"
                              disabled={imageBusy}
                              onClick={() => setCoverImage(image.id)}
                              className="rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                            >
                              <Star className="h-3 w-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            title="Replace image"
                            aria-label="Replace image"
                            disabled={imageBusy}
                            onClick={() => {
                              setReplacingImageId(image.id);
                              replaceInputRef.current?.click();
                            }}
                            className="rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                          >
                            <UploadCloud className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Remove image"
                            aria-label="Remove image"
                            disabled={imageBusy}
                            onClick={() => void removeImage(image.id)}
                            className="rounded p-1 text-destructive hover:opacity-80 disabled:opacity-30"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {!editingProduct && stagedImages.length > 0 && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {stagedImages.map((image, index) => (
                    <div
                      key={image.key}
                      className="overflow-hidden rounded-lg border border-border bg-white"
                    >
                      <div className="relative aspect-[4/3]">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={image.previewUrl}
                          alt={image.file.name}
                          className="h-full w-full object-cover"
                        />
                        {index === 0 && (
                          <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded bg-primary px-1.5 py-0.5 text-[9px] font-bold text-primary-foreground">
                            <Star className="h-2.5 w-2.5 fill-current" />
                            Cover
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-1 border-t border-border bg-card px-1.5 py-1">
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            aria-label="Move image up"
                            disabled={index === 0}
                            onClick={() => moveStagedImage(image.key, -1)}
                            className="rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            aria-label="Move image down"
                            disabled={index === stagedImages.length - 1}
                            onClick={() => moveStagedImage(image.key, 1)}
                            className="rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-30"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                        </div>
                        <button
                          type="button"
                          aria-label="Remove image"
                          onClick={() => removeStagedImage(image.key)}
                          className="rounded p-1 text-destructive hover:opacity-80"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={imageBusy}
                  onClick={() => imageInputRef.current?.click()}
                >
                  <UploadCloud className="h-3.5 w-3.5" />
                  Add images
                </Button>
                {imageProgress && (
                  <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    {imageProgress.label} · {imageProgress.percent}%
                  </span>
                )}
              </div>

              {imageProgress && (
                <div
                  className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-valuenow={imageProgress.percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="h-full bg-primary transition-all"
                    style={{ width: `${imageProgress.percent}%` }}
                  />
                </div>
              )}

              <input
                ref={imageInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                className="sr-only"
                onChange={(event) => handleSelectImages(event.target.files)}
              />
              <input
                ref={replaceInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(event) => void handleReplaceFile(event.target.files?.[0])}
              />

              <p className="text-[11px] text-muted-foreground">
                PNG, JPG or WebP · up to 2 MB each. The cover image is used on product cards; every
                image appears in the product gallery.
              </p>
              {imageError && <p className="text-xs font-medium text-destructive">{imageError}</p>}
              {contentError && (
                <p className="text-xs font-medium text-destructive">{contentError}</p>
              )}
            </div>

            {/* Specifications */}
            <div className="space-y-3 rounded-xl border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ListChecks className="h-4 w-4 text-muted-foreground" />
                  <span className="text-sm font-medium text-foreground">Specifications</span>
                </div>
                <span className="rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                  {specRows.length} / {MAX_SPEC_ROWS}
                </span>
              </div>

              {specRows.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No specifications yet. The Buyer specifications card stays hidden until at least
                  one is added.
                </p>
              ) : (
                <div className="space-y-2">
                  {specRows.map((row, index) => (
                    <div key={row.key} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <Input
                        aria-label={`Specification ${index + 1} label`}
                        placeholder="Label (e.g., Country)"
                        value={row.label}
                        maxLength={60}
                        onChange={(event) =>
                          updateSpecRow(row.key, { label: event.target.value })
                        }
                        className="sm:w-44"
                      />
                      <Input
                        aria-label={`Specification ${index + 1} value`}
                        placeholder="Value (e.g., USA)"
                        value={row.value}
                        maxLength={500}
                        onChange={(event) =>
                          updateSpecRow(row.key, { value: event.target.value })
                        }
                        className="flex-1"
                      />
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          aria-label="Move specification up"
                          disabled={index === 0}
                          onClick={() => moveSpecRow(row.key, -1)}
                          className="rounded p-1.5 text-muted-foreground hover:text-foreground disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="Move specification down"
                          disabled={index === specRows.length - 1}
                          onClick={() => moveSpecRow(row.key, 1)}
                          className="rounded p-1.5 text-muted-foreground hover:text-foreground disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="Remove specification"
                          onClick={() => removeSpecRow(row.key)}
                          className="rounded p-1.5 text-destructive hover:opacity-80"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={specRows.length >= MAX_SPEC_ROWS}
                onClick={() => {
                  setSpecsTouched(true);
                  setSpecRows((prev) => [...prev, newSpecRow()]);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                Add specification
              </Button>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="product-buyer-summary">
                Buyer-Facing Summary <span className="font-normal text-muted-foreground">(optional)</span>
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

      <ProductDeleteDialog
        key={deletingProduct?.id ?? 'closed'}
        product={deletingProduct}
        open={Boolean(deletingProduct)}
        onOpenChange={(open) => {
          if (!open) setDeletingProduct(null);
        }}
      />
    </div>
  );
}
