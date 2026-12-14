'use client';

import * as React from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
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
import { Textarea } from '@/components/ui/textarea';
import { formatUsdCents } from '@/lib/format/currency';
import {
  useOrderRefundOptionsQuery,
  useRefundOrderItemMutation,
} from '@/lib/queries/admin-queries';

/**
 * Owner-only refund confirmation. The browser sends only the selected order
 * item and a reason; the server computes and enforces the amount.
 */
export function OrderRefundDialog({
  orderId,
  open,
  onOpenChange,
}: {
  orderId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { data, isPending, isError, refetch } = useOrderRefundOptionsQuery(
    open ? orderId : null
  );
  const refundMutation = useRefundOrderItemMutation();
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [reason, setReason] = React.useState('');

  const eligible = (data?.items ?? []).filter((item) => item.eligible);
  const selected =
    (data?.items ?? []).find((item) => item.orderItemId === selectedId) ??
    eligible[0] ??
    (data?.items ?? [])[0] ??
    null;

  const handleConfirm = async () => {
    if (!orderId || !selected) return;
    if (!selected.eligible) {
      toast.error('This item is not eligible for a refund.');
      return;
    }
    if (reason.trim().length < 8) {
      toast.error('Enter a refund reason (min 8 characters).');
      return;
    }

    const result = await refundMutation.mutateAsync({
      orderId,
      input: { orderItemId: selected.orderItemId, reason: reason.trim() },
    });

    if (result.ok) {
      toast.success(
        result.data.alreadyRefunded
          ? 'This item was already refunded.'
          : `Refunded ${formatUsdCents(result.data.amountUsdCents)} to the Buyer wallet.`
      );
      setReason('');
      setSelectedId(null);
      onOpenChange(false);
    } else {
      toast.error('Refund was not completed', { description: result.message });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Cancel &amp; Refund</DialogTitle>
          <DialogDescription>
            Refunds are credited to the Buyer&apos;s Social Vault USD wallet. Only undelivered
            items can be refunded. The amount is calculated by the server.
          </DialogDescription>
        </DialogHeader>

        {isPending ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            Loading refund options…
          </p>
        ) : isError || !data ? (
          <div className="py-6 text-center text-sm text-muted-foreground">
            <p>Could not load refund options.</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => void refetch()}
            >
              Try again
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-muted/30 p-3 text-xs sm:grid-cols-2">
              <div>
                <span className="text-muted-foreground">Buyer:</span>{' '}
                <span className="font-medium text-foreground">{data.buyerEmail}</span>
              </div>
              <div>
                <span className="text-muted-foreground">Parent Order:</span>{' '}
                <span className="font-mono text-foreground">{data.publicOrderReference}</span>
              </div>
              <div>
                <span className="text-muted-foreground">Paid:</span>{' '}
                <span className="tabular-nums">{formatUsdCents(data.totalUsdCents)}</span>
              </div>
              <div>
                <span className="text-muted-foreground">Already refunded:</span>{' '}
                <span className="tabular-nums">
                  {formatUsdCents(data.alreadyRefundedUsdCents)}
                </span>
              </div>
            </div>

            <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
              {data.items.length === 0 ? (
                <p className="text-sm text-muted-foreground">This order has no refundable items.</p>
              ) : (
                data.items.map((item) => (
                  <label
                    key={item.orderItemId}
                    className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-xs transition-colors ${
                      selected?.orderItemId === item.orderItemId
                        ? 'border-primary bg-primary/5'
                        : 'border-border hover:bg-muted/40'
                    } ${item.eligible ? '' : 'opacity-70'}`}
                  >
                    <input
                      type="radio"
                      name="refund-item"
                      className="mt-0.5"
                      checked={selected?.orderItemId === item.orderItemId}
                      onChange={() => setSelectedId(item.orderItemId)}
                      disabled={!item.eligible}
                    />
                    <span className="min-w-0 flex-1 space-y-1">
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-foreground">
                          {item.productTitle} × {item.quantity}
                        </span>
                        <span className="font-mono font-semibold text-foreground tabular-nums">
                          {formatUsdCents(item.refundableUsdCents)}
                        </span>
                      </span>
                      <span className="block text-muted-foreground">
                        Paid {formatUsdCents(item.paidUsdCents)}
                        {item.alreadyRefundedUsdCents > 0
                          ? ` · already refunded ${formatUsdCents(item.alreadyRefundedUsdCents)}`
                          : ''}
                        {item.childReference ? ` · Platform ${item.childReference}` : ''}
                      </span>
                      {item.ineligibleReason && (
                        <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
                          <AlertTriangle className="h-3 w-3" />
                          {item.ineligibleReason}
                        </span>
                      )}
                    </span>
                  </label>
                ))
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="refund-reason" className="text-sm font-medium text-foreground">
                Refund reason (required)
              </label>
              <Textarea
                id="refund-reason"
                rows={3}
                maxLength={300}
                placeholder="e.g., Source inventory permanently unavailable after repeated retries."
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => void handleConfirm()}
            disabled={!selected?.eligible || refundMutation.isPending}
          >
            {refundMutation.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : null}
            Confirm Refund
            {selected?.eligible ? ` (${formatUsdCents(selected.refundableUsdCents)})` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
