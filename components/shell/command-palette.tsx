'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Command } from 'cmdk';
import { Eye, LockKeyhole, Moon, Search, Sun } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { ALL_ADMIN_NAV_ITEMS } from '@/lib/navigation/nav-config';
import { isSupabasePublicConfigured } from '@/lib/supabase/config';
import { useWorkspaceStore } from '@/lib/store/workspace-store';

export function CommandPalette() {
  const router = useRouter();
  const configured = isSupabasePublicConfigured();
  const open = useWorkspaceStore((state) => state.commandPaletteOpen);
  const setOpen = useWorkspaceStore((state) => state.setCommandPaletteOpen);
  const theme = useWorkspaceStore((state) => state.theme);
  const toggleTheme = useWorkspaceStore((state) => state.toggleTheme);
  const previewSkeletons = useWorkspaceStore((state) => state.previewSkeletons);
  const togglePreviewSkeletons = useWorkspaceStore((state) => state.togglePreviewSkeletons);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen(!open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, setOpen]);

  const navigate = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="p-0 overflow-hidden max-w-xl gap-0">
        <DialogTitle className="sr-only">Workspace Command Search</DialogTitle>
        <Command className="flex h-full w-full flex-col bg-card text-foreground">
          <div className="flex items-center border-b border-border px-3.5">
            <Search className="mr-2.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <Command.Input
              placeholder="Jump to a module or workspace action..."
              className="flex h-12 w-full bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
          <Command.List className="max-h-[360px] overflow-y-auto p-2">
            <Command.Empty className="py-8 text-center text-sm text-muted-foreground">
              No matching admin routes or actions.
            </Command.Empty>

            <Command.Group
              heading="Admin Modules"
              className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground"
            >
              {ALL_ADMIN_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <Command.Item
                    key={item.href}
                    value={`${item.label} ${item.section} ${item.description}`}
                    onSelect={() => navigate(item.href)}
                    className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-sm text-foreground aria-selected:bg-accent aria-selected:text-accent-foreground"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="font-medium truncate">{item.label}</span>
                    </div>
                    <span className="text-xs text-muted-foreground shrink-0 ml-3">
                      {item.section}
                    </span>
                  </Command.Item>
                );
              })}
            </Command.Group>

            <Command.Separator className="my-1.5 h-px bg-border" />

            <Command.Group
              heading="Workspace Utilities"
              className="[&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground"
            >
              <Command.Item
                value="Toggle light dark theme appearance"
                onSelect={() => {
                  toggleTheme();
                  setOpen(false);
                }}
                className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-foreground aria-selected:bg-accent aria-selected:text-accent-foreground"
              >
                {theme === 'light' ? (
                  <Moon className="h-4 w-4 text-muted-foreground" />
                ) : (
                  <Sun className="h-4 w-4 text-muted-foreground" />
                )}
                <span>Switch to {theme === 'light' ? 'Dark' : 'Light'} Mode</span>
              </Command.Item>
              {!configured && (
                <>
                  <Command.Item
                    value="Preview loading skeleton state UI"
                    onSelect={() => {
                      togglePreviewSkeletons();
                      setOpen(false);
                    }}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-foreground aria-selected:bg-accent aria-selected:text-accent-foreground"
                  >
                    <Eye className="h-4 w-4 text-muted-foreground" />
                    <span>
                      {previewSkeletons ? 'Disable' : 'Enable'} Table Loading Skeleton Preview
                    </span>
                  </Command.Item>
                  <Command.Item
                    value="Owner Sign-In Preview login screen"
                    onSelect={() => navigate('/login')}
                    className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-foreground aria-selected:bg-accent aria-selected:text-accent-foreground"
                  >
                    <LockKeyhole className="h-4 w-4 text-muted-foreground" />
                    <span>Open Owner Sign-In Preview (Dev Only)</span>
                  </Command.Item>
                </>
              )}
            </Command.Group>
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
