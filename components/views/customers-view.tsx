'use client';

import * as React from 'react';
import { Users } from 'lucide-react';
import { toast } from 'sonner';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { TableCell, TableRow } from '@/components/ui/table';
import {
  BackendNoticeLine,
  DataTablePanel,
  PageHeader,
  SearchInput,
  SegmentedFilter,
} from '@/components/admin/shared';
import {
  useCustomersQuery,
  useUpdateCustomerStandingMutation,
} from '@/lib/queries/admin-queries';
import { formatUsdCents } from '@/lib/format/currency';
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
  const updateStandingMutation = useUpdateCustomerStandingMutation();

  const isConnected = data?.meta.backendStatus === 'connected';

  const handleStandingChange = async (customerId: string, nextStanding: CustomerStanding) => {
    const res = await updateStandingMutation.mutateAsync({
      customerId,
      standing: nextStanding,
    });
    if (res.ok) {
      toast.success(`Buyer standing updated to ${nextStanding}`);
    } else {
      toast.error('Standing update failed', { description: res.message });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customers"
        description="Inspect buyer accounts, USD wallet balances, lifetime purchase history, and account standing controls."
      />

      <BackendNoticeLine
        connected={isConnected}
        text="Buyer records are sourced from the shared Social Vault Supabase PostgreSQL database."
      />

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
      >
        {data?.items.map((customer) => (
          <TableRow key={customer.id}>
            <TableCell>
              <div className="text-sm font-medium text-foreground">{customer.displayName}</div>
              <div className="text-xs text-muted-foreground">{customer.email}</div>
            </TableCell>
            <TableCell>
              <Select
                value={customer.standing}
                onValueChange={(val) =>
                  handleStandingChange(customer.id, val as CustomerStanding)
                }
              >
                <SelectTrigger
                  className="h-7 w-28 text-xs"
                  aria-label={`Change account standing for ${customer.email}`}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="restricted">Restricted</SelectItem>
                  <SelectItem value="suspended">Suspended</SelectItem>
                </SelectContent>
              </Select>
            </TableCell>
            <TableCell className="text-right font-mono text-xs font-medium tabular-nums">
              {formatUsdCents(customer.walletBalanceUsdCents)}
            </TableCell>
            <TableCell className="text-right font-mono text-xs tabular-nums">
              {customer.orderCount}
            </TableCell>
            <TableCell className="text-right font-mono text-xs tabular-nums">
              {formatUsdCents(customer.lifetimeSpendUsdCents)}
            </TableCell>
            <TableCell className="font-mono text-xs text-muted-foreground">
              {new Date(customer.createdAt).toLocaleDateString()}
            </TableCell>
          </TableRow>
        ))}
      </DataTablePanel>
    </div>
  );
}
