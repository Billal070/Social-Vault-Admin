'use client';

import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Megaphone, Plus, Tag } from 'lucide-react';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  BackendNoticeLine,
  DataTablePanel,
  FieldError,
  PageHeader,
} from '@/components/admin/shared';
import { formatUsdCents } from '@/lib/format/currency';
import {
  useAnnouncementsQuery,
  useCouponsQuery,
  useCreateAnnouncementMutation,
  useCreateCouponMutation,
  useUpdateAnnouncementPublishedMutation,
  useUpdateCouponStatusMutation,
} from '@/lib/queries/admin-queries';
import {
  announcementFormSchema,
  couponFormSchema,
  type AnnouncementFormValues,
  type CouponFormValues,
} from '@/lib/schemas/admin';
import { useWorkspaceStore } from '@/lib/store/workspace-store';
import type { CouponStatus } from '@/lib/types/admin';
import { cn } from '@/lib/utils';

const COUPON_COLUMNS = [
  { key: 'code', label: 'Coupon Code' },
  { key: 'discount', label: 'Discount' },
  { key: 'minSpend', label: 'Min Spend (USD)', align: 'right' as const },
  { key: 'usage', label: 'Redemptions', align: 'right' as const },
  { key: 'expires', label: 'Expires' },
  { key: 'status', label: 'Status' },
  { key: 'actions', label: 'Actions', align: 'right' as const },
];

const ANNOUNCEMENT_COLUMNS = [
  { key: 'title', label: 'Announcement Headline' },
  { key: 'tone', label: 'Display Tone' },
  { key: 'published', label: 'Storefront Visibility' },
  { key: 'updatedAt', label: 'Updated' },
];

