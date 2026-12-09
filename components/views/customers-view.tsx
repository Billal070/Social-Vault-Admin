'use client';

import * as React from 'react';
import { Users } from 'lucide-react';
import {
  BackendNoticeLine,
  DataTablePanel,
  PageHeader,
  SearchInput,
  SegmentedFilter,
} from '@/components/admin/shared';
import { useCustomersQuery } from '@/lib/queries/admin-queries';
import { useWorkspaceStore } from '@/lib/store/workspace-store';
import type { CustomerStanding } from '@/lib/types/admin';

const STANDING_OPTIONS: { label: string; value: CustomerStanding | 'all' }[] = [
  { label: 'All', value: 'all' },
  { label: 'Active', value: 'active' },
  { label: 'Restricted', value: 'restricted' },
  { label: 'Suspended', value: 'suspended' },
];

const COLUMNS = [
  { key: 'buyer', label: 'Buyer Account' },
  { key: 'standing', label: 'Standing' },
  { key: 'wallet', label: 'Wallet Balance (USD)', align: 'right' as const },
  { key: 'orders', label: 'Orders', align: 'right' as const },
  { key: 'spend', label: 'Lifetime Spend (USD)', align: 'right' as const },
  { key: 'joinedAt', label: 'Joined' },
];

export function CustomersView() {
  const [search, setSearch] = React.useState('');
  const [standing, setStanding] = React.useState<CustomerStanding | 'all'>('all');

  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const { data, isPending } = useCustomersQuery({ search, standing });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customers"
        description="Inspect buyer accounts, USD wallet balances, lifetime purchase history, and account standing controls."
      />

      <BackendNoticeLine text="Buyer records are sourced from the shared Social Vault Supabase PostgreSQL database once connected." />

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search buyer email or display name..."
          ariaLabel="Search customers"
        />
        <SegmentedFilter
          ariaLabel="Filter customers by standing"
          options={STANDING_OPTIONS}
          value={standing}
          onChange={setStanding}
        />
      </div>

      <DataTablePanel
        columns={COLUMNS}
        isLoading={isPending || previewSkeletons}
        isEmpty={!data || data.items.length === 0}
        emptyIcon={Users}
        emptyTitle="No buyer accounts loaded yet"
        emptyDescription="Registered Social Vault marketplace buyers, their USD wallet balances, and order metrics will populate here once connected to Supabase."
      />
    </div>
  );
}
