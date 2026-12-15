'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import {
  ChevronRight,
  LockKeyhole,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Shield,
  Sun,
  User,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { ADMIN_NAV_SECTIONS, getNavItemByPath } from '@/lib/navigation/nav-config';
import { isSupabasePublicConfigured } from '@/lib/supabase/config';
import { useWorkspaceStore } from '@/lib/store/workspace-store';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { CommandPalette } from '@/components/shell/command-palette';
import { AdminNotificationBell } from '@/components/notifications/admin-notification-bell';

function SidebarBrand({ collapsed }: { collapsed: boolean }) {
  return (
    <Link
      href="/"
      className={cn(
        'flex h-14 items-center border-b border-sidebar-border px-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        collapsed ? 'justify-center px-2' : 'gap-2.5'
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/logo.webp"
        alt=""
        width={32}
        height={32}
        fetchPriority="high"
        decoding="async"
        className="h-8 w-8 shrink-0 rounded-lg object-contain"
      />
      {!collapsed && (
        <span className="font-display text-sm font-semibold tracking-tight text-sidebar-foreground whitespace-nowrap">
          Social Vault Admin
        </span>
      )}
    </Link>
  );
}

function SidebarNavContent({
  collapsed,
  configured,
  onSignOut,
  onNavigate,
}: {
  collapsed: boolean;
  configured: boolean;
  onSignOut: () => void;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();

  const { data: pendingCounts } = useQuery({
    queryKey: ['admin', 'pending-counts'],
    queryFn: async () => {
      const response = await fetch('/api/admin/pending-counts', { cache: 'no-store' });
      if (!response.ok) throw new Error('Pending counts unavailable');
      return (await response.json()) as {
        orders: number;
        deposits: number;
        support: number;
      };
    },
    enabled: configured,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
    retry: 1,
  });

  return (
    <div className="flex h-full flex-col overflow-y-auto py-3 pb-16">
      <nav aria-label="Primary Admin Navigation" className="space-y-5 px-2.5">
        {ADMIN_NAV_SECTIONS.map((section) => (
          <div key={section.title} className="space-y-1">
            {!collapsed && (
              <div className="px-2.5 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground">
                {section.title}
              </div>
            )}
            <ul className="space-y-0.5">
              {section.items.map((item) => {
                const Icon = item.icon;
                const isActive =
                  item.href === '/'
                    ? pathname === '/'
                    : pathname === item.href || pathname.startsWith(`${item.href}/`);
                const badgeCount = item.badgeKey
                  ? (pendingCounts?.[item.badgeKey] ?? 0)
                  : 0;

                const linkElement = (
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={isActive ? 'page' : undefined}
                    className={cn(
                      'flex h-9 items-center rounded-lg text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5',
                      isActive
                        ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                        : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                    {!collapsed && badgeCount > 0 && (
                      <span
                        aria-label={`${badgeCount} pending`}
                        className="ml-auto inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground tabular-nums"
                      >
                        {badgeCount > 99 ? '99+' : badgeCount}
                      </span>
                    )}
                  </Link>
                );

                return (
                  <li key={item.href}>
                    {collapsed ? (
                      <Tooltip>
                        <TooltipTrigger asChild>{linkElement}</TooltipTrigger>
                        <TooltipContent side="right">
                          {item.label}
                          {badgeCount > 0 ? ` · ${badgeCount} pending` : ''}
                        </TooltipContent>
                      </Tooltip>
                    ) : (
                      linkElement
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="mt-5 border-t border-sidebar-border px-2.5 pt-3">
        {configured ? (
          collapsed ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => {
                    onNavigate?.();
                    onSignOut();
                  }}
                  aria-label="Sign Out"
                  className="flex h-9 w-full cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">Sign Out</TooltipContent>
            </Tooltip>
          ) : (
            <button
              type="button"
              onClick={() => {
                onNavigate?.();
                onSignOut();
              }}
              className="flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Sign Out</span>
            </button>
          )
        ) : collapsed ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Link
                href="/login"
                onClick={onNavigate}
                aria-label="Owner Sign-In Preview"
                className="flex h-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <LockKeyhole className="h-4 w-4" />
              </Link>
            </TooltipTrigger>
            <TooltipContent side="right">Owner Sign-In Preview (Dev Only)</TooltipContent>
          </Tooltip>
        ) : (
          <Link
            href="/login"
            onClick={onNavigate}
            className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <LockKeyhole className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Owner Sign-In Preview</span>
          </Link>
        )}
      </div>
    </div>
  );
}

interface OwnerSessionInfo {
  userId: string;
  email: string;
  displayName: string;
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const currentNav = getNavItemByPath(pathname);
  const configured = isSupabasePublicConfigured();

  const [ownerInfo, setOwnerInfo] = React.useState<OwnerSessionInfo | null>(null);

  const sidebarCollapsed = useWorkspaceStore((state) => state.sidebarCollapsed);
  const toggleSidebarCollapsed = useWorkspaceStore((state) => state.toggleSidebarCollapsed);
  const mobileNavOpen = useWorkspaceStore((state) => state.mobileNavOpen);
  const setMobileNavOpen = useWorkspaceStore((state) => state.setMobileNavOpen);
  const setCommandPaletteOpen = useWorkspaceStore((state) => state.setCommandPaletteOpen);
  const theme = useWorkspaceStore((state) => state.theme);
  const toggleTheme = useWorkspaceStore((state) => state.toggleTheme);

  React.useEffect(() => {
    if (!configured) return;
    let active = true;
    fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          payload: {
            authenticated?: boolean;
            owner?: OwnerSessionInfo | null;
          } | null
        ) => {
          if (!active || !payload) return;
          if (payload.authenticated && payload.owner) {
            setOwnerInfo(payload.owner);
          }
        }
      )
      .catch(() => {
        // Silent — middleware and API routes enforce auth independently
      });
    return () => {
      active = false;
    };
  }, [configured]);

  const handleSignOut = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
      toast.success('Signed out');
      router.replace('/login');
      router.refresh();
    } catch {
      toast.error('Unable to sign out');
    }
  };

  return (
    <div className="flex min-h-screen w-full bg-background text-foreground">
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          'hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 border-r border-sidebar-border bg-sidebar transition-[width] duration-200',
          sidebarCollapsed ? 'lg:w-[68px]' : 'lg:w-[256px]'
        )}
      >
        <SidebarBrand collapsed={sidebarCollapsed} />
        <div className="flex-1 overflow-hidden">
          <SidebarNavContent
            collapsed={sidebarCollapsed}
            configured={configured}
            onSignOut={handleSignOut}
          />
        </div>
      </aside>

      {/* Mobile Navigation Sheet */}
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent side="left" className="w-[264px] p-0 bg-sidebar">
          <SheetTitle className="sr-only">Admin Navigation</SheetTitle>
          <SidebarBrand collapsed={false} />
          <div className="h-[calc(100vh-3.5rem)] overflow-hidden">
            <SidebarNavContent
              collapsed={false}
              configured={configured}
              onSignOut={handleSignOut}
              onNavigate={() => setMobileNavOpen(false)}
            />
          </div>
        </SheetContent>
      </Sheet>

      {/* Main Content Wrapper */}
      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col transition-[padding] duration-200',
          sidebarCollapsed ? 'lg:pl-[68px]' : 'lg:pl-[256px]'
        )}
      >
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-4 border-b border-border bg-card/95 px-4 backdrop-blur-xs lg:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Open navigation menu"
              className="lg:hidden h-9 w-9"
              onClick={() => setMobileNavOpen(true)}
            >
              <Menu className="h-4 w-4" />
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="hidden lg:inline-flex h-8 w-8"
              onClick={toggleSidebarCollapsed}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </Button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm min-w-0">
              <span className="hidden sm:inline text-muted-foreground whitespace-nowrap">
                {currentNav.section}
              </span>
              <ChevronRight className="hidden sm:inline h-3.5 w-3.5 text-muted-foreground/70 shrink-0" />
              <span className="font-medium text-foreground truncate">
                {currentNav.label}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCommandPaletteOpen(true)}
              aria-label="Open command search"
              className="h-8 gap-2 text-muted-foreground px-2.5 sm:px-3"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden md:inline text-xs">Jump to module</span>
              <kbd className="hidden sm:inline-flex h-5 items-center rounded border border-border bg-muted px-1.5 font-mono text-[10px] font-medium text-muted-foreground">
                ⌘K
              </kbd>
            </Button>

            <AdminNotificationBell configured={configured} />

            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={toggleTheme}
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              className="h-8 w-8"
            >
              {theme === 'light' ? (
                <Moon className="h-4 w-4" />
              ) : (
                <Sun className="h-4 w-4" />
              )}
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label="Owner account menu"
                  className="h-8 gap-2 px-2.5"
                >
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent text-accent-foreground">
                    <User className="h-3 w-3" />
                  </span>
                  <span className="hidden sm:inline max-w-[120px] truncate text-xs font-medium text-foreground">
                    {ownerInfo?.displayName || 'Owner'}
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuLabel>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-xs font-semibold text-foreground truncate">
                      {ownerInfo?.displayName || 'Owner / Super Admin'}
                    </span>
                    <span className="text-[11px] font-normal text-muted-foreground truncate">
                      {ownerInfo?.email
                        ? ownerInfo.email
                        : configured
                          ? 'Single-owner access · Secure session'
                          : 'Single-owner access · Sign-in unavailable'}
                    </span>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/settings">
                    <Settings className="h-4 w-4 text-muted-foreground" />
                    <span>Platform Settings</span>
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <Link href="/audit">
                    <Shield className="h-4 w-4 text-muted-foreground" />
                    <span>Audit & Security Logs</span>
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {configured ? (
                  <DropdownMenuItem onSelect={handleSignOut}>
                    <LogOut className="h-4 w-4 text-muted-foreground" />
                    <span>Sign Out</span>
                  </DropdownMenuItem>
                ) : (
                  <DropdownMenuItem asChild>
                    <Link href="/login">
                      <LockKeyhole className="h-4 w-4 text-muted-foreground" />
                      <span>Owner Sign-In Preview</span>
                    </Link>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 px-4 py-6 lg:px-8 lg:py-7">
          <motion.div
            key={pathname}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="mx-auto w-full max-w-[1360px] space-y-6"
          >
            {children}
          </motion.div>
        </main>
      </div>

      <CommandPalette />
    </div>
  );
}
