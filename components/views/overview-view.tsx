'use client';

import Link from 'next/link';
import {
  ArrowRight,
  Coins,
  KeyRound,
  Package,
  RefreshCw,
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

export function OverviewView() {
  const { data, isPending } = useOverviewQuery();
  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const loading = isPending || previewSkeletons;
  const isConnected = data?.meta.backendStatus === 'connected';

  const metrics = [
    {
      label: 'Gross Revenue (USD)',
      value: formatUsdCents(data?.grossRevenueUsdCents),
      context: isConnected ? 'Verified order volume (USD)' : 'Connect Supabase to load orders',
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
        'No recent audit events recorded. Vault reveals, deposit approvals, and settings updates will stream here.',
    },
  ];

  const pendingJobsCount = data?.pendingFulfillmentJobsCount;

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
        aria-label="Fulfillment Outbox and Vault Operations"
        className="rounded-xl border border-border bg-card p-5"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <RefreshCw className="h-4 w-4 text-primary shrink-0" />
              <h2 className="text-sm font-semibold text-foreground">
                Fulfillment Outbox &amp; Vault Operations
              </h2>
            </div>
            <p className="text-xs text-muted-foreground max-w-2xl">
              {loading
                ? 'Checking durable fulfillment queue status…'
                : isConnected
                  ? pendingJobsCount && pendingJobsCount > 0
                    ? `${pendingJobsCount} fulfillment job${pendingJobsCount === 1 ? '' : 's'} currently pending or retrying XLSX generation. Run a manual sweep from Orders & Fulfillment.`
                    : 'All queued order and replacement fulfillment jobs are up to date.'
                  : 'Connect your Supabase environment to monitor live fulfillment outbox jobs and encrypted vault operations.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="rounded-md border border-border bg-muted/50 px-2.5 py-1 font-mono text-xs tabular-nums text-foreground">
              Pending Jobs:{' '}
              {loading
                ? '…'
                : pendingJobsCount !== null && pendingJobsCount !== undefined
                  ? String(pendingJobsCount)
                  : '—'}
            </span>
            <Button asChild variant="outline" size="sm" className="h-8">
              <Link href="/orders">
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Orders &amp; Fulfillment</span>
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm" className="h-8">
              <Link href="/vault">
                <KeyRound className="h-3.5 w-3.5" />
                <span>Credential Vault</span>
              </Link>
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
