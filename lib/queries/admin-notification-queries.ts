'use client';

import { useCallback, useEffect, useRef, useReducer, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createSupabaseBrowserClient } from '@/lib/supabase/client';
import type { AdminNotification, AdminNotificationsResult } from '@/lib/types/admin';

export const ADMIN_NOTIFICATIONS_KEY = ['admin', 'notifications'] as const;

export type AdminNotificationCategory = 'orders' | 'deposits' | 'support' | 'inventory';

export interface AdminNotificationPreferences {
  desktopEnabled: boolean;
  soundEnabled: boolean;
  categories: Record<AdminNotificationCategory, boolean>;
}

export type AdminNotificationPreferencesPatch = {
  desktopEnabled?: boolean;
  soundEnabled?: boolean;
  categories?: Partial<Record<AdminNotificationCategory, boolean>>;
};

const PREFS_KEY = 'sv-admin-notification-prefs-v1';
const SHOWN_KEY = 'sv-admin-notification-shown-v1';

export const DEFAULT_ADMIN_NOTIFICATION_PREFERENCES: AdminNotificationPreferences = {
  desktopEnabled: true,
  soundEnabled: true,
  categories: { orders: true, deposits: true, support: true, inventory: true },
};

export function categoryForEvent(eventType: string): AdminNotificationCategory {
  if (eventType.startsWith('deposit.')) return 'deposits';
  if (eventType.startsWith('support.')) return 'support';
  if (eventType.startsWith('inventory.') || eventType.startsWith('integration.')) {
    return 'inventory';
  }
  return 'orders';
}

export function mapAdminNotificationRow(row: Record<string, unknown>): AdminNotification {
  return {
    id: row.id as string,
    eventType: row.event_type as string,
    title: row.title as string,
    message: (row.message as string) ?? '',
    severity: (row.severity as AdminNotification['severity']) ?? 'info',
    recordType: (row.record_type as string | null) ?? null,
    recordId: (row.record_id as string | null) ?? null,
    href: row.href as string,
    readAt: (row.read_at as string | null) ?? null,
    createdAt: row.created_at as string,
  };
}

/* ------------------------------------------------------------------------- */
/* Preferences (per browser/device, never in the database)                    */
/* ------------------------------------------------------------------------- */

let preferencesCache: AdminNotificationPreferences | null = null;
const preferenceListeners = new Set<() => void>();

function readPreferences(): AdminNotificationPreferences {
  if (typeof window === 'undefined') return DEFAULT_ADMIN_NOTIFICATION_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_ADMIN_NOTIFICATION_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<AdminNotificationPreferences>;
    return {
      desktopEnabled:
        typeof parsed.desktopEnabled === 'boolean'
          ? parsed.desktopEnabled
          : DEFAULT_ADMIN_NOTIFICATION_PREFERENCES.desktopEnabled,
      soundEnabled:
        typeof parsed.soundEnabled === 'boolean'
          ? parsed.soundEnabled
          : DEFAULT_ADMIN_NOTIFICATION_PREFERENCES.soundEnabled,
      categories: {
        ...DEFAULT_ADMIN_NOTIFICATION_PREFERENCES.categories,
        ...(parsed.categories ?? {}),
      },
    };
  } catch {
    return DEFAULT_ADMIN_NOTIFICATION_PREFERENCES;
  }
}

const SERVER_PREFERENCES = DEFAULT_ADMIN_NOTIFICATION_PREFERENCES;

function getPreferencesSnapshot(): AdminNotificationPreferences {
  preferencesCache ??= readPreferences();
  return preferencesCache;
}

function subscribePreferences(listener: () => void): () => void {
  preferenceListeners.add(listener);
  return () => preferenceListeners.delete(listener);
}

export function useAdminNotificationPreferences() {
  const preferences = useSyncExternalStore(
    subscribePreferences,
    getPreferencesSnapshot,
    () => SERVER_PREFERENCES
  );

  const update = useCallback((patch: AdminNotificationPreferencesPatch) => {
    const prev = getPreferencesSnapshot();
    const next: AdminNotificationPreferences = {
      ...prev,
      ...patch,
      categories: { ...prev.categories, ...(patch.categories ?? {}) },
    };
    preferencesCache = next;
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // Storage unavailable: preferences still apply for this session.
    }
    for (const listener of preferenceListeners) listener();
  }, []);

  return { preferences, update };
}

/* ------------------------------------------------------------------------- */
/* Browser permission + desktop notifications                                 */
/* ------------------------------------------------------------------------- */

export type NotificationPermissionState = 'unsupported' | 'default' | 'granted' | 'denied';

export function getNotificationPermission(): NotificationPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission as NotificationPermissionState;
}

/** Must only be called from an explicit Owner click. */
export async function requestNotificationPermission(): Promise<NotificationPermissionState> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  try {
    return (await Notification.requestPermission()) as NotificationPermissionState;
  } catch {
    return getNotificationPermission();
  }
}

