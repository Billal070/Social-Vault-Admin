'use client';

import * as React from 'react';
import { ShieldCheck } from 'lucide-react';
import { TableCell, TableRow } from '@/components/ui/table';
import {
  BackendNoticeLine,
  DataTablePanel,
  PageHeader,
  SearchInput,
  SegmentedFilter,
} from '@/components/admin/shared';
import { useAuditLogsQuery } from '@/lib/queries/admin-queries';
import { useWorkspaceStore } from '@/lib/store/workspace-store';
import type { AuditEventCategory } from '@/lib/types/admin';

const CATEGORY_OPTIONS: { label: string; value: AuditEventCategory | 'all' }[] = [
  { label: 'All Events', value: 'all' },
  { label: 'Auth', value: 'auth' },
  { label: 'Vault Access', value: 'vault_access' },
  { label: 'Crypto Finance', value: 'crypto_finance' },
  { label: 'Orders', value: 'orders' },
  { label: 'Catalog', value: 'catalog' },
  { label: 'Settings', value: 'settings' },
];

const COLUMNS = [
  { key: 'timestamp', label: 'Timestamp' },
  { key: 'category', label: 'Category' },
  { key: 'action', label: 'Owner Action' },
  { key: 'target', label: 'Target Entity' },
  { key: 'sensitivity', label: 'Sensitivity' },
  { key: 'ip', label: 'Origin IP' },
];

export function AuditView() {
  const [search, setSearch] = React.useState('');
  const [category, setCategory] = React.useState<AuditEventCategory | 'all'>('all');

  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const { data, isPending } = useAuditLogsQuery({ search, category });
  const isConnected = data?.meta.backendStatus === 'connected';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit & Security Logs"
        description="Read-only accountability trail recording Owner sign-ins, Credential Vault reveal/export events, manual crypto deposit approvals, and settings changes."
      />

      <BackendNoticeLine
        connected={isConnected}
        text="Audit logs are append-only on the server and never record raw credential secrets, passwords, or 2FA keys."
      />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search action, target entity, or IP..."
          ariaLabel="Search audit logs"
        />
        <SegmentedFilter
          ariaLabel="Filter audit logs by event category"
          options={CATEGORY_OPTIONS}
          value={category}
          onChange={setCategory}
        />
      </div>

      <DataTablePanel
        columns={COLUMNS}
        isLoading={isPending || previewSkeletons}
        isEmpty={!data || data.items.length === 0}
        emptyIcon={ShieldCheck}
        emptyTitle="No security audit records loaded yet"
        emptyDescription="Every protected Credential Vault access, private file action, manual crypto deposit verification, and Owner session event will stream here once Supabase PostgreSQL is connected."
      >
        {data?.items.map((log) => (
          <TableRow key={log.id}>
            <TableCell className="font-mono text-xs text-muted-foreground">
              {new Date(log.createdAt).toLocaleString()}
            </TableCell>
            <TableCell className="text-xs capitalize text-muted-foreground">
              {log.category.replace('_', ' ')}
            </TableCell>
            <TableCell className="font-mono text-xs font-medium text-foreground">
              {log.action}
            </TableCell>
            <TableCell className="font-mono text-xs text-muted-foreground">
              {log.targetEntity}
            </TableCell>
            <TableCell className="text-xs font-medium capitalize text-foreground">
              {log.sensitivity}
            </TableCell>
            <TableCell className="font-mono text-xs text-muted-foreground">
              {log.ipAddress ?? '—'}
            </TableCell>
          </TableRow>
        ))}
      </DataTablePanel>
    </div>
  );
}
