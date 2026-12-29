'use client';

import * as React from 'react';
import { AlertTriangle, Archive, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatUsdCents } from '@/lib/format/currency';
import {
  useArchiveProductMutation,
  useDeleteProductMutation,
  useProductDeleteEligibilityQuery,
} from '@/lib/queries/admin-queries';
import type { Product } from '@/lib/types/admin';

/**
 * Owner-only delete confirmation. The server computes whether permanent
 * deletion is possible; the Owner confirms by typing the exact product name.
 * Blocked products are offered the Archive alternative. The database RPC
 * re-checks every dependency at delete time, so a race cannot slip through.
 */
export function ProductDeleteDialog({
  product,
  open,
  onOpenChange,
}: {
  product: Product | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const eligibilityQuery = useProductDeleteEligibilityQuery(
    open && product ? product.id : null
  );
  const deleteMutation = useDeleteProductMutation();
  const archiveMutation = useArchiveProductMutation();
  const [confirmTitle, setConfirmTitle] = React.useState('');
  const [confirmingArchive, setConfirmingArchive] = React.useState(false);

  const eligibility = eligibilityQuery.data;
  const canDelete = eligibility?.canPermanentlyDelete === true;
  const blockers = Array.isArray(eligibility?.blockers) ? eligibility.blockers : [];
  const isAlreadyArchived = product?.status === 'archived';
  const confirmMatches =
    canDelete && confirmTitle.trim().length > 0 && confirmTitle.trim() === product?.title;

  // The parent keys this dialog by product id, so changing products or closing
  // remounts it with fresh local state. Every close path also goes through
  // here so the typed confirmation and the
  // archive confirmation step can never leak into the next product/dialog.
  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setConfirmTitle('');
      setConfirmingArchive(false);
    }
    onOpenChange(next);
  };

  const handleDelete = async () => {
    if (!product || !confirmMatches || deleteMutation.isPending) return;
    try {
      const result = await deleteMutation.mutateAsync({
        productId: product.id,
        confirmTitle: confirmTitle.trim(),
      });

      if (result.ok) {
        toast.success(`"${product.title}" was permanently deleted.`);
        handleOpenChange(false);
        return;
      }

      if (result.code === 'VALIDATION_ERROR' && result.message.includes('blocked')) {
        // A new dependency appeared between the eligibility check and the
        // delete (for example a checkout completed). Never convert this into
        // another action — surface it and refresh the report.
        toast.error('Deletion is no longer possible', { description: result.message });
        void eligibilityQuery.refetch();
        return;
      }

      toast.error('Deletion failed', { description: result.message });
    } catch (error) {
      toast.error('Deletion failed', {
        description: error instanceof Error ? error.message : 'Unable to reach the Admin API.',
      });
    }
  };

  const handleArchive = async () => {
    if (!product || isAlreadyArchived || archiveMutation.isPending) return;
    try {
      const result = await archiveMutation.mutateAsync({ productId: product.id });

      if (result.ok) {
        toast.success(
          result.data?.alreadyArchived
            ? 'Product was already archived'
            : 'Product archived',
          {
            description:
              'It is now hidden from the buyer catalog. Orders, refunds and stock history stay intact.',
          }
        );
        handleOpenChange(false);
        return;
      }

      setConfirmingArchive(false);
      toast.error('Archive failed', { description: result.message });
    } catch (error) {
      setConfirmingArchive(false);
      toast.error('Archive failed', {
        description: error instanceof Error ? error.message : 'Unable to reach the Admin API.',
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Delete Product</DialogTitle>
          <DialogDescription>
            The server checks every historical and operational dependency before a permanent
            deletion. Nothing is removed silently.
          </DialogDescription>
        </DialogHeader>

        {!product || eligibilityQuery.isPending ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            Checking dependencies…
          </p>
        ) : eligibilityQuery.isError || !eligibility ? (
          <div className="py-6 text-center text-sm text-muted-foreground">
            <p>Could not load the dependency report.</p>
            {eligibilityQuery.error instanceof Error && eligibilityQuery.error.message ? (
              <p className="mt-1 text-xs">{eligibilityQuery.error.message}</p>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => void eligibilityQuery.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-muted/30 p-3 text-xs sm:grid-cols-2">
              <div>
                <span className="text-muted-foreground">Product:</span>{' '}
                <span className="font-medium text-foreground">{product.title}</span>
              </div>
              <div>
                <span className="text-muted-foreground">Status:</span>{' '}
                <span className="capitalize text-foreground">
                  {(product.status ?? '').replace(/_/g, ' ') || 'unknown'}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground">Category:</span>{' '}
                <span className="text-foreground">{product.categoryName ?? 'Uncategorized'}</span>
              </div>
              <div>
                <span className="text-muted-foreground">Price:</span>{' '}
                <span className="font-mono tabular-nums text-foreground">
                  {formatUsdCents(product.priceUsdCents)}
                </span>
              </div>
              <div className="sm:col-span-2">
                <span className="text-muted-foreground">References:</span>{' '}
                <span className="text-foreground">
                  {eligibility.orderItemCount ?? 0} order item(s),{' '}
                  {eligibility.activeJobCount ?? 0} active fulfillment job(s),{' '}
                  {eligibility.vaultItemCount ?? 0} legacy vault row(s),{' '}
                  {eligibility.syncSourceCount ?? 0} sheet sync source(s),{' '}
                  {eligibility.stockAdjustmentCount ?? 0} stock adjustment(s)
                </span>
              </div>
            </div>

            {canDelete ? (
              <div className="space-y-3">
                <p className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    No historical or operational dependencies exist, so permanent deletion is
                    available. This removes the listing, its images, specifications, internal
                    configuration and its Owner-only stock records. Order, wallet and category
                    data are untouched.
                  </span>
                </p>
                <div className="space-y-1.5">
                  <label
                    htmlFor="delete-confirm-title"
                    className="text-sm font-medium text-foreground"
                  >
                    Type <span className="font-mono">{product.title}</span> to confirm
                  </label>
                  <Input
                    id="delete-confirm-title"
                    value={confirmTitle}
                    onChange={(event) => setConfirmTitle(event.target.value)}
                    autoComplete="off"
                    placeholder={product.title}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {blockers.length === 0 && !isAlreadyArchived ? (
                  <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground">
                    Permanent deletion is not available for this product.
                  </p>
                ) : null}
                <div className="space-y-2">
                  {blockers.map((blocker) => (
                    <p
                      key={blocker.code}
                      className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground"
                    >
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                      <span>{blocker.message}</span>
                    </p>
                  ))}
                </div>
                {isAlreadyArchived ? (
                  <p className="rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                    This product is already archived. It is already hidden from the buyer catalog
                    and cannot be purchased.
                  </p>
                ) : confirmingArchive ? (
                  <div className="space-y-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-foreground">
                    <p className="font-medium">Confirm archive</p>
                    <p>
                      Archive &ldquo;{product.title}&rdquo;? It will disappear from the buyer
                      catalog and can no longer be purchased. Orders, refunds, stock history and
                      the delivery mapping stay exactly as they are.
                    </p>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Archive is the safe alternative: the product disappears from the buyer
                    catalog and can no longer be purchased, while orders, refunds, stock history
                    and the delivery mapping stay exactly as they are.
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
            {canDelete || isAlreadyArchived ? 'Cancel' : confirmingArchive ? 'Back' : 'Cancel'}
          </Button>
          {canDelete ? (
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleDelete()}
              disabled={!confirmMatches || deleteMutation.isPending}
            >
              {deleteMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Delete Permanently
            </Button>
          ) : !eligibility || isAlreadyArchived ? null : confirmingArchive ? (
            <Button
              type="button"
              onClick={() => void handleArchive()}
              disabled={archiveMutation.isPending}
            >
              {archiveMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Archive className="h-4 w-4" />
              )}
              Confirm Archive
            </Button>
          ) : (
            <Button type="button" onClick={() => setConfirmingArchive(true)}>
              <Archive className="h-4 w-4" />
              Archive Product
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
