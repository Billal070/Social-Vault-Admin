'use client';

import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import {
  BadgeCheck,
  FolderTree,
  Globe,
  Layers,
  Megaphone,
  Pencil,
  Plus,
  Shield,
  Sparkles,
  Tag,
  Trash2,
  UploadCloud,
  Users,
  Wallet,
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
import { Switch } from '@/components/ui/switch';
import { TableCell, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import {
  BackendNoticeLine,
  DataTablePanel,
  FieldError,
  PageHeader,
  SearchInput,
} from '@/components/admin/shared';
import { toSlug } from '@/lib/format/currency';
import {
  useCategoriesQuery,
  useCreateCategoryMutation,
  useUpdateCategoryMutation,
} from '@/lib/queries/admin-queries';
import {
  CATEGORY_ICON_OPTIONS,
  categoryFormSchema,
  type CategoryFormValues,
} from '@/lib/schemas/admin';
import { useWorkspaceStore } from '@/lib/store/workspace-store';
import type { Category } from '@/lib/types/admin';

const COLUMNS = [
  { key: 'name', label: 'Category Name' },
  { key: 'platform', label: 'Platform' },
  { key: 'slug', label: 'Slug' },
  { key: 'template', label: 'Default Delivery Format' },
  { key: 'products', label: 'Products', align: 'right' as const },
  { key: 'visibility', label: 'Storefront Visibility' },
  { key: 'actions', label: 'Actions', align: 'right' as const },
];

const DEFAULT_VALUES: CategoryFormValues = {
  name: '',
  slug: '',
  platformName: 'Facebook',
  description: '',
  defaultCredentialTemplate: 'fb-2fa-5',
  icon: 'layers',
  sortOrder: 0,
  isVisible: true,
};

const VALID_TEMPLATES = new Set(['fb-standard-4', 'fb-2fa-5', 'fb-full-6']);

function CategoryGlyph({ name, className }: { name: string; className?: string }) {
  switch (name) {
    case 'shield':
      return <Shield className={className} />;
    case 'users':
      return <Users className={className} />;
    case 'megaphone':
      return <Megaphone className={className} />;
    case 'badge-check':
      return <BadgeCheck className={className} />;
    case 'globe':
      return <Globe className={className} />;
    case 'tag':
      return <Tag className={className} />;
    case 'wallet':
      return <Wallet className={className} />;
    case 'sparkles':
      return <Sparkles className={className} />;
    case 'layers':
      return <Layers className={className} />;
    default:
      return <Layers className={className} />;
  }
}

function normalizeIcon(value: string | null | undefined): CategoryFormValues['icon'] {
  return CATEGORY_ICON_OPTIONS.includes(value as CategoryFormValues['icon'])
    ? (value as CategoryFormValues['icon'])
    : 'layers';
}

export function CategoriesView() {
  const [search, setSearch] = React.useState('');
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editingCategory, setEditingCategory] = React.useState<Category | null>(null);
  const [imagePreview, setImagePreview] = React.useState<string | null>(null);
  const [pendingPreview, setPendingPreview] = React.useState<string | null>(null);
  const [imageBusy, setImageBusy] = React.useState(false);
  const [imageError, setImageError] = React.useState<string | null>(null);
  const imageInputRef = React.useRef<HTMLInputElement | null>(null);

  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const queryClient = useQueryClient();
  const { data, isPending } = useCategoriesQuery({ search });
  const createMutation = useCreateCategoryMutation();
  const updateMutation = useUpdateCategoryMutation();

  const form = useForm<CategoryFormValues>({
    resolver: zodResolver(categoryFormSchema),
    defaultValues: DEFAULT_VALUES,
  });

  const openCreateDialog = () => {
    setEditingCategory(null);
    setImagePreview(null);
    setPendingPreview(null);
    setImageError(null);
    form.reset(DEFAULT_VALUES);
    setDialogOpen(true);
  };

  const openEditDialog = (cat: Category) => {
    setEditingCategory(cat);
    setImagePreview(cat.imageUrl);
    setPendingPreview(null);
    setImageError(null);
    const tpl = VALID_TEMPLATES.has(cat.defaultCredentialTemplate)
      ? (cat.defaultCredentialTemplate as CategoryFormValues['defaultCredentialTemplate'])
      : 'fb-2fa-5';
    form.reset({
      name: cat.name,
      slug: cat.slug,
      platformName: cat.platformName,
      description: cat.description,
      defaultCredentialTemplate: tpl,
      icon: normalizeIcon(cat.icon),
      sortOrder: cat.sortOrder,
      isVisible: cat.isVisible,
    });
    setDialogOpen(true);
  };

  const handleNameChange = (value: string) => {
    form.setValue('name', value, { shouldValidate: true });
    if (!editingCategory && !form.formState.dirtyFields.slug) {
      form.setValue('slug', toSlug(value), { shouldValidate: false });
    }
  };

  const handleToggleVisibility = async (cat: Category, nextVisible: boolean) => {
    const tpl = VALID_TEMPLATES.has(cat.defaultCredentialTemplate)
      ? (cat.defaultCredentialTemplate as CategoryFormValues['defaultCredentialTemplate'])
      : 'fb-2fa-5';
    const result = await updateMutation.mutateAsync({
      categoryId: cat.id,
      input: {
        name: cat.name,
        slug: cat.slug,
        platformName: cat.platformName,
        description: cat.description,
        defaultCredentialTemplate: tpl,
        icon: normalizeIcon(cat.icon),
        sortOrder: cat.sortOrder,
        isVisible: nextVisible,
      },
    });
    if (result.ok) {
      toast.success(nextVisible ? 'Category visible on storefront' : 'Category hidden from storefront');
    } else if (result.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Live data is unavailable', { description: result.message });
    } else {
      toast.error('Failed to update visibility', { description: result.message });
    }
  };

  const handleImageFile = async (file: File | undefined) => {
    if (!file || !editingCategory) return;
    setImageError(null);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setImageError('Use a PNG, JPG or WebP image.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setImageError('Image must be 2 MB or smaller.');
      return;
    }

    const localUrl = URL.createObjectURL(file);
    setPendingPreview(localUrl);
    setImageBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const response = await fetch(
        `/api/admin/categories/${encodeURIComponent(editingCategory.id)}/image`,
        { method: 'POST', body: form, credentials: 'same-origin', cache: 'no-store' }
      );
      const json = (await response.json().catch(() => ({}))) as {
        data?: { imageUrl?: string | null };
        message?: string;
      };
      if (!response.ok) throw new Error(json.message ?? 'Could not upload the image.');
      setImagePreview(json.data?.imageUrl ?? null);
      await queryClient.invalidateQueries({ queryKey: ['admin', 'categories'] });
      toast.success('Category image saved');
    } catch (error) {
      setImageError(error instanceof Error ? error.message : 'Could not upload the image.');
    } finally {
      URL.revokeObjectURL(localUrl);
      setPendingPreview(null);
      setImageBusy(false);
      if (imageInputRef.current) imageInputRef.current.value = '';
    }
  };

  const handleRemoveImage = async () => {
    if (!editingCategory || imageBusy) return;
    setImageError(null);
    setImageBusy(true);
    try {
      const response = await fetch(
        `/api/admin/categories/${encodeURIComponent(editingCategory.id)}/image`,
        { method: 'DELETE', credentials: 'same-origin', cache: 'no-store' }
      );
      const json = (await response.json().catch(() => ({}))) as { message?: string };
      if (!response.ok) throw new Error(json.message ?? 'Could not remove the image.');
      setImagePreview(null);
      await queryClient.invalidateQueries({ queryKey: ['admin', 'categories'] });
      toast.success('Category image removed');
    } catch (error) {
      setImageError(error instanceof Error ? error.message : 'Could not remove the image.');
    } finally {
      setImageBusy(false);
    }
  };

  const onSubmit = async (values: CategoryFormValues) => {
    const result = editingCategory
      ? await updateMutation.mutateAsync({ categoryId: editingCategory.id, input: values })
      : await createMutation.mutateAsync(values);
    if (result.ok) {
      toast.success(editingCategory ? 'Category updated' : 'Category created');
      form.reset(DEFAULT_VALUES);
      setEditingCategory(null);
      setDialogOpen(false);
    } else if (result.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Live data is unavailable', { description: result.message });
    } else {
      toast.error(
        editingCategory ? 'Failed to update category' : 'Failed to create category',
        { description: result.message }
      );
    }
  };

  const isConnected = data?.meta.backendStatus === 'connected';
  const isSaving = createMutation.isPending || updateMutation.isPending;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Categories & Platforms"
        description="Data-driven taxonomy starting with Facebook-related products. Add new platforms and categories dynamically as Social Vault expands."
        actions={
          <Button type="button" size="sm" className="h-9" onClick={openCreateDialog}>
            <Plus className="h-4 w-4" />
            <span>New Category</span>
          </Button>
        }
      />

      <BackendNoticeLine
        connected={isConnected}
        text="No inactive third-party platforms are hardcoded at launch. Categories and platform groups are created and managed directly by the Owner."
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search category or platform..."
          ariaLabel="Search categories"
        />
      </div>

      <DataTablePanel
        columns={COLUMNS}
        isLoading={isPending || previewSkeletons}
        isEmpty={!data || data.items.length === 0}
        emptyIcon={FolderTree}
        emptyTitle="No categories stored yet"
        emptyDescription="Create your first category to organize products, then expand into other platforms anytime."
        emptyAction={
          <Button type="button" variant="outline" size="sm" onClick={openCreateDialog}>
            <Plus className="h-4 w-4" />
            <span>Create First Category</span>
          </Button>
        }
      >
        {data?.items.map((cat) => (
          <TableRow key={cat.id}>
            <TableCell className="font-medium text-foreground">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-white text-muted-foreground">
                  {cat.imageUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={cat.imageUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <CategoryGlyph name={cat.icon ?? 'layers'} className="h-4 w-4" />
                  )}
                </span>
                <span className="truncate">{cat.name}</span>
              </div>
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">{cat.platformName}</TableCell>
            <TableCell className="font-mono text-xs text-muted-foreground">{cat.slug}</TableCell>
            <TableCell className="font-mono text-xs text-muted-foreground">
              {cat.defaultCredentialTemplate}
            </TableCell>
            <TableCell className="text-right font-mono text-xs tabular-nums">
              {cat.productCount}
            </TableCell>
            <TableCell>
              <div className="flex items-center gap-2">
                <Switch
                  checked={cat.isVisible}
                  disabled={updateMutation.isPending}
                  aria-label={`Toggle storefront visibility for ${cat.name}`}
                  onCheckedChange={(checked) => handleToggleVisibility(cat, checked)}
                />
                <span className="text-xs text-foreground">
                  {cat.isVisible ? 'Visible' : 'Hidden'}
                </span>
              </div>
            </TableCell>
            <TableCell className="text-right">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => openEditDialog(cat)}
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>Edit</span>
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </DataTablePanel>

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setEditingCategory(null);
        }}
      >
        <DialogContent className="flex max-h-[90dvh] flex-col gap-4 overflow-hidden sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingCategory ? 'Edit Category' : 'Create Category'}</DialogTitle>
            <DialogDescription>
              Define a marketplace category, storefront visibility, and default internal credential
              template.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className="flex min-h-0 flex-1 flex-col gap-4"
            noValidate
          >
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cat-name">Category Name</Label>
                <Input
                  id="cat-name"
                  placeholder="e.g., Facebook Aged Accounts"
                  value={form.watch('name')}
                  onChange={(e) => handleNameChange(e.target.value)}
                />
                <FieldError message={form.formState.errors.name?.message} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cat-platform">Platform Name</Label>
                <Input
                  id="cat-platform"
                  placeholder="Facebook"
                  {...form.register('platformName')}
                />
                <FieldError message={form.formState.errors.platformName?.message} />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cat-slug">Slug</Label>
                <Input
                  id="cat-slug"
                  placeholder="facebook-aged-accounts"
                  className="font-mono text-xs"
                  {...form.register('slug')}
                />
                <FieldError message={form.formState.errors.slug?.message} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cat-sort">Sort Priority</Label>
                <Input
                  id="cat-sort"
                  type="number"
                  min={0}
                  max={999}
                  className="font-mono tabular-nums"
                  {...form.register('sortOrder', { valueAsNumber: true })}
                />
                <FieldError message={form.formState.errors.sortOrder?.message} />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Default Internal Credential Template</Label>
              <Select
                value={form.watch('defaultCredentialTemplate')}
                onValueChange={(value) =>
                  form.setValue(
                    'defaultCredentialTemplate',
                    value as CategoryFormValues['defaultCredentialTemplate']
                  )
                }
              >
                <SelectTrigger aria-label="Default Credential Template">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="fb-standard-4">Facebook Standard (4 columns)</SelectItem>
                  <SelectItem value="fb-2fa-5">Facebook + 2FA Key (5 columns)</SelectItem>
                  <SelectItem value="fb-full-6">Facebook Full Recovery (6 columns)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cat-description">Buyer-Facing Description</Label>
              <Textarea
                id="cat-description"
                rows={2}
                placeholder="Concise summary displayed on the Social Vault buyer storefront."
                {...form.register('description')}
              />
              <FieldError message={form.formState.errors.description?.message} />
            </div>

            <div className="space-y-1.5">
              <Label>Category Icon</Label>
              <Select
                value={form.watch('icon')}
                onValueChange={(value) =>
                  form.setValue('icon', value as CategoryFormValues['icon'], {
                    shouldValidate: true,
                  })
                }
              >
                <SelectTrigger aria-label="Category icon">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CATEGORY_ICON_OPTIONS.map((key) => (
                    <SelectItem key={key} value={key}>
                      {key}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground">
                Shown on the Buyer storefront when no custom image is uploaded.
              </p>
            </div>

            <div className="space-y-3 rounded-xl border border-border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-foreground">Category Image</span>
                <span className="rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                  {imagePreview ? 'Custom' : 'Icon fallback'}
                </span>
              </div>

              <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-white">
                  {pendingPreview || imagePreview ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={pendingPreview ?? imagePreview ?? ''}
                      alt="Category image preview"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <CategoryGlyph
                      name={form.watch('icon') ?? 'layers'}
                      className="h-7 w-7 text-muted-foreground"
                    />
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-2">
                  {editingCategory ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={imageBusy}
                        onClick={() => imageInputRef.current?.click()}
                      >
                        <UploadCloud className="h-3.5 w-3.5" />
                        {imagePreview ? 'Replace image' : 'Upload image'}
                      </Button>
                      {imagePreview && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={imageBusy}
                          onClick={() => void handleRemoveImage()}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Remove
                        </Button>
                      )}
                      {imageBusy && (
                        <span className="text-[11px] text-muted-foreground">Uploading…</span>
                      )}
                    </div>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">
                      Create the category first, then upload a custom image.
                    </p>
                  )}
                  <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    onChange={(event) => void handleImageFile(event.target.files?.[0])}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    PNG, JPG or WebP · up to 2 MB.
                  </p>
                  {imageError && (
                    <p className="text-xs font-medium text-destructive">{imageError}</p>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border px-3.5 py-2.5">
              <div>
                <Label htmlFor="cat-visible" className="text-xs font-medium">
                  Visible on Buyer Storefront
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  Controls whether buyers can browse this category once published.
                </p>
              </div>
              <Switch
                id="cat-visible"
                checked={form.watch('isVisible')}
                onCheckedChange={(checked) => form.setValue('isVisible', checked)}
              />
            </div>
            </div>

            <DialogFooter className="shrink-0 border-t border-border bg-card pt-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setEditingCategory(null);
                  setDialogOpen(false);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSaving}>
                {isSaving
                  ? 'Saving…'
                  : editingCategory
                    ? 'Save Changes'
                    : 'Create Category'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
