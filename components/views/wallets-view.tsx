'use client';

import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Coins, Plus, ShieldCheck, Wallet } from 'lucide-react';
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
  useCryptoDepositsQuery,
  useWalletAdjustmentMutation,
  useWalletTransactionsQuery,
} from '@/lib/queries/admin-queries';
import {
  walletAdjustmentSchema,
  type WalletAdjustmentFormValues,
} from '@/lib/schemas/admin';
import { useWorkspaceStore } from '@/lib/store/workspace-store';
import type { CryptoDepositStatus, WalletTransactionType } from '@/lib/types/admin';

const DEPOSIT_STATUS_OPTIONS: { label: string; value: CryptoDepositStatus | 'all' }[] = [
  { label: 'All', value: 'all' },
  { label: 'Pending Review', value: 'pending_review' },
  { label: 'Approved', value: 'approved' },
  { label: 'Rejected', value: 'rejected' },
  { label: 'Flagged', value: 'flagged' },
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
];

const LEDGER_COLUMNS = [
  { key: 'buyer', label: 'Buyer Account' },
  { key: 'type', label: 'Transaction Type' },
  { key: 'reference', label: 'Reference / Tx Hash' },
  { key: 'delta', label: 'Amount (USD)', align: 'right' as const },
  { key: 'balance', label: 'Balance After (USD)', align: 'right' as const },
  { key: 'createdAt', label: 'Timestamp' },
];

export function WalletsView() {
  const [depositSearch, setDepositSearch] = React.useState('');
  const [depositStatus, setDepositStatus] = React.useState<CryptoDepositStatus | 'all'>(
    'pending_review'
  );
  const [txSearch, setTxSearch] = React.useState('');
  const [txType, setTxType] = React.useState<WalletTransactionType | 'all'>('all');
  const [adjustmentOpen, setAdjustmentOpen] = React.useState(false);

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
    if (!result.ok) {
      toast.info('Wallet adjustment validated', {
        description: result.message,
      });
    }
  };

  const metrics = [
    {
      label: 'Pending Crypto Approvals',
      value: '—',
      context: 'Awaiting manual tx hash review',
    },
    {
      label: 'Pending Volume (USD)',
      value: '—',
      context: 'Uncredited crypto deposits',
    },
    {
      label: 'Approved Crypto Deposits (USD)',
      value: '—',
      context: 'Verified on-chain credits',
    },
    {
      label: 'Total Buyer Wallet Liability (USD)',
      value: '—',
      context: 'Active USD wallet balances',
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
            Social Vault accepts cryptocurrency deposits exclusively. Every approval verifies the submitted transaction hash on-chain and records an atomic, audit-logged USD credit into the buyer wallet once Supabase PostgreSQL is connected.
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
          />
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
            emptyDescription="Approved crypto credits, order debits, dispute refunds, and Owner balance adjustments will populate this immutable ledger once connected to Supabase."
          />
        </TabsContent>
      </Tabs>

      <Dialog open={adjustmentOpen} onOpenChange={setAdjustmentOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Manual USD Wallet Adjustment</DialogTitle>
            <DialogDescription>
              Schema-validated Owner credit or debit request. Requires a mandatory audit reason and executes server-side once Supabase is connected.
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
                Validate Adjustment
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
