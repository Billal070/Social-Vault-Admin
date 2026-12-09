'use client';

import * as React from 'react';
import { Scale } from 'lucide-react';
import {
  BackendNoticeLine,
  DataTablePanel,
  PageHeader,
  SearchInput,
  SegmentedFilter,
} from '@/components/admin/shared';
import { useDisputesQuery } from '@/lib/queries/admin-queries';
import { useWorkspaceStore } from '@/lib/store/workspace-store';
import type { DisputeStatus } from '@/lib/types/admin';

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
];

export function DisputesView() {
  const [search, setSearch] = React.useState('');
  const [status, setStatus] = React.useState<DisputeStatus | 'all'>('all');

  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const { data, isPending } = useDisputesQuery({ search, status });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Disputes & Replacements"
        description="Review warranty claims for invalid credentials or access issues, allocate replacement vault units, or issue USD wallet credits."
      />

      <BackendNoticeLine text="Dispute resolution actions (Approve Vault Replacement, Credit USD Wallet, Reject Claim) are server-authoritative and audit-logged once connected." />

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
      />
    </div>
  );
}