export function PromotionsView() {
  const [couponOpen, setCouponOpen] = React.useState(false);
  const [announcementOpen, setAnnouncementOpen] = React.useState(false);

  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const couponsQuery = useCouponsQuery();
  const announcementsQuery = useAnnouncementsQuery();
  const createCouponMutation = useCreateCouponMutation();
  const updateCouponStatusMutation = useUpdateCouponStatusMutation();
  const createAnnouncementMutation = useCreateAnnouncementMutation();
  const updateAnnouncementMutation = useUpdateAnnouncementPublishedMutation();

  const couponForm = useForm<CouponFormValues>({
    resolver: zodResolver(couponFormSchema),
    defaultValues: {
      code: '',
      discountType: 'percentage',
      discountValue: 10,
      minSpendUsd: '25.00',
      maxRedemptions: '',
      expiresAt: '',
    },
  });

  const announcementForm = useForm<AnnouncementFormValues>({
    resolver: zodResolver(announcementFormSchema),
    defaultValues: {
      title: '',
      message: '',
      tone: 'info',
      isPublished: false,
    },
  });

  const watchedAnnouncement = announcementForm.watch();

  const onCouponSubmit = async (values: CouponFormValues) => {
    const result = await createCouponMutation.mutateAsync(values);
    if (result.ok) {
      toast.success('Coupon created');
      couponForm.reset();
      setCouponOpen(false);
    } else if (result.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Supabase backend not connected', { description: result.message });
    } else {
      toast.error('Failed to create coupon', { description: result.message });
    }
  };

  const handleCouponStatusToggle = async (id: string, currentStatus: CouponStatus) => {
    const nextStatus: CouponStatus = currentStatus === 'active' ? 'disabled' : 'active';
    const result = await updateCouponStatusMutation.mutateAsync({ couponId: id, status: nextStatus });
    if (result.ok) {
      toast.success(nextStatus === 'active' ? 'Coupon activated' : 'Coupon disabled');
    } else if (result.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Supabase backend not connected', { description: result.message });
    } else {
      toast.error('Failed to update coupon status', { description: result.message });
    }
  };

  const onAnnouncementSubmit = async (values: AnnouncementFormValues) => {
    const result = await createAnnouncementMutation.mutateAsync(values);
    if (result.ok) {
      toast.success('Announcement saved');
      announcementForm.reset();
      setAnnouncementOpen(false);
    } else if (result.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Supabase backend not connected', { description: result.message });
    } else {
      toast.error('Failed to save announcement', { description: result.message });
    }
  };

  const handleAnnouncementPublishToggle = async (id: string, isPublished: boolean) => {
    const result = await updateAnnouncementMutation.mutateAsync({ announcementId: id, isPublished });
    if (result.ok) {
      toast.success(
        isPublished ? 'Announcement published to storefront' : 'Announcement unpublished'
      );
    } else if (result.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Supabase backend not connected', { description: result.message });
    } else {
      toast.error('Failed to update announcement', { description: result.message });
    }
  };

  const isConnected = couponsQuery.data?.meta.backendStatus === 'connected';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Promotions & Storefront Notices"
        description="Manage USD checkout coupons and buyer-facing announcements without exposing internal inventory or fulfillment workflows."
        actions={
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9"
              onClick={() => setAnnouncementOpen(true)}
            >
              <Megaphone className="h-4 w-4" />
              <span>New Notice</span>
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-9"
              onClick={() => setCouponOpen(true)}
            >
              <Plus className="h-4 w-4" />
              <span>New Coupon</span>
            </Button>
          </div>
        }
      />

      <BackendNoticeLine
        connected={isConnected}
        text="Buyer-facing storefront notices must stay strictly external—never reference internal Google Sheets syncs, vault batches, or storage buckets."
      />

      <Tabs defaultValue="coupons">
        <TabsList>
          <TabsTrigger value="coupons">Coupon Codes (USD)</TabsTrigger>
          <TabsTrigger value="announcements">Storefront Announcements</TabsTrigger>
        </TabsList>

        <TabsContent value="coupons" className="space-y-4">
          <DataTablePanel
            columns={COUPON_COLUMNS}
            isLoading={couponsQuery.isPending || previewSkeletons}
            isEmpty={!couponsQuery.data || couponsQuery.data.items.length === 0}
            emptyIcon={Tag}
            emptyTitle="No coupon codes configured yet"
            emptyDescription="Percentage or fixed USD discount codes with minimum spend and redemption limits will appear here once Supabase PostgreSQL is connected."
            emptyAction={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setCouponOpen(true)}
              >
                <Plus className="h-4 w-4" />
                <span>Create First Coupon</span>
              </Button>
            }
          >
            {couponsQuery.data?.items.map((coupon) => (
              <TableRow key={coupon.id}>
                <TableCell className="font-mono text-xs font-semibold text-foreground">
                  {coupon.code}
                </TableCell>
                <TableCell className="font-mono text-xs text-foreground">
                  {coupon.discountType === 'percentage'
                    ? `${coupon.discountValue}%`
                    : formatUsdCents(coupon.discountValue)}
                </TableCell>
                <TableCell className="text-right font-mono text-xs tabular-nums">
                  {formatUsdCents(coupon.minSpendUsdCents)}
                </TableCell>
                <TableCell className="text-right font-mono text-xs tabular-nums">
                  {coupon.redemptionCount}
                  {coupon.maxRedemptions ? ` / ${coupon.maxRedemptions}` : ''}
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {coupon.expiresAt ? new Date(coupon.expiresAt).toLocaleDateString() : 'Never'}
                </TableCell>
                <TableCell className="text-xs font-medium capitalize text-foreground">
                  {coupon.status}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2.5 text-xs"
                    disabled={updateCouponStatusMutation.isPending}
                    onClick={() => handleCouponStatusToggle(coupon.id, coupon.status)}
                  >
                    {coupon.status === 'active' ? 'Disable' : 'Activate'}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </DataTablePanel>
        </TabsContent>

        <TabsContent value="announcements" className="space-y-4">
          <DataTablePanel
            columns={ANNOUNCEMENT_COLUMNS}
            isLoading={announcementsQuery.isPending || previewSkeletons}
            isEmpty={!announcementsQuery.data || announcementsQuery.data.items.length === 0}
            emptyIcon={Megaphone}
            emptyTitle="No storefront announcements published"
            emptyDescription="Publish buyer-facing maintenance windows, crypto deposit reminders, or catalog updates directly to the Social Vault Buyer Website once connected."
            emptyAction={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAnnouncementOpen(true)}
              >
                <Megaphone className="h-4 w-4" />
                <span>Publish First Notice</span>
              </Button>
            }
          >
            {announcementsQuery.data?.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell>
                  <div className="text-sm font-medium text-foreground">{item.title}</div>
                  <div className="text-xs text-muted-foreground max-w-md truncate">
                    {item.message}
                  </div>
                </TableCell>
                <TableCell className="text-xs capitalize text-muted-foreground">
                  {item.tone}
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={item.isPublished}
                      disabled={updateAnnouncementMutation.isPending}
                      aria-label={`Toggle publish state for ${item.title}`}
                      onCheckedChange={(checked) =>
                        handleAnnouncementPublishToggle(item.id, checked)
                      }
                    />
                    <span className="text-xs font-medium text-foreground">
                      {item.isPublished ? 'Published' : 'Draft'}
                    </span>
                  </div>
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {new Date(item.updatedAt).toLocaleDateString()}
                </TableCell>
              </TableRow>
            ))}
          </DataTablePanel>
        </TabsContent>
      </Tabs>

      {/* Coupon Modal */}
      <Dialog open={couponOpen} onOpenChange={setCouponOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Create Coupon Code</DialogTitle>
            <DialogDescription>
              Configure a percentage or fixed USD checkout discount code.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={couponForm.handleSubmit(onCouponSubmit)}
            className="space-y-4"
            noValidate
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="coupon-code">Code (Uppercase)</Label>
                <Input
                  id="coupon-code"
                  placeholder="LAUNCH10"
                  className="font-mono uppercase"
                  value={couponForm.watch('code')}
                  onChange={(e) =>
                    couponForm.setValue('code', e.target.value.toUpperCase(), {
                      shouldValidate: true,
                    })
                  }
                />
                <FieldError message={couponForm.formState.errors.code?.message} />
              </div>

              <div className="space-y-1.5">
                <Label>Discount Type</Label>
                <Select
                  value={couponForm.watch('discountType')}
                  onValueChange={(value) =>
                    couponForm.setValue(
                      'discountType',
                      value as CouponFormValues['discountType']
                    )
                  }
                >
                  <SelectTrigger aria-label="Discount Type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="percentage">Percentage (%)</SelectItem>
                    <SelectItem value="fixed_usd">Fixed Amount (USD)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="coupon-value">
                  Discount Value ({couponForm.watch('discountType') === 'percentage' ? '%' : 'USD'})
                </Label>
                <Input
                  id="coupon-value"
                  type="number"
                  step="0.01"
                  className="font-mono tabular-nums"
                  {...couponForm.register('discountValue', { valueAsNumber: true })}
                />
                <FieldError message={couponForm.formState.errors.discountValue?.message} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="coupon-min">Minimum Spend (USD)</Label>
                <Input
                  id="coupon-min"
                  inputMode="decimal"
                  className="font-mono tabular-nums"
                  {...couponForm.register('minSpendUsd')}
                />
                <FieldError message={couponForm.formState.errors.minSpendUsd?.message} />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="coupon-cap">Max Redemptions (Optional)</Label>
                <Input
                  id="coupon-cap"
                  type="number"
                  min={1}
                  placeholder="Unlimited"
                  className="font-mono tabular-nums"
                  {...couponForm.register('maxRedemptions')}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="coupon-expiry">Expiry Date (Optional)</Label>
                <Input id="coupon-expiry" type="date" {...couponForm.register('expiresAt')} />
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCouponOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={createCouponMutation.isPending}>
                {createCouponMutation.isPending ? 'Creating…' : 'Create Coupon'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Announcement Modal with Live Buyer-Facing Preview */}
      <Dialog open={announcementOpen} onOpenChange={setAnnouncementOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Compose Storefront Announcement</DialogTitle>
            <DialogDescription>
              Draft a buyer-safe storefront banner with live preview. Never include internal
              operational or inventory workflow references.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={announcementForm.handleSubmit(onAnnouncementSubmit)}
            className="space-y-4"
            noValidate
          >
            <div className="space-y-1.5">
              <Label htmlFor="ann-title">Headline</Label>
              <Input
                id="ann-title"
                placeholder="e.g., Scheduled Maintenance Window"
                {...announcementForm.register('title')}
              />
              <FieldError message={announcementForm.formState.errors.title?.message} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ann-message">Buyer-Facing Message</Label>
              <Textarea
                id="ann-message"
                rows={3}
                placeholder="Write a concise update for Social Vault buyers."
                {...announcementForm.register('message')}
              />
              <FieldError message={announcementForm.formState.errors.message?.message} />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Banner Tone</Label>
                <Select
                  value={watchedAnnouncement.tone}
                  onValueChange={(value) =>
                    announcementForm.setValue(
                      'tone',
                      value as AnnouncementFormValues['tone']
                    )
                  }
                >
                  <SelectTrigger aria-label="Banner Tone">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="info">General Info</SelectItem>
                    <SelectItem value="notice">Important Notice</SelectItem>
                    <SelectItem value="maintenance">Maintenance Alert</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-between rounded-lg border border-border px-3 py-2 self-end h-9">
                <Label htmlFor="ann-pub" className="text-xs">
                  Publish Immediately
                </Label>
                <Switch
                  id="ann-pub"
                  checked={watchedAnnouncement.isPublished}
                  onCheckedChange={(checked) =>
                    announcementForm.setValue('isPublished', checked)
                  }
                />
              </div>
            </div>

            {/* Live Storefront Preview */}
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                Live Buyer Banner Preview
              </p>
              <div
                className={cn(
                  'rounded-lg border px-4 py-3 text-xs',
                  watchedAnnouncement.tone === 'maintenance'
                    ? 'border-destructive/30 bg-destructive/5 text-foreground'
                    : watchedAnnouncement.tone === 'notice'
                      ? 'border-amber-500/30 bg-amber-500/5 text-foreground'
                      : 'border-primary/25 bg-accent/60 text-foreground'
                )}
              >
                <p className="font-semibold">
                  {watchedAnnouncement.title || 'Announcement headline preview'}
                </p>
                <p className="mt-1 text-muted-foreground">
                  {watchedAnnouncement.message ||
                    'Your buyer-facing message will preview here as you type.'}
                </p>
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAnnouncementOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={createAnnouncementMutation.isPending}>
                {createAnnouncementMutation.isPending ? 'Saving…' : 'Save Announcement'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
