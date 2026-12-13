'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowRight,
  Coins,
  Package,
  RefreshCw,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  BackendNoticeLine,
  MetricGrid,
  PageHeader,
  SegmentedFilter,
} from '@/components/admin/shared';
import { AnalyticsTrendChart } from '@/components/admin/analytics-trend-chart';
import { formatUsdCents } from '@/lib/format/currency';
import {
  ANALYTICS_RANGE_OPTIONS,
  defaultCustomRange,
  resolveAnalyticsRange,
  type AnalyticsRangePreset,
} from '@/lib/format/analytics-range';
import { useOverviewQuery } from '@/lib/queries/admin-queries';
import { useWorkspaceStore } from '@/lib/store/workspace-store';

const ACTIVITY_LABELS: Record<string, string> = {
  crypto_deposit: 'Crypto deposit credited',
  order_purchase: 'Order purchase',
  dispute_refund: 'Dispute refund',
  owner_adjustment: 'Owner wallet adjustment',
};

function dateRangeLabel(from: string, to: string): string {
  const fmt = (v: string) =>
    new Date(v).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  return `${fmt(from)} – ${fmt(to)}`;
}

export function OverviewView() {
  const [preset, setPreset] = useState<AnalyticsRangePreset>('30d');
  const initialCustom = useMemo(() => defaultCustomRange(), []);
  const [customFrom, setCustomFrom] = useState(initialCustom.from);
  const [customTo, setCustomTo] = useState(initialCustom.to);

  const range = useMemo(
    () => resolveAnalyticsRange(preset, customFrom, customTo),
    [preset, customFrom, customTo]
  );

  const { data, isPending, isError } = useOverviewQuery(range);
  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const loading = isPending || previewSkeletons;
  const isConnected = data?.meta.backendStatus === 'connected';

  const analytics = data?.analytics ?? null;
  const rangeMetrics = analytics?.rangeMetrics;
  const snapshot = analytics?.snapshotMetrics;

  const metrics = [
    {
      label: 'Total Revenue',
      value: formatUsdCents(rangeMetrics?.revenueUsdCents ?? 0),
      context: `${rangeMetrics?.paidOrdersCount ?? 0} paid orders · deposits excluded`,
    },
    {
      label: 'Total Orders',
      value: String(rangeMetrics?.ordersCount ?? 0),
      context: `${rangeMetrics?.deliveredOrdersCount ?? 0} delivered in range`,
    },
    {
      label: 'Total Customers',
      value: String(snapshot?.totalCustomers ?? 0),
      context: `${snapshot?.newCustomersCount ?? 0} new in range`,
    },
    {
      label: 'Pending Deposits',
      value: String(snapshot?.pendingDepositsCount ?? 0),
      context: `${formatUsdCents(snapshot?.pendingDepositsUsdCents ?? 0)} awaiting review · not revenue`,
    },
    {
      label: 'Pending Orders',
      value: String(snapshot?.pendingOrdersCount ?? 0),
      context: 'Awaiting delivery',
    },
    {
      label: 'Total Wallet Liability',
      value: formatUsdCents(snapshot?.walletLiabilityUsdCents ?? 0),
      context: 'Sum of actual buyer wallet balances',
    },
    {
      label: 'Available Product Stock',
      value: String(snapshot?.availableStockUnits ?? 0),
      context: `${snapshot?.outOfStockProductsCount ?? 0} listings out of stock`,
    },
    {
      label: 'Low-Stock Products',
      value: String(snapshot?.lowStockProductsCount ?? 0),
      context: 'At or below the low-stock threshold',
    },
    {
      label: 'Failed Deliveries',
      value: String(rangeMetrics?.failedDeliveriesCount ?? 0),
      context: `${snapshot?.failedJobsCount ?? 0} failed fulfillment jobs in range`,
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
      href: '/products',
      cta: 'Inspect Products',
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
        'No recent audit events recorded. Deposit approvals, fulfillment events, and settings updates will stream here.',
    },
  ];

  const pendingJobsCount = data?.pendingFulfillmentJobsCount;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Owner Dashboard"
        description="Single-owner operational overview for Social Vault. Monitor revenue, customers, wallets, inventory, deposits, and fulfillment from one place."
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
            ? 'Live marketplace data is up to date.'
            : 'Live marketplace data is loading or temporarily unavailable.'
        }
      />

      {/* Date range controls */}
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-foreground">Reporting period</h2>
          <p className="text-xs text-muted-foreground">
            {analytics
              ? dateRangeLabel(analytics.range.from, analytics.range.to)
              : 'Loading the selected period…'}
            {analytics ? ` · times shown in ${analytics.range.timezone}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedFilter
            ariaLabel="Filter dashboard by date range"
            options={ANALYTICS_RANGE_OPTIONS}
            value={preset}
            onChange={setPreset}
          />
          {preset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="date"
                aria-label="From date"
                value={customFrom}
                max={customTo}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="h-8 w-36 text-xs"
              />
              <span className="text-xs text-muted-foreground">to</span>
              <Input
                type="date"
                aria-label="To date"
                value={customTo}
                min={customFrom}
                onChange={(e) => setCustomTo(e.target.value)}
                className="h-8 w-36 text-xs"
              />
            </div>
          )}
        </div>
      </div>

      {isError && (
        <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">
          Dashboard analytics could not be loaded. Check the selected date range and try again.
        </div>
      )}

      <MetricGrid items={metrics} isLoading={loading} />

      <AnalyticsTrendChart points={analytics?.dailySeries ?? []} />

      {/* Product performance */}
      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Product Sales Performance</h2>
            <p className="text-xs text-muted-foreground">
              Units and revenue from paid orders in the selected period.
            </p>
          </div>
          <Link
            href="/products"
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            Products <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
        {loading ? (
          <div className="space-y-2 p-5">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        ) : (analytics?.productPerformance ?? []).length === 0 ? (
          <p className="px-5 py-10 text-center text-xs text-muted-foreground">
            No product sales in this period. Performance appears once paid orders exist.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-5 py-2.5">Product</th>
                  <th className="px-5 py-2.5 text-right">Units Sold</th>
                  <th className="px-5 py-2.5 text-right">Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {analytics?.productPerformance.map((p) => (
                  <tr key={p.productId}>
                    <td className="px-5 py-3 text-foreground">{p.title}</td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums text-muted-foreground">
                      {p.unitsSold}
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums text-foreground">
                      {formatUsdCents(p.revenueUsdCents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Recent orders & activity */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <h2 className="text-sm font-semibold text-foreground">Recent Orders</h2>
            <Link
              href="/orders"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              All orders <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {loading ? (
            <div className="space-y-2 p-5">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          ) : (analytics?.recentOrders ?? []).length === 0 ? (
            <p className="px-5 py-10 text-center text-xs text-muted-foreground">
              No orders yet. New orders appear here with buyer, amount, and delivery status.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {analytics?.recentOrders.map((order) => (
                <li
                  key={order.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">
                      {order.reference} · {order.buyerEmail}
                    </p>
                    <p className="text-muted-foreground">
                      {new Date(order.createdAt).toLocaleString()} ·{' '}
                      {order.fulfillmentStatus.replace(/_/g, ' ')}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono tabular-nums text-foreground">
                    {formatUsdCents(order.totalUsdCents)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="overflow-hidden rounded-xl border border-border bg-card">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <h2 className="text-sm font-semibold text-foreground">Recent Wallet Activity</h2>
            <Link
              href="/wallets"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Wallet ledger <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {loading ? (
            <div className="space-y-2 p-5">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
            </div>
          ) : (analytics?.recentActivity ?? []).length === 0 ? (
            <p className="px-5 py-10 text-center text-xs text-muted-foreground">
              No wallet activity yet. Deposits, purchases, refunds, and adjustments appear here.
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {analytics?.recentActivity.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Activity className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-foreground">
                        {ACTIVITY_LABELS[entry.type] ?? entry.type.replace(/_/g, ' ')} ·{' '}
                        {entry.buyerEmail}
                      </p>
                      <p className="truncate text-muted-foreground">
                        {entry.note || '—'} · {new Date(entry.createdAt).toLocaleString()}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 font-mono tabular-nums ${
                      entry.amountUsdCents >= 0 ? 'text-primary' : 'text-foreground'
                    }`}
                  >
                    {entry.amountUsdCents >= 0 ? '+' : '−'}
                    {formatUsdCents(Math.abs(entry.amountUsdCents))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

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
                    <Icon className="h-4 w-4 shrink-0 text-primary" />
                    <h2 className="text-sm font-semibold text-foreground">{queue.title}</h2>
                  </div>
                  <Link
                    href={queue.href}
                    className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-primary hover:underline"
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
                        <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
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
        aria-label="Fulfillment Outbox Operations"
        className="rounded-xl border border-border bg-card p-5"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <RefreshCw className="h-4 w-4 shrink-0 text-primary" />
              <h2 className="text-sm font-semibold text-foreground">
                Fulfillment Outbox Operations
              </h2>
            </div>
            <p className="max-w-2xl text-xs text-muted-foreground">
              {loading
                ? 'Checking durable fulfillment queue status…'
                : isConnected
                  ? pendingJobsCount && pendingJobsCount > 0
                    ? `${pendingJobsCount} fulfillment job${pendingJobsCount === 1 ? '' : 's'} currently pending or retrying XLSX generation. Run a manual sweep from Orders & Fulfillment.`
                    : 'All queued order and replacement fulfillment jobs are up to date.'
                  : 'Fulfillment activity is temporarily unavailable. Please refresh in a moment.'}
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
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
          </div>
        </div>
      </section>
    </div>
  );
}
