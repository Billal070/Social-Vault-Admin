'use client';

import Link from 'next/link';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { AlertTriangle, ArrowLeft, Moon, Shield, Sun } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FieldError } from '@/components/admin/shared';
import {
  ownerSignInPreviewSchema,
  type OwnerSignInPreviewValues,
} from '@/lib/schemas/admin';
import { useWorkspaceStore } from '@/lib/store/workspace-store';

export function LoginPreviewView() {
  const theme = useWorkspaceStore((state) => state.theme);
  const toggleTheme = useWorkspaceStore((state) => state.toggleTheme);

  const form = useForm<OwnerSignInPreviewValues>({
    resolver: zodResolver(ownerSignInPreviewSchema),
    defaultValues: {
      email: '',
      password: '',
    },
  });

  const onSubmit = () => {
    toast.info('Authentication backend not connected', {
      description:
        'Form validation passed. Real single-Owner sign-in will activate once Supabase Auth is wired.',
    });
  };

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="flex h-14 items-center justify-between border-b border-border bg-card px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#4F52E8] text-white">
            <Shield className="h-4 w-4" />
          </div>
          <span className="font-display text-sm font-semibold tracking-tight text-foreground">
            Social Vault Admin
          </span>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={toggleTheme}
          aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          className="h-8 w-8"
        >
          {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
        </Button>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-12">
        <div className="w-full max-w-md space-y-5">
          {/* Honest Development-Only Auth Notice */}
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs text-foreground">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="space-y-1">
                <p className="font-semibold">Development UI Preview Only</p>
                <p className="leading-relaxed text-muted-foreground">
                  Supabase Auth is not connected yet. This Admin Panel is not protected by authentication until backend auth and server session guards are implemented.
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-6 sm:p-7 space-y-6">
            <div className="space-y-1.5">
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                Owner Sign-In
              </h1>
              <p className="text-sm text-muted-foreground">
                Single Owner / Super Admin access portal for Social Vault.
              </p>
            </div>

            <form
              onSubmit={form.handleSubmit(onSubmit)}
              className="space-y-4"
              noValidate
            >
              <div className="space-y-1.5">
                <Label htmlFor="owner-email">Owner Email</Label>
                <Input
                  id="owner-email"
                  type="email"
                  autoComplete="email"
                  placeholder="owner@socialvault.example"
                  {...form.register('email')}
                />
                <FieldError message={form.formState.errors.email?.message} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="owner-password">Password</Label>
                <Input
                  id="owner-password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="Enter Owner password"
                  {...form.register('password')}
                />
                <FieldError message={form.formState.errors.password?.message} />
              </div>

              <Button type="submit" className="w-full h-10">
                Validate Sign-In Form (Backend Pending)
              </Button>
            </form>

            <div className="border-t border-border pt-4 text-center">
              <Button asChild variant="outline" size="sm" className="w-full h-9">
                <Link href="/">
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Return to Workspace (Dev Preview Only)</span>
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
