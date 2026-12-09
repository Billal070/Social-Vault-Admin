'use client';

import * as React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useWorkspaceStore } from '@/lib/store/workspace-store';

function ThemeSynchronizer() {
  const theme = useWorkspaceStore((state) => state.theme);

  React.useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  return null;
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  const [queryClient] = React.useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      })
  );

  const theme = useWorkspaceStore((state) => state.theme);

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeSynchronizer />
      <TooltipProvider delayDuration={200}>
        {children}
        <Toaster
          theme={theme}
          position="bottom-right"
          toastOptions={{
            classNames: {
              toast:
                'border border-border bg-card text-foreground shadow-lg rounded-lg font-sans',
              description: 'text-muted-foreground text-xs',
            },
          }}
        />
      </TooltipProvider>
    </QueryClientProvider>
  );
}
