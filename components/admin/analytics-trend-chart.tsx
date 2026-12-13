'use client';

import type { OwnerAnalyticsDailyPoint } from '@/lib/types/admin';
import { formatUsdCents } from '@/lib/format/currency';

const WIDTH = 760;
const HEIGHT = 220;
const PADDING_X = 36;
const PADDING_TOP = 16;
const PADDING_BOTTOM = 28;

/**
 * Dependency-free SVG chart: revenue per day as bars, order count as a line.
 * Both series share the plot but use independent scales.
 */
export function AnalyticsTrendChart({ points }: { points: OwnerAnalyticsDailyPoint[] }) {
  const hasData = points.some((p) => p.revenueUsdCents > 0 || p.ordersCount > 0);

  if (!hasData) {
    return (
      <div className="rounded-xl border border-border bg-card px-6 py-12 text-center">
        <p className="text-sm font-medium text-foreground">No sales activity in this range.</p>
        <p className="mt-1 text-xs text-muted-foreground">
          Revenue and order trends will appear here as soon as orders are placed.
        </p>
      </div>
    );
  }

  const plotWidth = WIDTH - PADDING_X * 2;
  const plotHeight = HEIGHT - PADDING_TOP - PADDING_BOTTOM;
  const maxRevenue = Math.max(1, ...points.map((p) => p.revenueUsdCents));
  const maxOrders = Math.max(1, ...points.map((p) => p.ordersCount));
  const step = plotWidth / Math.max(points.length, 1);
  const barWidth = Math.max(1, Math.min(step * 0.6, 18));

  const x = (index: number) => PADDING_X + step * index + step / 2;
  const yRevenue = (value: number) =>
    PADDING_TOP + plotHeight - (value / maxRevenue) * plotHeight;
  const yOrders = (value: number) =>
    PADDING_TOP + plotHeight - (value / maxOrders) * plotHeight;

  const orderLine = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${x(i).toFixed(1)} ${yOrders(p.ordersCount).toFixed(1)}`)
    .join(' ');

  const labelIndices =
    points.length <= 8
      ? points.map((_, i) => i)
      : [0, Math.floor((points.length - 1) / 3), Math.floor(((points.length - 1) * 2) / 3), points.length - 1];

  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-foreground">Revenue &amp; Order Trend</h2>
        <div className="flex items-center gap-4 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-primary" /> Revenue
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded bg-foreground" /> Orders
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="h-auto w-full"
        role="img"
        aria-label="Daily revenue and order count trend"
      >
        {[0, 0.5, 1].map((fraction) => {
          const y = PADDING_TOP + plotHeight * fraction;
          return (
            <line
              key={fraction}
              x1={PADDING_X}
              x2={WIDTH - PADDING_X}
              y1={y}
              y2={y}
              className="stroke-border"
              strokeDasharray={fraction === 1 ? undefined : '3 4'}
              strokeWidth={1}
            />
          );
        })}

        {points.map((p, i) => (
          <g key={p.date}>
            <rect
              x={x(i) - barWidth / 2}
              y={yRevenue(p.revenueUsdCents)}
              width={barWidth}
              height={Math.max(0, PADDING_TOP + plotHeight - yRevenue(p.revenueUsdCents))}
              rx={1.5}
              className="fill-primary"
            >
              <title>
                {`${new Date(p.date).toLocaleDateString()}: ${formatUsdCents(p.revenueUsdCents)} revenue, ${p.ordersCount} order(s)`}
              </title>
            </rect>
          </g>
        ))}

        <path d={orderLine} fill="none" className="stroke-foreground" strokeWidth={1.5} />

        {labelIndices.map((i) => (
          <text
            key={points[i]?.date ?? i}
            x={x(i)}
            y={HEIGHT - 8}
            textAnchor="middle"
            className="fill-muted-foreground text-[10px]"
          >
            {new Date(points[i].date).toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
            })}
          </text>
        ))}

        <text x={PADDING_X} y={PADDING_TOP - 4} className="fill-muted-foreground text-[10px]">
          {`Max ${formatUsdCents(maxRevenue)} / ${maxOrders} order(s)`}
        </text>
      </svg>
    </div>
  );
}
