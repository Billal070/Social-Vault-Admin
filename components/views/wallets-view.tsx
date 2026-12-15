'use client';

import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { AlertTriangle, Check, Coins, Copy, ExternalLink, Eye, Plus, ShieldCheck, Wallet } from 'lucide-react';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import {
  DataTablePanel,
  FieldError,
  MetricGrid,
  PageHeader,
  SearchInput,
  SegmentedFilter,
} from '@/components/admin/shared';
import {
  useCryptoDepositDetailQuery,
  useCryptoDepositsQuery,
  useReviewCryptoDepositMutation,
  useWalletAdjustmentMutation,
  useWalletTransactionsQuery,
} from '@/lib/queries/admin-queries';
import { formatUsdCents, truncateHash } from '@/lib/format/currency';
import { walletAdjustmentSchema, type WalletAdjustmentFormValues } from '@/lib/schemas/admin';
import { useWorkspaceStore } from '@/lib/store/workspace-store';
import type {
  CryptoDepositRequest,
  CryptoDepositStatus,
  WalletTransactionType,
} from '@/lib/types/admin';

const DEPOSIT_STATUS_OPTIONS: { label: string; value: CryptoDepositStatus | 'all' }[] = [
  { label: 'All', value: 'all' },
  { label: 'Pending Review', value: 'pending_review' },
  { label: 'Approved', value: 'approved' },
  { label: 'Rejected', value: 'rejected' },
  { label: 'Flagged', value: 'flagged' },
  { label: 'Cancelled', value: 'cancelled' },
];

const LEDGER_TYPE_OPTIONS: { label: string; value: WalletTransactionType | 'all' }[] = [
  { label: 'All', value: 'all' },
  { label: 'Crypto Deposit', value: 'crypto_deposit' },
  { label: 'Order Purchase', value: 'order_purchase' },
  { label: 'Dispute Refund', value: 'dispute_refund' },
  { label: 'Owner Adjustment', value: 'owner_adjustment' },
];

const DEPOSIT_COLUMNS = [
  { key: 'buyer', label: 'Buyer Account' },
  { key: 'asset', label: 'Crypto Asset / Network' },
  { key: 'txHash', label: 'Transaction Hash' },
  { key: 'destination', label: 'Destination Address' },
  { key: 'usdAmount', label: 'USD Credit Value', align: 'right' as const },
  { key: 'status', label: 'Verification' },
  { key: 'submittedAt', label: 'Submitted' },
  { key: 'actions', label: 'Actions', align: 'right' as const },
];

const LEDGER_COLUMNS = [
  { key: 'buyer', label: 'Buyer Account' },
  { key: 'type', label: 'Transaction Type' },
  { key: 'reference', label: 'Transaction ID / Ref' },
  { key: 'delta', label: 'Amount (USD)', align: 'right' as const },
  { key: 'balance', label: 'Balance After (USD)', align: 'right' as const },
  { key: 'createdAt', label: 'Timestamp' },
];

const DEPOSIT_STATUS_BADGE: Record<
  CryptoDepositStatus,
  { label: string; className: string }
