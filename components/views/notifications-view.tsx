'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Bell, CheckCheck, Info, Monitor, Volume2, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { PageHeader } from '@/components/admin/shared';
import { cn } from '@/lib/utils';
import type { AdminNotification } from '@/lib/types/admin';
import {
  playNotificationSound,
  sendTestDesktopNotification,
  useAdminNotificationPreferences,
  useAdminNotifications,
  useNotificationPermission,
  type AdminNotificationCategory,
  type NotificationPermissionState,
} from '@/lib/queries/admin-notification-queries';

const CATEGORY_LABELS: { key: AdminNotificationCategory; label: string; hint: string }[] = [
  { key: 'orders', label: 'Orders & Fulfillment', hint: 'New orders, flags, fulfillment failures' },
  { key: 'deposits', label: 'Deposits & Wallet', hint: 'New deposits, flags, cancellations' },
  { key: 'support', label: 'Support', hint: 'New tickets, buyer messages, escalations' },
  { key: 'inventory', label: 'Inventory & Integrations', hint: 'Low stock, out of stock, Sheets errors' },
];

const PERMISSION_LABEL: Record<NotificationPermissionState, string> = {
  unsupported: 'Not supported by this browser',
  default: 'Not requested yet',
  granted: 'Granted',
  denied: 'Blocked by the browser',
};

const PERMISSION_STYLE: Record<NotificationPermissionState, string> = {
  unsupported: 'border-border bg-muted text-muted-foreground',
  default: 'border-border bg-muted text-muted-foreground',
  granted: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
  denied: 'border-destructive/40 bg-destructive/10 text-destructive',
};

function SeverityIcon({ severity }: { severity: AdminNotification['severity'] }) {
  if (severity === 'critical') return <XCircle className="h-4 w-4 text-destructive" />;
  if (severity === 'warning') {
    return <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />;
  }
  return <Info className="h-4 w-4 text-primary" />;
}

