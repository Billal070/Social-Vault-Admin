'use client';

import * as React from 'react';
import { Scale } from 'lucide-react';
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
import { TableCell, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import {
  BackendNoticeLine,
  DataTablePanel,
  PageHeader,
  SearchInput,
  SegmentedFilter,
} from '@/components/admin/shared';
import { useDisputesQuery, useResolveDisputeMutation } from '@/lib/queries/admin-queries';
import { formatUsdCents } from '@/lib/format/currency';
import { useWorkspaceStore } from '@/lib/store/workspace-store';
import type { Dispute, DisputeStatus } from '@/lib/types/admin';

const STATUS_OPTIONS: { label: string; value: DisputeStatus | 'all' }[] = [
  { label: 'All', value: 'all' },
  { label: 'Open', value: 'open' },
  { label: 'Under Review', value: 'under_review' },
  { label: 'Replaced', value: 'resolved_replaced' },
  { label: 'Refunded', value: 'resolved_refunded' },
  { label: 'Closed', value: 'closed' },
];

const COLUMNS = [
  { key: 'order', label: 'Order Reference' },
  { key: 'buyer', label: 'Buyer Account' },
  { key: 'reason', label: 'Claim Reason' },
  { key: 'amount', label: 'Order Value (USD)', align: 'right' as const },
  { key: 'status', label: 'Resolution State' },
  { key: 'openedAt', label: 'Opened' },
  { key: 'actions', label: 'Resolve', align: 'right' as const },
];

export function DisputesView() {
  const [search, setSearch] = React.useState('');
  const [status, setStatus] = React.useState<DisputeStatus | 'all'>('all');
  const [activeDispute, setActiveDispute] = React.useState<Dispute | null>(null);
  const [resolutionAction, setResolutionAction] = React.useState<
    'under_review' | 'replace' | 'refund' | 'close'
  >('replace');
  const [resolutionNote, setResolutionNote] = React.useState('');
  const [refundUsd, setRefundUsd] = React.useState('');

  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const { data, isPending } = useDisputesQuery({ search, status });
  const resolveMutation = useResolveDisputeMutation();

  const isConnected = data?.meta.backendStatus === 'connected';

  const handleOpenResolve = (dispute: Dispute) => {
    setActiveDispute(dispute);
    setResolutionAction('replace');
    setResolutionNote('');
    setRefundUsd((dispute.amountUsdCents / 100).toFixed(2));
  };

  const handleConfirmResolve = async () => {
    if (!activeDispute || resolutionNote.trim().length < 4) {
      toast.error('Provide a resolution note (minimum 4 characters).');
      return;
    }

    const res = await resolveMutation.mutateAsync({
      disputeId: activeDispute.id,
      action: resolutionAction,
      resolutionNote: resolutionNote.trim(),
      refundUsd: resolutionAction === 'refund' ? refundUsd : undefined,
    });

    if (res.ok) {
      toast.success(
        resolutionAction === 'under_review'
          ? 'Dispute marked under review'
          : 'Dispute resolution recorded'
      );
      setActiveDispute(null);
    } else if (res.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Live data is unavailable', { description: res.message });
    } else {
      toast.error('Dispute resolution failed', { description: res.message });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Disputes & Replacements"
        description="Review warranty claims for invalid credentials or access issues, allocate replacement inventory units, or issue USD wallet credits."
      />

      <BackendNoticeLine
        connected={isConnected}
        text="Dispute resolution actions (FIFO Replacement, USD Wallet Refund, Close Claim) execute atomically and are audit-logged server-side."
      />

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search order reference, buyer, or reason..."
          ariaLabel="Search disputes"
        />
        <SegmentedFilter
          ariaLabel="Filter disputes by status"
          options={STATUS_OPTIONS}
          value={status}
          onChange={setStatus}
        />
      </div>

      <DataTablePanel
        columns={COLUMNS}
        isLoading={isPending || previewSkeletons}
        isEmpty={!data || data.items.length === 0}
        emptyIcon={Scale}
        emptyTitle="No warranty disputes open"
        emptyDescription="When buyers submit a replacement or refund claim within a product warranty window, the case and linked order reference will queue here for Owner review."
      >
        {data?.items.map((dispute) => (
          <TableRow key={dispute.id}>
            <TableCell className="font-mono text-xs font-medium text-foreground">
              {dispute.orderReference}
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">{dispute.buyerEmail}</TableCell>
            <TableCell className="text-xs text-foreground max-w-xs truncate">
              {dispute.reason}
            </TableCell>
            <TableCell className="text-right font-mono text-xs tabular-nums">
              {formatUsdCents(dispute.amountUsdCents)}
            </TableCell>
            <TableCell className="text-xs font-medium capitalize text-foreground">
              {dispute.status.replace('_', ' ')}
            </TableCell>
            <TableCell className="font-mono text-xs text-muted-foreground">
              {new Date(dispute.openedAt).toLocaleDateString()}
            </TableCell>
            <TableCell className="text-right">
              {(dispute.status === 'open' || dispute.status === 'under_review') && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => handleOpenResolve(dispute)}
                >
                  Review
                </Button>
              )}
            </TableCell>
          </TableRow>
        ))}
      </DataTablePanel>

      <Dialog open={Boolean(activeDispute)} onOpenChange={(open) => !open && setActiveDispute(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Resolve Dispute · {activeDispute?.orderReference}</DialogTitle>
            <DialogDescription>
              Mark a claim under review, allocate a FIFO replacement credential (generating a new
              delivery file version), issue a USD wallet credit, or close the claim.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(['under_review', 'replace', 'refund', 'close'] as const).map((mode) => (
                <Button
                  key={mode}
                  type="button"
                  variant={resolutionAction === mode ? 'default' : 'outline'}
                  size="sm"
                  onClick={() => setResolutionAction(mode)}
                >
                  {mode === 'under_review'
                    ? 'Under Review'
                    : mode === 'replace'
                      ? 'FIFO Replace'
                      : mode === 'refund'
                        ? 'USD Refund'
                        : 'Close Claim'}
                </Button>
              ))}
            </div>

            {resolutionAction === 'refund' && (
              <div className="space-y-1.5">
                <Label htmlFor="dispute-refund-usd">Refund Amount (USD)</Label>
                <Input
                  id="dispute-refund-usd"
                  inputMode="decimal"
                  value={refundUsd}
                  onChange={(e) => setRefundUsd(e.target.value)}
                  className="font-mono tabular-nums"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <Label htmlFor="dispute-resolution-note">Audit Resolution Note</Label>
              <Textarea
                id="dispute-resolution-note"
                rows={3}
                value={resolutionNote}
                onChange={(e) => setResolutionNote(e.target.value)}
                placeholder="Document verification findings and resolution rationale."
              />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setActiveDispute(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={resolveMutation.isPending}
                onClick={handleConfirmResolve}
              >
                {resolveMutation.isPending ? 'Processing…' : 'Confirm Resolution'}
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