> = {
  pending_review: {
    label: 'Pending',
    className: 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  },
  flagged: {
    label: 'Processing',
    className: 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  },
  approved: {
    label: 'Approved',
    className:
      'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  },
  rejected: {
    label: 'Rejected',
    className: 'border-destructive/40 bg-destructive/10 text-destructive',
  },
  cancelled: {
    label: 'Cancelled',
    className: 'border-border bg-muted text-muted-foreground',
  },
};

/** One read-only detail line; empty values disappear instead of showing placeholders. */
function DetailRow({
  label,
  value,
  mono,
  tone,
  copyKey,
  copiedKey,
  onCopy,
}: {
  label: string;
  value: string | number | null | undefined;
  mono?: boolean;
  tone?: string;
  copyKey?: string;
  copiedKey?: string | null;
  onCopy?: (key: string, value: string) => void;
}) {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value);
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
      <span className="text-muted-foreground">{label}</span>
      <span
        className={`flex min-w-0 items-center gap-1 text-right ${mono ? 'font-mono' : ''} ${tone ?? ''}`}
      >
        <span className="break-all">{text}</span>
        {copyKey && onCopy && (
          <button
            type="button"
            onClick={() => onCopy(copyKey, text)}
            aria-label={`Copy ${label}`}
            className="shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:text-foreground"
          >
            {copiedKey === copyKey ? (
              <Check className="h-3 w-3 text-emerald-600" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
          </button>
        )}
      </span>
    </div>
  );
}

function formatDateTime(value?: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
}

export function WalletsView() {
  const [depositSearch, setDepositSearch] = React.useState('');
  const [depositStatus, setDepositStatus] = React.useState<CryptoDepositStatus | 'all'>(
    'pending_review'
  );
  const [txSearch, setTxSearch] = React.useState('');
  const [txType, setTxType] = React.useState<WalletTransactionType | 'all'>('all');
  const [adjustmentOpen, setAdjustmentOpen] = React.useState(false);

  // Manual Crypto Tx Verification Modal state
  const [reviewDeposit, setReviewDeposit] = React.useState<CryptoDepositRequest | null>(null);
  const [reviewAction, setReviewAction] = React.useState<'approve' | 'reject' | 'flag'>('approve');
  const [approvedUsd, setApprovedUsd] = React.useState('');
  const [ownerNote, setOwnerNote] = React.useState('');

  // Read-only View modal state
  const [viewDepositId, setViewDepositId] = React.useState<string | null>(null);
  const [viewProofUrl, setViewProofUrl] = React.useState<string | null>(null);
  const [copiedKey, setCopiedKey] = React.useState<string | null>(null);
  const copyTimerRef = React.useRef<number | null>(null);

  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const depositsQuery = useCryptoDepositsQuery({
    search: depositSearch,
    status: depositStatus,
  });
  const ledgerQuery = useWalletTransactionsQuery({
    search: txSearch,
    type: txType,
  });
  const adjustmentMutation = useWalletAdjustmentMutation();
  const reviewMutation = useReviewCryptoDepositMutation();
  const depositDetailQuery = useCryptoDepositDetailQuery(viewDepositId);
  const depositDetail = depositDetailQuery.data ?? null;
  const viewBadge = depositDetail
    ? DEPOSIT_STATUS_BADGE[depositDetail.status] ?? {
        label: depositDetail.status,
        className: 'border-border bg-muted text-muted-foreground',
      }
    : null;
  const viewMethodLabel = depositDetail
    ? depositDetail.network === 'BINANCE_PAY'
      ? 'Binance Pay'
      : `${depositDetail.cryptoAsset} · ${
          (depositDetail.paymentMethodSnapshot?.networkDisplayName as string | undefined) ||
          depositDetail.network
        }`
    : null;
  const viewProofIsImage = /\.(png|jpe?g|webp)$/i.test(depositDetail?.proofStoragePath ?? '');

  const isConnected = depositsQuery.data?.meta.backendStatus === 'connected';

  const form = useForm<WalletAdjustmentFormValues>({
    resolver: zodResolver(walletAdjustmentSchema),
    defaultValues: {
      buyerEmail: '',
      amountUsdDelta: '',
      reference: '',
      auditReason: '',
    },
  });

  const onSubmitAdjustment = async (values: WalletAdjustmentFormValues) => {
    const result = await adjustmentMutation.mutateAsync(values);
    if (result.ok) {
      toast.success('USD wallet adjustment applied');
      form.reset();
      setAdjustmentOpen(false);
    } else if (result.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Live data is unavailable', {
        description: result.message,
      });
    } else {
      toast.error('Wallet adjustment failed', {
        description: result.message,
      });
    }
  };

  const handleOpenReview = (dep: CryptoDepositRequest) => {
    setReviewDeposit(dep);
    setReviewAction('approve');
    setApprovedUsd((dep.expectedUsdCents / 100).toFixed(2));
    setOwnerNote('');
  };

  const handleViewProof = async (depositId: string) => {
    const response = await fetch(`/api/admin/wallets/deposits/${depositId}/proof`, {
      method: 'POST',
      cache: 'no-store',
    });
    const json = (await response.json().catch(() => ({}))) as {
      data?: { signedUrl?: string };
      message?: string;
    };
    if (!response.ok || !json.data?.signedUrl) {
      toast.error('Proof unavailable', { description: json.message });
      return;
    }
    window.open(json.data.signedUrl, '_blank', 'noopener');
  };

  React.useEffect(
    () => () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    },
    []
  );

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedKey(null), 1500);
    } catch {
      toast.error('Could not copy to clipboard');
    }
  };

  const handleLoadViewProof = async (depositId: string) => {
    setViewProofUrl(null);
    const response = await fetch(`/api/admin/wallets/deposits/${depositId}/proof`, {
      method: 'POST',
      cache: 'no-store',
    });
    const json = (await response.json().catch(() => ({}))) as {
      data?: { signedUrl?: string };
      message?: string;
    };
    if (!response.ok || !json.data?.signedUrl) {
      toast.error('Proof unavailable', { description: json.message });
      return;
    }
    setViewProofUrl(json.data.signedUrl);
  };

  const handleOpenView = (dep: CryptoDepositRequest) => {
    setViewDepositId(dep.id);
    setViewProofUrl(null);
    setCopiedKey(null);
    if (dep.proofStoragePath) void handleLoadViewProof(dep.id);
  };

  const handleCloseView = () => {
    setViewDepositId(null);
    setViewProofUrl(null);
    setCopiedKey(null);
  };

  const handleConfirmReview = async () => {
    if (!reviewDeposit || ownerNote.trim().length < 3) {
      toast.error('Enter a verification note before confirming.');
      return;
    }

    const res = await reviewMutation.mutateAsync({
      depositId: reviewDeposit.id,
      action: reviewAction,
      approvedUsd: reviewAction === 'approve' ? approvedUsd : undefined,
      ownerNote: ownerNote.trim(),
    });

    if (res.ok) {
      toast.success(`Crypto deposit ${reviewAction}d`);
      setReviewDeposit(null);
    } else {
      toast.error('Review action failed', { description: res.message });
    }
  };

  const summary = depositsQuery.data?.summary ?? null;

  const metrics = [
    {
      label: 'Pending Crypto Approvals',
      value: isConnected && summary ? String(summary.pendingCount) : '—',
      context: 'Awaiting manual tx hash review',
    },
    {
      label: 'Pending Volume (USD)',
      value: isConnected && summary ? formatUsdCents(summary.pendingVolumeUsdCents) : '—',
      context: 'Uncredited crypto deposits',
    },
    {
      label: 'Approved Crypto Deposits (USD)',
      value: isConnected && summary ? formatUsdCents(summary.approvedVolumeUsdCents) : '—',
      context:
        isConnected && summary
          ? `${summary.approvedCount} verified on-chain credit${summary.approvedCount === 1 ? '' : 's'}`
          : 'Verified on-chain credits (all time)',
    },
    {
      label: 'Ledger Entries Loaded',
      value: isConnected ? String(ledgerQuery.data?.totalCount ?? 0) : '—',
      context: 'Immutable append-only USD ledger',
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Wallets & Crypto Deposits"
        description="Cryptocurrency-only deposit verification and immutable USD buyer wallet ledger. Manual Owner review confirms on-chain tx hashes before crediting USD balances."
        actions={
          <Button
            type="button"
            size="sm"
            className="h-9"
            onClick={() => setAdjustmentOpen(true)}
          >
            <Plus className="h-4 w-4" />
            <span>Manual USD Adjustment</span>
          </Button>
        }
      />

      <div className="flex items-start gap-3 rounded-xl border border-border bg-card p-4">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
          <ShieldCheck className="h-4 w-4" />
        </div>
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-foreground">
            Manual Cryptocurrency Verification Policy
          </h2>
          <p className="text-xs leading-relaxed text-muted-foreground max-w-3xl">
            Social Vault accepts cryptocurrency deposits exclusively. Every approval verifies the
            submitted transaction hash on-chain and records an atomic, audit-logged USD credit into
            the buyer wallet. Normalized (network, tx_hash) uniqueness is enforced across all
            statuses.
          </p>
        </div>
      </div>

      <MetricGrid items={metrics} isLoading={depositsQuery.isPending || previewSkeletons} />

      <Tabs defaultValue="deposits">
        <TabsList>
          <TabsTrigger value="deposits">Crypto Deposit Approvals</TabsTrigger>
          <TabsTrigger value="ledger">USD Wallet Ledger</TabsTrigger>
        </TabsList>

        <TabsContent value="deposits" className="space-y-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <SearchInput
              value={depositSearch}
              onChange={setDepositSearch}
              placeholder="Search tx hash, buyer email, or asset..."
              ariaLabel="Search crypto deposits"
            />
            <SegmentedFilter
              ariaLabel="Filter crypto deposits by verification status"
              options={DEPOSIT_STATUS_OPTIONS}
              value={depositStatus}
              onChange={setDepositStatus}
            />
          </div>

          <DataTablePanel
            columns={DEPOSIT_COLUMNS}
            isLoading={depositsQuery.isPending || previewSkeletons}
            isEmpty={!depositsQuery.data || depositsQuery.data.items.length === 0}
            emptyIcon={Coins}
            emptyTitle="No cryptocurrency deposit requests loaded"
            emptyDescription="Submitted crypto top-ups with transaction hashes, destination wallet addresses, and expected USD values will appear here for manual Owner verification."
          >
            {depositsQuery.data?.items.map((dep) => (
              <TableRow key={dep.id}>
                <TableCell className="text-xs text-foreground">
                  <div>{dep.buyerEmail}</div>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    {dep.publicDepositReference ?? 'DEP-…'}
                  </div>
                </TableCell>
                <TableCell className="text-xs font-medium text-foreground">
                  <div>
                    {dep.cryptoAsset} · {dep.network}
                  </div>
                  <div className="text-[11px] font-normal text-muted-foreground tabular-nums">
                    {dep.expectedUsdtAmount != null
                      ? `${dep.expectedUsdtAmount.toFixed(2)} USDT`
                      : 'USDT amount not recorded'}
                    {dep.rateUsdtUsd != null ? ` · 1 USDT = $${dep.rateUsdtUsd.toFixed(2)}` : ''}
                  </div>
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {dep.txHash ? truncateHash(dep.txHash) : '—'}
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {dep.destinationAddress ? truncateHash(dep.destinationAddress) : '—'}
                </TableCell>
                <TableCell className="text-right font-mono text-xs font-medium tabular-nums">
                  {formatUsdCents(
                    dep.status === 'approved' && dep.approvedUsdCents != null
                      ? dep.approvedUsdCents
                      : dep.expectedUsdCents
                  )}
                </TableCell>
                <TableCell className="text-xs font-medium capitalize text-foreground">
                  {dep.status.replace('_', ' ')}
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {new Date(dep.submittedAt).toLocaleDateString()}
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex items-center justify-end gap-1.5">
                    {(dep.status === 'pending_review' || dep.status === 'flagged') &&
                      dep.recordKind !== 'cancellation' && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => handleOpenReview(dep)}
                        >
                          Verify Tx
                        </Button>
                      )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => handleOpenView(dep)}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      View
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </DataTablePanel>
        </TabsContent>

        <TabsContent value="ledger" className="space-y-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <SearchInput
              value={txSearch}
              onChange={setTxSearch}
              placeholder="Search buyer email or ledger reference..."
              ariaLabel="Search USD wallet ledger"
            />
            <SegmentedFilter
              ariaLabel="Filter wallet transactions by type"
              options={LEDGER_TYPE_OPTIONS}
              value={txType}
              onChange={setTxType}
            />
          </div>

          <DataTablePanel
            columns={LEDGER_COLUMNS}
            isLoading={ledgerQuery.isPending || previewSkeletons}
            isEmpty={!ledgerQuery.data || ledgerQuery.data.items.length === 0}
            emptyIcon={Wallet}
            emptyTitle="No USD wallet transactions loaded"
            emptyDescription="Approved crypto credits, order debits, dispute refunds, and Owner balance adjustments will appear in this ledger."
          >
            {ledgerQuery.data?.items.map((tx) => (
              <TableRow key={tx.id}>
                <TableCell className="text-xs text-foreground">{tx.buyerEmail}</TableCell>
                <TableCell className="text-xs capitalize text-muted-foreground">
                  {tx.type.replace('_', ' ')}
                </TableCell>
                <TableCell className="font-mono text-xs text-foreground">
                  <div>{tx.publicReference ?? tx.reference}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {tx.type === 'order_purchase' ? tx.note : tx.reference}
                  </div>
                </TableCell>
                <TableCell className="text-right font-mono text-xs font-medium tabular-nums">
                  {tx.amountUsdCents > 0 ? '+' : ''}
                  {formatUsdCents(tx.amountUsdCents)}
                </TableCell>
                <TableCell className="text-right font-mono text-xs text-muted-foreground tabular-nums">
                  {formatUsdCents(tx.balanceAfterUsdCents)}
                </TableCell>
                <TableCell className="font-mono text-xs text-muted-foreground">
                  {new Date(tx.createdAt).toLocaleString()}
                </TableCell>
              </TableRow>
            ))}
          </DataTablePanel>
        </TabsContent>
      </Tabs>

      {/* Manual Crypto Deposit Verification Modal */}
      <Dialog open={Boolean(reviewDeposit)} onOpenChange={(open) => !open && setReviewDeposit(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Verify Cryptocurrency Deposit</DialogTitle>
            <DialogDescription>
              Confirm the transaction hash on-chain before approving USD credit, flagging, or
              rejecting.
            </DialogDescription>
          </DialogHeader>

          {reviewDeposit && (
            <div className="space-y-4">
              <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs space-y-1 break-all">
                <p>
                  <span className="text-muted-foreground">Buyer:</span>{' '}
                  <span className="font-medium text-foreground">{reviewDeposit.buyerEmail}</span>
                </p>
                <p>
                  <span className="text-muted-foreground">Asset / Network:</span>{' '}
                  <span className="font-medium text-foreground">
                    {reviewDeposit.network === 'BINANCE_PAY'
                      ? `Binance Pay (${reviewDeposit.cryptoAsset})`
                      : `${reviewDeposit.cryptoAsset} (${reviewDeposit.network})`}
                  </span>
                </p>
                <p className="font-mono">
                  <span className="text-muted-foreground">Tx Hash:</span> {reviewDeposit.txHash}
                </p>
                <p>
                  <span className="text-muted-foreground">Public Ref:</span>{' '}
                  <span className="font-mono font-medium text-foreground">
                    {reviewDeposit.publicDepositReference ?? 'DEP-…'}
                  </span>
                </p>
                <p>
                  <span className="text-muted-foreground">Credit requested:</span>{' '}
                  <span className="tabular-nums">
                    {formatUsdCents(reviewDeposit.expectedUsdCents)}
                    {reviewDeposit.expectedUsdtAmount != null
                      ? ` (${reviewDeposit.expectedUsdtAmount.toFixed(2)} USDT)`
                      : ''}
                  </span>
                  {reviewDeposit.rateUsdtUsd != null && (
                    <span className="text-muted-foreground">
                      {' '}
                      · rate {reviewDeposit.rateUsdtUsd.toFixed(6)}
                    </span>
                  )}
                </p>
                {reviewDeposit.feeUsdCents != null && reviewDeposit.feeUsdCents > 0 && (
                  <p>
                    <span className="text-muted-foreground">Fee:</span>{' '}
                    <span className="tabular-nums">
                      {formatUsdCents(reviewDeposit.feeUsdCents)}
                    </span>
                  </p>
                )}
                {reviewDeposit.totalUsdCents != null && (
                  <p>
                    <span className="text-muted-foreground">Total payable:</span>{' '}
                    <span className="font-medium tabular-nums text-foreground">
                      {formatUsdCents(reviewDeposit.totalUsdCents)}
                    </span>
                  </p>
                )}
                {reviewDeposit.paymentAddressSnapshot && (
                  <p className="font-mono">
                    <span className="text-muted-foreground">
                      {reviewDeposit.network === 'BINANCE_PAY'
                        ? 'Binance ID snapshot:'
                        : 'Address snapshot:'}
                    </span>{' '}
                    {reviewDeposit.paymentAddressSnapshot}
                  </p>
                )}
                {reviewDeposit.paymentInstructionsSnapshot && (
                  <p className="text-muted-foreground">
                    {reviewDeposit.paymentInstructionsSnapshot}
                  </p>
                )}
                {reviewDeposit.duplicateTxid && (
                  <p className="flex items-center gap-1.5 font-medium text-destructive">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    This TXID appears on more than one deposit request.
                  </p>
                )}
                {reviewDeposit.proofStoragePath && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="mt-1 h-7 text-[11px]"
                    onClick={() => void handleViewProof(reviewDeposit.id)}
                  >
                    View payment proof
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2">
                {(['approve', 'flag', 'reject'] as const).map((action) => (
                  <Button
                    key={action}
                    type="button"
                    variant={reviewAction === action ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setReviewAction(action)}
                  >
                    {action === 'approve'
                      ? 'Approve Credit'
                      : action === 'flag'
                        ? 'Flag Tx'
                        : 'Reject'}
                  </Button>
                ))}
              </div>

              {reviewAction === 'approve' && (
                <div className="space-y-1.5">
                  <Label htmlFor="dep-approved-usd">Approved USD Credit Amount</Label>
                  <Input
                    id="dep-approved-usd"
                    inputMode="decimal"
                    value={approvedUsd}
                    onChange={(e) => setApprovedUsd(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                  <p className="rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                    This will credit exactly{' '}
                    <span className="font-mono font-semibold text-foreground">
                      {formatUsdCents(Math.round(Number(approvedUsd || 0) * 100))}
                    </span>{' '}
                    to the Buyer wallet. It cannot exceed the quoted{' '}
                    {formatUsdCents(reviewDeposit.expectedUsdCents)}.
                  </p>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="dep-owner-note">Verification Note</Label>
                <Textarea
                  id="dep-owner-note"
                  rows={3}
                  value={ownerNote}
                  onChange={(e) => setOwnerNote(e.target.value)}
                  placeholder="Confirm block explorer confirmations or explain rejection reason."
                />
              </div>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setReviewDeposit(null)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={reviewMutation.isPending}
                  onClick={handleConfirmReview}
                >
                  {reviewMutation.isPending ? 'Submitting…' : 'Confirm Decision'}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Read-only Deposit Details Modal (same design as TX Verify) */}
      <Dialog
        open={Boolean(viewDepositId)}
        onOpenChange={(open) => !open && handleCloseView()}
      >
        <DialogContent className="flex max-h-[90dvh] flex-col gap-4 overflow-hidden sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Deposit Details</DialogTitle>
            <DialogDescription>
              Read-only record loaded from the saved deposit. Nothing can be edited here and no
              wallet balance changes.
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            {depositDetailQuery.isPending ? (
            <p className="text-xs text-muted-foreground">Loading deposit details…</p>
          ) : !depositDetail || !viewBadge ? (
            <div className="space-y-1">
              <p className="text-xs font-medium text-destructive">
                This deposit record could not be loaded. Close the popup and try again.
              </p>
              {depositDetailQuery.error instanceof Error && (
                <p className="break-all text-[11px] text-muted-foreground">
                  {depositDetailQuery.error.message}
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${viewBadge.className}`}
                >
                  {viewBadge.label}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {depositDetail.recordKind === 'cancellation'
                    ? 'Cancelled unpaid quote · no funds moved'
                    : 'Submitted deposit request'}
                </span>
              </div>

              <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs space-y-1 break-all">
                <DetailRow label="Buyer:" value={depositDetail.buyerEmail} />
                <DetailRow
                  label="Deposit ID:"
                  value={depositDetail.id}
                  mono
                  copyKey="deposit-id"
                  copiedKey={copiedKey}
                  onCopy={handleCopy}
                />
                <DetailRow
                  label="Public Ref:"
                  value={depositDetail.publicDepositReference}
                  mono
                  copyKey="public-ref"
                  copiedKey={copiedKey}
                  onCopy={handleCopy}
                />
                <DetailRow label="Payment method:" value={viewMethodLabel} />
                <DetailRow
                  label="Buyer amount:"
                  value={formatUsdCents(depositDetail.expectedUsdCents)}
                />
                <DetailRow
                  label="Crypto amount:"
                  value={
                    depositDetail.expectedUsdtAmount != null
                      ? `${depositDetail.expectedUsdtAmount.toFixed(6)} ${depositDetail.cryptoAsset}`
                      : null
                  }
                />
                <DetailRow
                  label="Exchange rate:"
                  value={
                    depositDetail.rateUsdtUsd != null
                      ? `1 ${depositDetail.cryptoAsset} = $${depositDetail.rateUsdtUsd.toFixed(6)}`
                      : null
                  }
                />
                <DetailRow
                  label="Fee:"
                  value={
                    depositDetail.feeUsdCents != null && depositDetail.feeUsdCents > 0
                      ? formatUsdCents(depositDetail.feeUsdCents)
                      : null
                  }
                />
                <DetailRow
                  label="Total payable:"
                  value={
                    depositDetail.totalUsdCents != null
                      ? formatUsdCents(depositDetail.totalUsdCents)
                      : null
                  }
                />
                <DetailRow
                  label="Credited to wallet:"
                  value={
                    depositDetail.approvedUsdCents != null
                      ? formatUsdCents(depositDetail.approvedUsdCents)
                      : 'Not credited'
                  }
                  tone={
                    depositDetail.approvedUsdCents != null
                      ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                      : 'text-muted-foreground'
                  }
                />
                <DetailRow
                  label="Tx Hash:"
                  value={depositDetail.txHash}
                  mono
                  copyKey="txid"
                  copiedKey={copiedKey}
                  onCopy={handleCopy}
                />
                <DetailRow
                  label={
                    depositDetail.network === 'BINANCE_PAY'
                      ? 'Binance ID snapshot:'
                      : 'Address snapshot:'
                  }
                  value={depositDetail.paymentAddressSnapshot}
                  mono
                  copyKey="destination"
                  copiedKey={copiedKey}
                  onCopy={handleCopy}
                />
                <DetailRow
                  label="Destination:"
                  value={
                    depositDetail.destinationAddress &&
                    depositDetail.destinationAddress !== depositDetail.paymentAddressSnapshot
                      ? depositDetail.destinationAddress
                      : null
                  }
                  mono
                  copyKey="destination-address"
                  copiedKey={copiedKey}
                  onCopy={handleCopy}
                />
                <DetailRow
                  label="Created:"
                  value={formatDateTime(depositDetail.quoteCreatedAt)}
                />
                <DetailRow
                  label="Submitted:"
                  value={formatDateTime(
                    depositDetail.recordKind === 'cancellation'
                      ? null
                      : depositDetail.submittedAt
                  )}
                />
                <DetailRow
                  label="Cancelled:"
                  value={formatDateTime(depositDetail.cancelledAt)}
                />
                <DetailRow
                  label="Reviewed:"
                  value={
                    depositDetail.recordKind === 'cancellation'
                      ? null
                      : formatDateTime(depositDetail.reviewedAt)
                  }
                />
                <DetailRow
                  label={
                    depositDetail.status === 'rejected' ? 'Rejection reason:' : 'Owner note:'
                  }
                  value={depositDetail.ownerReviewNote}
                />
                <DetailRow
                  label="Wallet credit ref:"
                  value={
                    depositDetail.walletTransaction
                      ? depositDetail.walletTransaction.publicReference ??
                        depositDetail.walletTransaction.reference
                      : null
                  }
                  mono
                  copyKey="wallet-ref"
                  copiedKey={copiedKey}
                  onCopy={handleCopy}
                />
                <DetailRow
                  label="Wallet credited:"
                  value={
                    depositDetail.walletTransaction
                      ? formatUsdCents(depositDetail.walletTransaction.amountUsdCents)
                      : null
                  }
                />
                <DetailRow
                  label="Balance after:"
                  value={
                    depositDetail.walletTransaction
                      ? formatUsdCents(depositDetail.walletTransaction.balanceAfterUsdCents)
                      : null
                  }
                />
                <DetailRow
                  label="Ledger time:"
                  value={formatDateTime(depositDetail.walletTransaction?.createdAt)}
                />
                <DetailRow
                  label="Instructions:"
                  value={depositDetail.paymentInstructionsSnapshot}
                />
                {depositDetail.duplicateTxid && (
                  <p className="flex items-center gap-1.5 font-medium text-destructive">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    This TXID appears on more than one deposit request.
                  </p>
                )}
              </div>

              {depositDetail.proofStoragePath && (
                <div className="space-y-2">
                  <p className="text-xs font-medium text-foreground">Payment proof</p>
                  {viewProofUrl ? (
                    viewProofIsImage ? (
                      <div className="space-y-1.5">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={viewProofUrl}
                          alt="Payment proof uploaded by the buyer"
                          className="max-h-64 w-full rounded-md border border-border bg-white object-contain"
                        />
                        <a
                          href={viewProofUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                        >
                          <ExternalLink className="h-3 w-3" />
                          Open full-size image
                        </a>
                      </div>
                    ) : (
                      <a
                        href={viewProofUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Open payment proof
                      </a>
                    )
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 text-[11px]"
                      onClick={() => void handleLoadViewProof(depositDetail.id)}
                    >
                      Load payment proof
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
          </div>

          <DialogFooter className="shrink-0 border-t border-border bg-card pt-3">
            <Button type="button" variant="outline" onClick={handleCloseView}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Manual USD Wallet Adjustment Modal */}
      <Dialog open={adjustmentOpen} onOpenChange={setAdjustmentOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Manual USD Wallet Adjustment</DialogTitle>
            <DialogDescription>
              Schema-validated Owner credit or debit request. Requires a mandatory audit reason and
              executes atomically server-side.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={form.handleSubmit(onSubmitAdjustment)}
            className="space-y-4"
            noValidate
          >
            <div className="space-y-1.5">
              <Label htmlFor="adj-email">Buyer Email</Label>
              <Input
                id="adj-email"
                type="email"
                placeholder="buyer@example.com"
                {...form.register('buyerEmail')}
              />
              <FieldError message={form.formState.errors.buyerEmail?.message} />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="adj-amount">USD Delta (positive or negative)</Label>
                <Input
                  id="adj-amount"
                  inputMode="decimal"
                  placeholder="25.00 or -10.00"
                  className="font-mono tabular-nums"
                  {...form.register('amountUsdDelta')}
                />
                <FieldError message={form.formState.errors.amountUsdDelta?.message} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="adj-ref">Reference / Tx / Ticket ID</Label>
                <Input
                  id="adj-ref"
                  placeholder="e.g., TX-VERIFY or DISP-001"
                  className="font-mono text-xs"
                  {...form.register('reference')}
                />
                <FieldError message={form.formState.errors.reference?.message} />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="adj-reason">Mandatory Audit Reason</Label>
              <Textarea
                id="adj-reason"
                rows={3}
                placeholder="Explain why this manual USD balance adjustment is being issued."
                {...form.register('auditReason')}
              />
              <FieldError message={form.formState.errors.auditReason?.message} />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAdjustmentOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={adjustmentMutation.isPending}>
                {adjustmentMutation.isPending ? 'Applying…' : 'Apply Adjustment'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