function subscribePermission(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener('focus', listener);
  document.addEventListener('visibilitychange', listener);
  return () => {
    window.removeEventListener('focus', listener);
    document.removeEventListener('visibilitychange', listener);
  };
}

export function useNotificationPermission() {
  const [, forceRender] = useReducer((value: number) => value + 1, 0);
  const permission = useSyncExternalStore(
    subscribePermission,
    getNotificationPermission,
    () => 'unsupported' as NotificationPermissionState
  );

  const request = useCallback(async () => {
    const result = await requestNotificationPermission();
    forceRender();
    return result;
  }, []);

  return { permission, request };
}

/* ------------------------------------------------------------------------- */
/* Desktop notification delivery                                             */
/* ------------------------------------------------------------------------- */

export interface DesktopDeliveryResult {
  shown: boolean;
  /** 'permission' | 'duplicate' | 'unsupported' | 'delivery_failed' | message */
  reason?: string;
  /** 'service_worker' or 'window' when shown. */
  channel?: 'service_worker' | 'window';
}

function readShownMap(): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(SHOWN_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, number>) : {};
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    for (const key of Object.keys(map)) {
      if (map[key] < cutoff) delete map[key];
    }
    return map;
  } catch {
    return {};
  }
}

function writeShownMap(map: Record<string, number>): void {
  try {
    window.localStorage.setItem(SHOWN_KEY, JSON.stringify(map));
  } catch {
    // Storage unavailable: dedupe falls back to in-memory per tab.
  }
}

let serviceWorkerRegistration: ServiceWorkerRegistration | null | undefined;

async function getServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  if (serviceWorkerRegistration !== undefined) return serviceWorkerRegistration;
  try {
    const existing = await navigator.serviceWorker.getRegistration('/');
    const registration = existing ?? (await navigator.serviceWorker.register('/sw.js'));
    // showNotification needs an active worker; never hang if activation fails.
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
    serviceWorkerRegistration = registration;
    return registration;
  } catch (error) {
    console.warn('[admin-notifications] service worker unavailable, using window fallback', error);
    serviceWorkerRegistration = null;
    return null;
  }
}

/** Shows the native alert. Returns success only when the browser accepted it. */
async function showNativeNotification(
  notification: AdminNotification,
  onOpen: (href: string) => void
): Promise<DesktopDeliveryResult> {
  if (getNotificationPermission() !== 'granted') {
    return { shown: false, reason: 'permission' };
  }

  const options: NotificationOptions = {
    body: notification.message,
    tag: `admin-notification-${notification.id}`,
    data: { href: notification.href },
  };

  // Service worker notifications survive page focus changes and support a
  // proper click handler; the window constructor is the safe fallback.
  const registration = await getServiceWorkerRegistration();
  if (registration) {
    try {
      await registration.showNotification(notification.title, options);
      return { shown: true, channel: 'service_worker' };
    } catch (error) {
      console.warn('[admin-notifications] showNotification failed, retrying in-window', error);
    }
  }

  try {
    const native = new Notification(notification.title, options);
    native.onclick = () => {
      window.focus();
      onOpen(notification.href);
      native.close();
    };
    return { shown: true, channel: 'window' };
  } catch (error) {
    console.warn('[admin-notifications] Notification constructor failed', error);
    return {
      shown: false,
      reason: error instanceof Error ? error.message : 'delivery_failed',
    };
  }
}

/**
 * Delivers one desktop alert at most once per browser/device. The dedupe key
 * is written only AFTER the browser accepted the notification, so a failed
 * attempt is retried instead of being lost.
 */
export async function deliverDesktopNotification(
  notification: AdminNotification,
  onOpen: (href: string) => void
): Promise<DesktopDeliveryResult> {
  if (typeof window === 'undefined') return { shown: false, reason: 'unsupported' };
  if (getNotificationPermission() !== 'granted') {
    return { shown: false, reason: 'permission' };
  }

  const attempt = async (): Promise<DesktopDeliveryResult> => {
    if (readShownMap()[notification.id]) {
      return { shown: false, reason: 'duplicate' };
    }
    const result = await showNativeNotification(notification, onOpen);
    if (result.shown) {
      const map = readShownMap();
      map[notification.id] = Date.now();
      writeShownMap(map);
    }
    return result;
  };

  // Web Locks serializes tabs so two tabs cannot both alert for one event.
  if ('locks' in navigator && navigator.locks) {
    try {
      return await navigator.locks.request(`sv-admin-notification-${notification.id}`, attempt);
    } catch {
      return attempt();
    }
  }
  return attempt();
}

