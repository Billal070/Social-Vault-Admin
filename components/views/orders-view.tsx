'use client';

import * as React from 'react';
import { ShoppingBag } from 'lucide-react';
import {
  BackendNoticeLine,
  DataTablePanel,
  PageHeader,
  SearchInput,
  SegmentedFilter,
} from '@/components/admin/shared';
import { useOrdersQuery } from '@/lib/queries/admin-queries';
import { useWorkspaceStore } from '@/lib/store/workspace-store';
import type { OrderFulfillmentStatus } from '@/lib/types/admin';

const STATUS_OPTIONS: { label: string; value: OrderFulfillmentStatus | 'all' }[] = [
  { label: 'All', value: 'all' },
  { label: 'Pending', value: 'pending' },
  { label: 'Delivered', value: 'delivered' },
  { label: 'Replaced', value: 'replaced' },
  { label: 'Refunded', value: 'refunded' },
  { label: 'Flagged', value: 'flagged' },
];

const COLUMNS = [
  { key: 'reference', label: 'Order Reference' },
  { key: 'buyer', label: 'Buyer Account' },
  { key: 'product', label: 'Product Listing' },
  { key: 'qty', label: 'Qty', align: 'right' as const },
  { key: 'total', label: 'Total (USD)', align: 'right' as const },
  { key: 'delivery', label: 'Delivery Asset' },
  { key: 'status', label: 'Fulfillment' },
  { key: 'createdAt', label: 'Timestamp' },
];

export function OrdersView() {
  const [search, setSearch] = React.useState('');
  const [status, setStatus] = React.useState<OrderFulfillmentStatus | 'all'>('all');

  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const { data, isPending } = useOrdersQuery({ search, status });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Orders & Fulfillment"
        description="Track USD wallet purchases, vault unit allocations, and private delivery file assignments across Social Vault."
      />

      <BackendNoticeLine text="Order execution and private delivery file signing run exclusively server-side once Supabase PostgreSQL is connected." />

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search order reference or buyer email..."
          ariaLabel="Search orders"
        />
        <SegmentedFilter
          ariaLabel="Filter orders by fulfillment status"
          options={STATUS_OPTIONS}
          value={status}
          onChange={setStatus}
        />
      </div>

      <DataTablePanel
        columns={COLUMNS}
        isLoading={isPending || previewSkeletons}
        isEmpty={!data || data.items.length === 0}
        emptyIcon={ShoppingBag}
        emptyTitle="No orders recorded yet"
        emptyDescription="Buyer purchases paid via USD wallet balances will appear here with fulfillment state, warranty timestamps, and protected vault/file references."
      />
    </div>
  );
}
