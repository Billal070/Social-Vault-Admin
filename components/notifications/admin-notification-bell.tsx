'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Bell, CheckCheck, Info, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { AdminNotification } from '@/lib/types/admin';
import {
  ADMIN_NOTIFICATIONS_KEY,
  useAdminNotificationDesktopAlerts,
  useAdminNotificationPreferences,
  useAdminNotificationRealtime,
  useAdminNotifications,
  useNotificationClickNavigation,
} from '@/lib/queries/admin-notification-queries';

function SeverityIcon({ severity }: { severity: AdminNotification['severity'] }) {
  if (severity === 'critical') {
    return <XCircle className="h-3.5 w-3.5 text-destructive" />;
  }
  if (severity === 'warning') {
    return <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />;
  }
  return <Info className="h-3.5 w-3.5 text-primary" />;
}

export function AdminNotificationBell({ configured }: { configured: boolean }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [open, setOpen] = React.useState(false);
  const [limit, setLimit] = React.useState(15);
  const containerRef = React.useRef<HTMLDivElement>(null);

  const { preferences } = useAdminNotificationPreferences();
  const { data, isPending, markRead } = useAdminNotifications(limit, configured);

  const items = data?.items ?? [];
  const unreadCount = data?.unreadCount ?? 0;

  const handleNavigate = React.useCallback(
    (href: string) => {
      router.push(href);
    },
    [router]
  );

  // Desktop alerts are driven by the loaded list, so Realtime and polling both
  // produce native notifications exactly once per event.
  useAdminNotificationDesktopAlerts({
    enabled: configured,
    items,
    preferences,
    onOpen: handleNavigate,
  });
  useNotificationClickNavigation(handleNavigate);

  useAdminNotificationRealtime(configured, () => {
    void queryClient.invalidateQueries({ queryKey: ADMIN_NOTIFICATIONS_KEY });
  });

  React.useEffect(() => {
    const onClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const handleOpenNotification = async (notification: AdminNotification) => {
    setOpen(false);
    if (!notification.readAt) {
      await markRead(notification.id).catch(() => undefined);
    }
    router.push(notification.href);
  };

  return (
    <div className="relative" ref={containerRef}>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="relative h-8 w-8"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground tabular-nums">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </Button>

      {open && (
        <div className="absolute right-0 top-10 z-50 w-[min(92vw,380px)] overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-lg">
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
            <p className="text-sm font-semibold text-foreground">Notifications</p>
            <button
              type="button"
              disabled={unreadCount === 0}
              onClick={() => void markRead().catch(() => undefined)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline disabled:opacity-40 disabled:no-underline cursor-pointer"
            >
              <CheckCheck className="h-3 w-3" />
              Mark all as read
            </button>
          </div>

          <div className="max-h-[60vh] overflow-y-auto">
            {isPending ? (
              <p className="px-4 py-8 text-center text-xs text-muted-foreground">
                Loading notifications…
              </p>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center gap-1 px-4 py-10 text-center">
                <Bell className="h-7 w-7 text-muted-foreground" />
                <p className="text-sm font-medium text-foreground">No notifications yet.</p>
                <p className="text-[11px] text-muted-foreground">
                  New orders, deposits and support activity will appear here.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-border">
                {items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => void handleOpenNotification(item)}
                      className={cn(
                        'flex w-full flex-col gap-0.5 px-4 py-3 text-left transition-colors hover:bg-secondary/60 cursor-pointer',
                        item.readAt ? 'opacity-70' : 'bg-secondary/30'
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <SeverityIcon severity={item.severity} />
                        {!item.readAt && (
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary"
                            aria-label="Unread"
                          />
                        )}
                        <span className="truncate text-xs font-semibold text-foreground">
                          {item.title}
                        </span>
                        <span className="ml-auto shrink-0 text-[10px] text-muted-foreground tabular-nums">
                          {new Date(item.createdAt).toLocaleDateString()}
                        </span>
                      </span>
                      {item.message && (
                        <span className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                          {item.message}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-border px-4 py-2.5">
            <Link
              href="/notifications"
              onClick={() => setOpen(false)}
              className="text-[11px] font-semibold text-primary hover:underline"
            >
              View all notifications
            </Link>
            {(data?.nextOffset ?? null) !== null && (
              <button
                type="button"
                onClick={() => setLimit((value) => value + 15)}
                className="text-[11px] font-semibold text-muted-foreground hover:text-foreground cursor-pointer"
              >
                Load more
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