/** Explicit Owner-triggered test alert (never deduplicated). */
export async function sendTestDesktopNotification(
  onOpen: (href: string) => void
): Promise<DesktopDeliveryResult> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { shown: false, reason: 'unsupported' };
  }
  if (getNotificationPermission() !== 'granted') {
    return { shown: false, reason: 'permission' };
  }
  const now = new Date().toISOString();
  return showNativeNotification(
    {
      id: `test-${Date.now()}`,
      eventType: 'test.desktop',
      title: 'Social Vault Admin test notification',
      message: 'Desktop notifications are working. Click to focus the Admin panel.',
      severity: 'info',
      recordType: null,
      recordId: null,
      href: '/notifications',
      readAt: null,
      createdAt: now,
    },
    onOpen
  );
}

/**
 * Watches the loaded notification list (Realtime refetch OR polling) and shows
 * one desktop alert for every eligible notification created after mount.
 */
export function useAdminNotificationDesktopAlerts(options: {
  enabled: boolean;
  items: AdminNotification[];
  preferences: AdminNotificationPreferences;
  onOpen: (href: string) => void;
}): void {
  const { enabled, items, preferences, onOpen } = options;
  const startedAtRef = useRef<number | null>(null);
  const handledRef = useRef<Set<string>>(new Set());
  const optionsRef = useRef({ preferences, onOpen });

  useEffect(() => {
    optionsRef.current = { preferences, onOpen };
  }, [preferences, onOpen]);

  useEffect(() => {
    if (!enabled) return;
    const startedAt = (startedAtRef.current ??= Date.now());
    for (const item of items) {
      if (handledRef.current.has(item.id)) continue;
      handledRef.current.add(item.id);

      // Existing unread history must not spam alerts on page load.
      const createdAt = Date.parse(item.createdAt);
      if (!Number.isFinite(createdAt) || createdAt <= startedAt) continue;

      const { preferences: prefs, onOpen: open } = optionsRef.current;
      if (!prefs.desktopEnabled) continue;
      if (!prefs.categories[categoryForEvent(item.eventType)]) continue;

      void deliverDesktopNotification(item, open).then((result) => {
        // A failed attempt is retried on the next refresh instead of being lost.
        if (!result.shown && result.reason !== 'duplicate') {
          handledRef.current.delete(item.id);
        }
      });
      if (prefs.soundEnabled) playNotificationSound();
    }
  }, [enabled, items]);
}

/** Routes clicks coming back from the service worker notification handler. */
export function useNotificationClickNavigation(onNavigate: (href: string) => void): void {
  const navigateRef = useRef(onNavigate);

  useEffect(() => {
    navigateRef.current = onNavigate;
  }, [onNavigate]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const handler = (event: MessageEvent) => {
      const data = event.data as { type?: string; href?: string } | null;
      if (data?.type === 'sv-admin-notification-click' && data.href) {
        navigateRef.current(data.href);
      }
    };
    navigator.serviceWorker.addEventListener('message', handler);
    return () => navigator.serviceWorker.removeEventListener('message', handler);
  }, []);
}

let audioContext: AudioContext | null = null;

export function playNotificationSound(): void {
  try {
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audioContext ??= new Ctx();
    const ctx = audioContext;
    if (ctx.state === 'suspended') void ctx.resume();
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(880, ctx.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.start();
    oscillator.stop(ctx.currentTime + 0.26);
  } catch {
    // Sound is a nicety; never surface an error.
  }
}

/* ------------------------------------------------------------------------- */
/* Data access                                                                */
/* ------------------------------------------------------------------------- */

export async function fetchAdminNotifications(
  limit = 20,
  offset = 0
): Promise<AdminNotificationsResult> {
  const response = await fetch(`/api/admin/notifications?limit=${limit}&offset=${offset}`, {
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('Could not load notifications.');
  return (await response.json()) as AdminNotificationsResult;
}

export async function markAdminNotificationsRead(id?: string): Promise<void> {
  const response = await fetch('/api/admin/notifications', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(id ? { id } : { all: true }),
  });
  if (!response.ok) throw new Error('Could not update notifications.');
}

export function useAdminNotifications(limit = 20, enabled = true) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [...ADMIN_NOTIFICATIONS_KEY, 'list', limit],
    queryFn: () => fetchAdminNotifications(limit, 0),
    enabled,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  });

  const markRead = useCallback(
    async (id?: string) => {
      await markAdminNotificationsRead(id);
      await queryClient.invalidateQueries({ queryKey: ADMIN_NOTIFICATIONS_KEY });
    },
    [queryClient]
  );

  return { ...query, markRead };
}

/** Subscribes to new Admin notifications; unsubscribes on logout/unmount. */
export function useAdminNotificationRealtime(
  enabled: boolean,
  onInsert: (notification: AdminNotification) => void
): void {
  const onInsertRef = useRef(onInsert);

  useEffect(() => {
    onInsertRef.current = onInsert;
  }, [onInsert]);

  useEffect(() => {
    if (!enabled) return;
    const supabase = createSupabaseBrowserClient();
    const channel = supabase
      .channel('admin-notifications')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'admin_notifications' },
        (payload) => {
          onInsertRef.current(mapAdminNotificationRow(payload.new as Record<string, unknown>));
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [enabled]);
}
