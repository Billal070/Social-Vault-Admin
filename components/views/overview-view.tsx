'use client';

import Link from 'next/link';
import {
  ArrowRight,
  Coins,
  KeyRound,
  Package,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  BackendNoticeLine,
  MetricGrid,
  PageHeader,
} from '@/components/admin/shared';
import { formatUsdCents } from '@/lib/format/currency';
import { useOverviewQuery } from '@/lib/queries/admin-queries';
import { useWorkspaceStore } from '@/lib/store/workspace-store';

const INTEGRATION_MODULES = [
  {
    name: 'Supabase Auth (Single Owner)',
    scope: 'Owner session guard and protected admin routes',
    state: 'Awaiting backend',
  },
  {
    name: 'PostgreSQL Catalog & Orders (USD)',
    scope: 'Facebook-first listings, extensible categories, and order records',
    state: 'Adapter ready',
  },
  {
    name: 'Encrypted Credential Vault',
    scope: 'Server-encrypted secrets, protected reveal/export, and audit trail',
    state: 'Adapter ready',
  },
  {
    name: 'Manual Crypto Deposit Verification',
    scope: 'On-chain tx hash review and atomic USD wallet crediting',
    state: 'Adapter ready',
  },
  {
    name: 'Google Sheets & Private Delivery Storage',
    scope: 'Internal inventory sync and private authorized delivery files',
    state: 'Planned binding',
  },
] as const;

export function OverviewView() {
  const { data, isPending } = useOverviewQuery();
  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const loading = isPending || previewSkeletons;
  const isConnected = data?.meta.backendStatus === 'connected';

  const metrics = [
    {
      label: 'Gross Revenue (USD)',
      value: formatUsdCents(data?.grossRevenueUsdCents),
      context: isConnected ? 'Verified order volume (USD)' : 'Awaiting Supabase orders ledger',
    },
    {
      label: 'Pending Crypto Deposits',
      value:
        data?.pendingCryptoDepositsCount !== null &&
        data?.pendingCryptoDepositsCount !== undefined
          ? String(data.pendingCryptoDepositsCount)
          : '—',
      context: 'Manual on-chain verification queue',
    },
    {
      label: 'Available Vault Units',
      value:
        data?.availableVaultUnitsCount !== null &&
        data?.availableVaultUnitsCount !== undefined
          ? String(data.availableVaultUnitsCount)
          : '—',
      context: 'Facebook launch inventory pool',
    },
    {
      label: 'Open Disputes & Tickets',
      value:
        data?.openDisputesAndTicketsCount !== null &&
        data?.openDisputesAndTicketsCount !== undefined
          ? String(data.openDisputesAndTicketsCount)
          : '—',
      context: 'Buyer warranty claims and inquiries',
    },
  ];

  const operationalQueues = [
    {
      title: 'Pending Crypto Deposits',
      href: '/wallets',
      cta: 'Open Wallets & Crypto',
      icon: Coins,
      rows: (data?.pendingDeposits ?? []).map((dep) => ({
        id: dep.id,
        primary: `${dep.buyerEmail} · ${dep.cryptoAsset} (${dep.network})`,
        secondary: formatUsdCents(dep.expectedUsdCents),
      })),
      emptyText:
        'No cryptocurrency top-up requests loaded. Submitted tx hashes awaiting manual USD approval will appear here.',
    },
    {
      title: 'Open Replacement Disputes',
      href: '/disputes',
      cta: 'Review Disputes',
      icon: Scale,
      rows: (data?.openDisputes ?? []).map((d) => ({
        id: d.id,
        primary: `${d.orderReference} · ${d.buyerEmail}`,
        secondary: formatUsdCents(d.amountUsdCents),
      })),
      emptyText:
        'No active warranty claims. Buyer replacement requests linked to delivered orders will queue here.',
    },
    {
      title: 'Low-Stock Catalog Listings',
      href: '/vault',
      cta: 'Inspect Credential Vault',
      icon: Package,
      rows: (data?.lowStockProducts ?? []).map((p) => ({
        id: p.id,
        primary: p.title,
        secondary: `${p.availableStockCount} left`,
      })),
      emptyText:
        'No products currently below replenishment threshold. Low-stock listings will surface here automatically.',
    },
    {
      title: 'Recent Owner Audit Activity',
      href: '/audit',
      cta: 'View Audit Logs',
      icon: ShieldCheck,
      rows: (data?.recentAuditLogs ?? []).slice(0, 5).map((log) => ({
        id: log.id,
        primary: `${log.action} · ${log.targetEntity}`,
        secondary: new Date(log.createdAt).toLocaleDateString(),
      })),
      emptyText:
        'Audit logging activates with Supabase. Vault reveals, deposit approvals, and settings updates will stream here.',
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Owner Dashboard"
        description="Single-owner operational overview for Social Vault. Revenue, inventory, and deposit views connect directly to your Supabase PostgreSQL backend."
        actions={
          <Button asChild size="sm" className="h-9">
            <Link href="/products">
              <Package className="h-4 w-4" />
              <span>Manage Catalog</span>
            </Link>
          </Button>
        }
      />

      <BackendNoticeLine
        connected={isConnected}
        text={
          isConnected
            ? 'Connected to live Social Vault Supabase PostgreSQL API routes.'
            : 'Displaying structured zero-state views only. No fabricated business records or simulated transactions are rendered.'
        }
      />

      <MetricGrid items={metrics} isLoading={loading} />

      <section aria-label="Operational Queues" className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {operationalQueues.map((queue) => {
          const Icon = queue.icon;
          return (
            <div
              key={queue.title}
              className="flex flex-col justify-between rounded-xl border border-border bg-card p-5"
            >
              <div>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 text-primary shrink-0" />
                    <h2 className="text-sm font-semibold text-foreground">{queue.title}</h2>
                  </div>
                  <Link
                    href={queue.href}
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline whitespace-nowrap shrink-0"
                  >
                    <span>{queue.cta}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>

                {loading ? (
                  <div className="mt-4 space-y-2.5">
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-4/5" />
                  </div>
                ) : queue.rows.length > 0 ? (
                  <ul className="mt-4 divide-y divide-border">
                    {queue.rows.map((row) => (
                      <li
                        key={row.id}
                        className="flex items-center justify-between gap-3 py-2 text-xs"
                      >
                        <span className="truncate text-foreground">{row.primary}</span>
                        <span className="font-mono text-muted-foreground shrink-0 tabular-nums">
                          {row.secondary}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
                    {queue.emptyText}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </section>

      <section
        aria-label="Backend Integration Readiness"
        className="rounded-xl border border-border bg-card"
      >
        <div className="flex flex-col gap-1 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-foreground">
              Backend Service Binding Status
            </h2>
            <p className="text-xs text-muted-foreground">
              Frontend UI components read and mutate strictly through the typed AdminDataRepository
              interface.
            </p>
          </div>
          <Button asChild variant="outline" size="sm" className="h-8 self-start sm:self-auto">
            <Link href="/vault">
              <KeyRound className="h-3.5 w-3.5" />
              <span>Open Credential Vault</span>
            </Link>
          </Button>
        </div>

        <div className="divide-y divide-border">
          {INTEGRATION_MODULES.map((item) => (
            <div
              key={item.name}
              className="flex flex-col gap-1 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{item.name}</p>
                <p className="text-xs text-muted-foreground">{item.scope}</p>
              </div>
              <span className="font-mono text-xs text-muted-foreground whitespace-nowrap shrink-0">
                {isConnected ? 'Active' : item.state}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