export function NotificationsView() {
  const router = useRouter();
  const [limit, setLimit] = React.useState(20);

  const { preferences, update } = useAdminNotificationPreferences();
  const { permission, request } = useNotificationPermission();
  const { data, isPending, markRead } = useAdminNotifications(limit, true);
  const [testBusy, setTestBusy] = React.useState(false);

  const items = data?.items ?? [];
  const unreadCount = data?.unreadCount ?? 0;

  const handleTest = async () => {
    setTestBusy(true);
    const result = await sendTestDesktopNotification((href) => router.push(href));
    setTestBusy(false);
    if (result.shown) {
      toast.success(
        `Test desktop notification sent via ${
          result.channel === 'service_worker' ? 'service worker' : 'browser API'
        }`
      );
    } else if (result.reason === 'permission') {
      toast.error('Permission is not granted yet', {
        description: 'Click "Enable Desktop Notifications" first and allow it in the browser.',
      });
    } else if (result.reason === 'unsupported') {
      toast.error('This browser does not support desktop notifications.');
    } else {
      toast.error('The browser did not display the test notification', {
        description: result.reason,
      });
    }
  };

  const handleEnable = async () => {
    const result = await request();
    if (result === 'granted') {
      update({ desktopEnabled: true });
      playNotificationSound();
      toast.success('Desktop notifications enabled');
    } else if (result === 'denied') {
      toast.error('Desktop notifications were blocked by the browser.');
    }
  };

  const handleOpen = async (item: AdminNotification) => {
    if (!item.readAt) await markRead(item.id).catch(() => undefined);
    router.push(item.href);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        description="Owner alerts for orders, deposits, support and fulfillment events, plus desktop notification preferences for this browser."
        showSkeletonToggle={false}
        actions={
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9"
            disabled={unreadCount === 0}
            onClick={() => void markRead().catch(() => undefined)}
          >
            <CheckCheck className="h-4 w-4" />
            Mark all as read ({unreadCount})
          </Button>
        }
      />

      <section className="rounded-xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-display text-base font-semibold text-foreground">
              <Monitor className="h-4 w-4 text-muted-foreground" />
              Desktop Notifications
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Native alerts while you are signed into Admin, even when the tab is in the
              background. Permission is controlled by this browser and device.
            </p>
          </div>
          <span
            className={cn(
              'rounded-md border px-2 py-0.5 text-[11px] font-semibold',
              PERMISSION_STYLE[permission]
            )}
          >
            {PERMISSION_LABEL[permission]}
          </span>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button
            type="button"
            size="sm"
            onClick={() => void handleEnable()}
            disabled={
              permission === 'unsupported' ||
              permission === 'granted' ||
              permission === 'denied'
            }
          >
            <Bell className="h-3.5 w-3.5" />
            {permission === 'granted' ? 'Desktop notifications allowed' : 'Enable Desktop Notifications'}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={permission !== 'granted' || testBusy}
            onClick={() => void handleTest()}
          >
            {testBusy ? 'Sending…' : 'Send Test Desktop Notification'}
          </Button>
          {permission === 'denied' && (
            <p className="flex items-start gap-1.5 text-[11px] text-destructive">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Blocked. Open your browser site settings (lock icon in the address bar) and
              allow notifications for this site, then reload.
            </p>
          )}
        </div>

        <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3.5 py-2.5">
            <div>
              <div className="text-xs font-medium text-foreground">Desktop alerts</div>
              <div className="text-[11px] text-muted-foreground">
                Only works when the browser permission is granted.
              </div>
            </div>
            <Switch
              aria-label="Desktop alerts"
              checked={preferences.desktopEnabled}
              onCheckedChange={(checked) => update({ desktopEnabled: checked })}
            />
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3.5 py-2.5">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Volume2 className="h-3.5 w-3.5 text-muted-foreground" />
                Notification sound
              </div>
              <div className="text-[11px] text-muted-foreground">
                Short chime when a new alert arrives.
              </div>
            </div>
            <Switch
              aria-label="Notification sound"
              checked={preferences.soundEnabled}
              onCheckedChange={(checked) => {
                update({ soundEnabled: checked });
                if (checked) playNotificationSound();
              }}
            />
          </div>
        </div>

        <div className="mt-4 space-y-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Alert categories
          </p>
          {CATEGORY_LABELS.map((category) => (
            <div
              key={category.key}
              className="flex items-center justify-between gap-3 rounded-lg border border-border px-3.5 py-2.5"
            >
              <div>
                <div className="text-xs font-medium text-foreground">{category.label}</div>
                <div className="text-[11px] text-muted-foreground">{category.hint}</div>
              </div>
              <Switch
                aria-label={`${category.label} notifications`}
                checked={preferences.categories[category.key]}
                onCheckedChange={(checked) =>
                  update({ categories: { ...preferences.categories, [category.key]: checked } })
                }
              />
            </div>
          ))}
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-semibold text-foreground">Notification History</h2>
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {unreadCount} unread · {data?.totalCount ?? 0} total
          </span>
        </div>

        {isPending ? (
          <p className="px-5 py-12 text-center text-xs text-muted-foreground">
            Loading notifications…
          </p>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center gap-1 px-5 py-14 text-center">
            <Bell className="h-8 w-8 text-muted-foreground" />
            <p className="mt-2 text-sm font-medium text-foreground">No notifications yet.</p>
            <p className="text-xs text-muted-foreground">
              Important order, deposit, support and fulfillment events will appear here.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((item) => (
              <li key={item.id}>
                <div
                  className={cn(
                    'flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between',
                    item.readAt ? 'opacity-75' : 'bg-secondary/25'
                  )}
                >
                  <button
                    type="button"
                    onClick={() => void handleOpen(item)}
                    className="flex min-w-0 flex-1 flex-col gap-0.5 text-left cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <SeverityIcon severity={item.severity} />
                      {!item.readAt && (
                        <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-label="Unread" />
                      )}
                      <span className="truncate text-sm font-semibold text-foreground">
                        {item.title}
                      </span>
                      <span className="ml-auto shrink-0 text-[10px] text-muted-foreground tabular-nums">
                        {new Date(item.createdAt).toLocaleString()}
                      </span>
                    </span>
                    {item.message && (
                      <span className="text-xs leading-relaxed text-muted-foreground">
                        {item.message}
                      </span>
                    )}
                  </button>
                  {!item.readAt && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 shrink-0 text-[11px]"
                      onClick={() => void markRead(item.id).catch(() => undefined)}
                    >
                      Mark read
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {(data?.nextOffset ?? null) !== null && (
          <div className="flex justify-center border-t border-border py-3">
            <Button type="button" variant="outline" size="sm" onClick={() => setLimit((v) => v + 20)}>
              Load more
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
