'use client';

import * as React from 'react';
import { Download, RefreshCw, ShoppingBag } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { TableCell, TableRow } from '@/components/ui/table';
import {
  BackendNoticeLine,
  DataTablePanel,
  PageHeader,
  SearchInput,
  SegmentedFilter,
} from '@/components/admin/shared';
import {
  useOrderDeliveryUrlMutation,
  useOrdersQuery,
  useRunFulfillmentSweepMutation,
} from '@/lib/queries/admin-queries';
import { formatUsdCents } from '@/lib/format/currency';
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
  { key: 'actions', label: 'Actions', align: 'right' as const },
];

export function OrdersView() {
  const [search, setSearch] = React.useState('');
  const [status, setStatus] = React.useState<OrderFulfillmentStatus | 'all'>('all');

  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const { data, isPending } = useOrdersQuery({ search, status });
  const sweepMutation = useRunFulfillmentSweepMutation();
  const deliveryUrlMutation = useOrderDeliveryUrlMutation();

  const isConnected = data?.meta.backendStatus === 'connected';

  const handleRunSweep = async (orderId?: string) => {
    const res = await sweepMutation.mutateAsync(orderId);
    if (res.ok) {
      toast.success(
        `Fulfillment sweep complete (${res.data.completed}/${res.data.claimed} delivered)`,
        {
          description: res.data.message,
        }
      );
    } else if (res.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Live data is unavailable', { description: res.message });
    } else {
      toast.error('Fulfillment sweep failed', { description: res.message });
    }
  };

  const handleDownloadXlsx = async (orderId: string) => {
    const res = await deliveryUrlMutation.mutateAsync(orderId);
    if (res.ok) {
      const link = document.createElement('a');
      link.href = res.data.signedUrl;
      link.download = res.data.fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      toast.success(`Signed download issued (${res.data.fileName})`);
    } else {
      toast.error('Download unavailable', { description: res.message });
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Orders & Fulfillment"
        description="Track USD wallet purchases, Google Sheets inventory allocations, durable outbox fulfillment, and private XLSX delivery files across Social Vault."
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9"
            disabled={sweepMutation.isPending}
            onClick={() => handleRunSweep()}
          >
            <RefreshCw className="h-4 w-4" />
            <span>{sweepMutation.isPending ? 'Running Sweep…' : 'Run Fulfillment Sweep'}</span>
          </Button>
        }
      />

      <BackendNoticeLine
        connected={isConnected}
        text="Order execution, lease-based XLSX delivery, and private Storage file signing run exclusively server-side."
      />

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
        emptyDescription="Buyer purchases paid via USD wallet balances will appear here with fulfillment state, warranty timestamps, and private delivery file references."
      >
        {data?.items.map((order) => (
          <TableRow key={order.id}>
            <TableCell className="font-mono text-xs font-medium text-foreground">
              {order.reference}
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">{order.buyerEmail}</TableCell>
            <TableCell className="text-sm text-foreground">{order.productTitle}</TableCell>
            <TableCell className="text-right font-mono text-xs tabular-nums">
              {order.quantity}
            </TableCell>
            <TableCell className="text-right font-mono text-xs font-medium tabular-nums">
              {formatUsdCents(order.totalUsdCents)}
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">
              {order.hasPrivateDeliveryFile ? 'Private XLSX Ready' : 'Pending'}
            </TableCell>
            <TableCell className="text-xs font-medium capitalize text-foreground">
              {order.fulfillmentStatus}
            </TableCell>
            <TableCell className="font-mono text-xs text-muted-foreground">
              {new Date(order.createdAt).toLocaleDateString()}
            </TableCell>
            <TableCell className="text-right">
              <div className="inline-flex items-center gap-1.5">
                {(order.fulfillmentStatus === 'pending' ||
                  (order.fulfillmentStatus === 'replaced' && !order.hasPrivateDeliveryFile)) && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    disabled={sweepMutation.isPending}
                    onClick={() => handleRunSweep(order.id)}
                  >
                    Fulfill
                  </Button>
                )}
                {order.hasPrivateDeliveryFile && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs"
                    disabled={deliveryUrlMutation.isPending}
                    onClick={() => handleDownloadXlsx(order.id)}
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>XLSX</span>
                  </Button>
                )}
              </div>
            </TableCell>
          </TableRow>
        ))}
      </DataTablePanel>
    </div>
  );
}
