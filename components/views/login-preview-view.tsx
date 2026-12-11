'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { AlertTriangle, ArrowLeft, Moon, Shield, ShieldAlert, Sun } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FieldError } from '@/components/admin/shared';
import {
  ownerSignInPreviewSchema,
  type OwnerSignInPreviewValues,
} from '@/lib/schemas/admin';
import { sanitizeRedirectPath } from '@/lib/server/auth-helpers';
import { isSupabasePublicConfigured } from '@/lib/supabase/config';
import { useWorkspaceStore } from '@/lib/store/workspace-store';

export function LoginPreviewView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const theme = useWorkspaceStore((state) => state.theme);
  const toggleTheme = useWorkspaceStore((state) => state.toggleTheme);
  const configured = isSupabasePublicConfigured();
  const [submitting, setSubmitting] = React.useState(false);

  const authErrorParam = searchParams.get('error');
  const nextPath = sanitizeRedirectPath(searchParams.get('next'));

  const form = useForm<OwnerSignInPreviewValues>({
    resolver: zodResolver(ownerSignInPreviewSchema),
    defaultValues: {
      email: '',
      password: '',
    },
  });

  const onSubmit = async (values: OwnerSignInPreviewValues) => {
    if (!configured) {
      toast.info('Supabase authentication not configured', {
        description:
          'Add NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and SUPABASE_SERVICE_ROLE_KEY to activate live Owner sign-in.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
        credentials: 'same-origin',
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
      };
      if (!response.ok || !data.ok) {
        toast.error('Sign-in failed', {
          description: data.message ?? 'Verify your Owner credentials and role assignment.',
        });
        return;
      }

      toast.success('Signed in as Owner');
      router.replace(nextPath);
      router.refresh();
    } catch {
      toast.error('Unable to reach authentication server');
    } finally {
      setSubmitting(false);
    }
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
          {authErrorParam === 'forbidden' && (
            <div
              role="alert"
              className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-xs text-foreground"
            >
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                <div className="space-y-1">
                  <p className="font-semibold">Owner Access Required</p>
                  <p className="leading-relaxed text-muted-foreground">
                    This account does not have active Owner permissions. Sign in with the verified
                    Owner account to access Social Vault Admin.
                  </p>
                </div>
              </div>
            </div>
          )}

          {authErrorParam === 'session_expired' && (
            <div
              role="alert"
              className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs text-foreground"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="space-y-1">
                  <p className="font-semibold">Session Expired</p>
                  <p className="leading-relaxed text-muted-foreground">
                    Your Owner session has expired or been revoked. Sign in again to continue.
                  </p>
                </div>
              </div>
            </div>
          )}

          {!configured && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs text-foreground">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="space-y-1">
                  <p className="font-semibold">Backend Environment Not Configured</p>
                  <p className="leading-relaxed text-muted-foreground">
                    Supabase environment variables are not set on this deployment yet. Configure
                    your Development or Production Supabase credentials in Vercel to enable live
                    single-Owner authentication.
                  </p>
                </div>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-border bg-card p-6 sm:p-7 space-y-6">
            <div className="space-y-1.5">
              <h1 className="text-xl font-semibold tracking-tight text-foreground">
                Owner Sign-In
              </h1>
              <p className="text-sm text-muted-foreground">
                Single Owner / Super Admin access portal for Social Vault.
              </p>
            </div>

            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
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

              <Button type="submit" disabled={submitting} className="w-full h-10">
                {configured
                  ? submitting
                    ? 'Verifying Owner Session…'
                    : 'Sign In to Social Vault Admin'
                  : 'Validate Sign-In Form (Backend Pending)'}
              </Button>
            </form>

            {!configured && (
              <div className="border-t border-border pt-4 text-center">
                <Button asChild variant="outline" size="sm" className="w-full h-9">
                  <Link href="/">
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>Return to Workspace (Unconfigured Preview)</span>
                  </Link>
                </Button>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
