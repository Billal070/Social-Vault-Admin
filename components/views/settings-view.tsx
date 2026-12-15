'use client';

import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { CheckCircle2, Eye, EyeOff, Lock, Save, Shield } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  BackendNoticeLine,
  FieldError,
  PageHeader,
} from '@/components/admin/shared';
import {
  usePlatformSettingsQuery,
  useSavePlatformSettingsMutation,
} from '@/lib/queries/admin-queries';
import {
  platformSettingsSchema,
  type PlatformSettingsFormValues,
} from '@/lib/schemas/admin';
import { DEFAULT_UNCONFIGURED_SETTINGS } from '@/lib/services/unconfigured-adapter';

const READINESS_CHECKS = [
  {
    title: 'Secure Payments',
    detail: 'Protected USD wallet balances and checkout.',
  },
  {
    title: 'Account Security',
    detail: 'Owner-only access and protected customer accounts.',
  },
  {
    title: 'Deposit Review',
    detail: 'Manual review before customer deposits are credited.',
  },
  {
    title: 'Order Delivery',
    detail: 'Private download links for purchased digital files.',
  },
] as const;

export function SettingsView() {
  const settingsQuery = usePlatformSettingsQuery();
  const saveMutation = useSavePlatformSettingsMutation();

  const [currentPassword, setCurrentPassword] = React.useState('');
  const [newPassword, setNewPassword] = React.useState('');
  const [confirmPassword, setConfirmPassword] = React.useState('');
  const [showPasswords, setShowPasswords] = React.useState(false);
  const [passwordError, setPasswordError] = React.useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = React.useState<string | null>(null);
  const [changingPassword, setChangingPassword] = React.useState(false);
  const [revokingSessions, setRevokingSessions] = React.useState(false);

  const form = useForm<PlatformSettingsFormValues>({
    resolver: zodResolver(platformSettingsSchema),
    defaultValues: {
      marketplaceName: DEFAULT_UNCONFIGURED_SETTINGS.marketplaceName,
      supportEmail: DEFAULT_UNCONFIGURED_SETTINGS.supportEmail,
      timezone: DEFAULT_UNCONFIGURED_SETTINGS.timezone,
      acceptedCryptoAssets: DEFAULT_UNCONFIGURED_SETTINGS.acceptedCryptoAssets,
      minCryptoDepositUsd: DEFAULT_UNCONFIGURED_SETTINGS.minCryptoDepositUsd,
      maxCryptoDepositUsd: DEFAULT_UNCONFIGURED_SETTINGS.maxCryptoDepositUsd,
      defaultCredentialDelimiter: '|',
      defaultWarrantyHours: DEFAULT_UNCONFIGURED_SETTINGS.defaultWarrantyHours,
      privateFileRetentionDays: DEFAULT_UNCONFIGURED_SETTINGS.privateFileRetentionDays,
      googleSheetsSyncEnabled: DEFAULT_UNCONFIGURED_SETTINGS.googleSheetsSyncEnabled,
      ownerDisplayName: DEFAULT_UNCONFIGURED_SETTINGS.ownerDisplayName,
      ownerEmail: DEFAULT_UNCONFIGURED_SETTINGS.ownerEmail,
      sessionTimeoutMinutes: DEFAULT_UNCONFIGURED_SETTINGS.sessionTimeoutMinutes,
      optionalTwoFactorEnabled: DEFAULT_UNCONFIGURED_SETTINGS.optionalTwoFactorEnabled,
    },
  });

  const isConnected = settingsQuery.data?.backendStatus === 'connected';
  const hydratedStamp = settingsQuery.dataUpdatedAt;

  React.useEffect(() => {
    if (isConnected && settingsQuery.data?.settings) {
      const s = settingsQuery.data.settings;
      form.reset({
        marketplaceName: s.marketplaceName,
        supportEmail: s.supportEmail,
        timezone: s.timezone,
        acceptedCryptoAssets: s.acceptedCryptoAssets,
        minCryptoDepositUsd: s.minCryptoDepositUsd,
        maxCryptoDepositUsd: s.maxCryptoDepositUsd,
        defaultCredentialDelimiter:
          s.defaultCredentialDelimiter === ':' ||
          s.defaultCredentialDelimiter === ';' ||
          s.defaultCredentialDelimiter === '|'
            ? s.defaultCredentialDelimiter
            : '|',
        defaultWarrantyHours: s.defaultWarrantyHours,
        privateFileRetentionDays: s.privateFileRetentionDays,
        googleSheetsSyncEnabled: s.googleSheetsSyncEnabled,
        ownerDisplayName: s.ownerDisplayName,
        ownerEmail: s.ownerEmail,
        sessionTimeoutMinutes: s.sessionTimeoutMinutes,
        optionalTwoFactorEnabled: s.optionalTwoFactorEnabled,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isConnected, hydratedStamp]);

  const onSubmit = async (values: PlatformSettingsFormValues) => {
    const result = await saveMutation.mutateAsync(values);
    if (result.ok) {
      toast.success('Platform settings saved');
    } else if (result.code === 'BACKEND_NOT_CONNECTED') {
      toast.info('Live data is unavailable', {
        description: result.message,
      });
    } else {
      toast.error('Failed to save platform settings', {
        description: result.message,
      });
    }
  };

  const handleChangePassword = async () => {
    setPasswordError(null);
    setPasswordSuccess(null);
    if (!currentPassword) {
      setPasswordError('Enter your current password.');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }

    setChangingPassword(true);
    try {
      const res = await fetch('/api/admin/account/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      const json = (await res.json().catch(() => null)) as { message?: string } | null;
      if (!res.ok) {
        setPasswordError(json?.message ?? 'Password could not be changed.');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordSuccess('Password updated. Use it the next time you sign in.');
      toast.success('Owner password updated');
    } catch {
      setPasswordError('Password could not be changed. Check your connection.');
    } finally {
      setChangingPassword(false);
    }
  };

  const handleRevokeOtherSessions = async () => {
    setRevokingSessions(true);
    try {
      const res = await fetch('/api/admin/account/sessions', { method: 'DELETE' });
      const json = (await res.json().catch(() => null)) as { message?: string } | null;
      if (!res.ok) {
        toast.error('Could not sign out other sessions', { description: json?.message });
        return;
      }
      toast.success('All other sessions have been signed out');
    } catch {
      toast.error('Could not sign out other sessions. Check your connection.');
    } finally {
      setRevokingSessions(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Settings"
        description="Single-Owner configuration for Social Vault marketplace identity, cryptocurrency deposit rules, Google Sheets delivery defaults, and optional security preferences."
        showSkeletonToggle={false}
        actions={
          <Button
            type="button"
            size="sm"
            className="h-9"
            disabled={saveMutation.isPending}
            onClick={form.handleSubmit(onSubmit)}
          >
            <Save className="h-4 w-4" />
            <span>{saveMutation.isPending ? 'Saving…' : 'Save Settings'}</span>
          </Button>
        }
      />

      <BackendNoticeLine
        connected={isConnected}
        text={
          isConnected
            ? 'Changes are saved securely and recorded in the audit trail.'
            : 'Live settings are loading or temporarily unavailable.'
        }
      />

      <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
        <Tabs defaultValue="general" className="space-y-4">
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="general">General & Brand</TabsTrigger>
            <TabsTrigger value="crypto">Crypto Deposits</TabsTrigger>
            <TabsTrigger value="delivery">Sheets & Delivery</TabsTrigger>
            <TabsTrigger value="owner">Owner Security</TabsTrigger>
            <TabsTrigger value="readiness">Service Status</TabsTrigger>
          </TabsList>

          {/* General Tab */}
          <TabsContent value="general">
            <div className="rounded-xl border border-border bg-card p-6 space-y-5 max-w-2xl">
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  Marketplace Identity & Currency
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Core storefront metadata. Pricing is locked to USD across all Social Vault operations.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="set-name">Marketplace Name</Label>
                  <Input id="set-name" {...form.register('marketplaceName')} />
                  <FieldError message={form.formState.errors.marketplaceName?.message} />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="set-support">Support Email</Label>
                  <Input id="set-support" type="email" {...form.register('supportEmail')} />
                  <FieldError message={form.formState.errors.supportEmail?.message} />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="set-tz">Default Timezone</Label>
                  <Input id="set-tz" {...form.register('timezone')} />
                  <FieldError message={form.formState.errors.timezone?.message} />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="set-currency">Pricing & Wallet Currency</Label>
                  <Input
                    id="set-currency"
                    value="USD ($) — Fixed"
                    readOnly
                    disabled
                    className="font-mono text-xs"
                  />
                </div>
              </div>
            </div>
          </TabsContent>

          {/* Crypto Deposits Tab */}
          <TabsContent value="crypto">
            <div className="rounded-xl border border-border bg-card p-6 space-y-5 max-w-2xl">
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  Cryptocurrency Deposit Rules
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Social Vault accepts cryptocurrency top-ups only with manual Owner transaction hash verification.
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="set-crypto-assets">Accepted Cryptocurrency Assets & Networks</Label>
                <Input
                  id="set-crypto-assets"
                  className="font-mono text-xs"
                  {...form.register('acceptedCryptoAssets')}
                />
                <FieldError message={form.formState.errors.acceptedCryptoAssets?.message} />
                <p className="text-[11px] text-muted-foreground">
                  Payment methods, addresses, fees and processing times are now managed on the
                  Deposit Methods page. This list is kept for legacy display only.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="set-min-dep">Minimum Deposit (USD)</Label>
                  <Input
                    id="set-min-dep"
                    type="number"
                    step="0.01"
                    min={0.2}
                    className="font-mono tabular-nums"
                    {...form.register('minCryptoDepositUsd', { valueAsNumber: true })}
                  />
                  <FieldError message={form.formState.errors.minCryptoDepositUsd?.message} />
                  <p className="text-[11px] text-muted-foreground">
                    Supplied to the Buyer deposit page. Cents are supported, e.g. 0.20.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="set-max-dep">Maximum Single Deposit (USD)</Label>
                  <Input
                    id="set-max-dep"
                    type="number"
                    step="0.01"
                    min={0.2}
                    className="font-mono tabular-nums"
                    {...form.register('maxCryptoDepositUsd', { valueAsNumber: true })}
                  />
                  <FieldError message={form.formState.errors.maxCryptoDepositUsd?.message} />
                </div>
              </div>
            </div>
          </TabsContent>

          {/* Sheets & Delivery Tab */}
          <TabsContent value="delivery">
            <div className="rounded-xl border border-border bg-card p-6 space-y-5 max-w-2xl">
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  Google Sheets &amp; Private Delivery
                </h2>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Internal-only operational defaults. Never exposed on the Social Vault Buyer Website.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label>Default Delimiter</Label>
                  <Select
                    value={form.watch('defaultCredentialDelimiter')}
                    onValueChange={(val) =>
                      form.setValue(
                        'defaultCredentialDelimiter',
                        val as PlatformSettingsFormValues['defaultCredentialDelimiter']
                      )
                    }
                  >
                    <SelectTrigger aria-label="Default Delimiter">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="|">Pipe (|)</SelectItem>
                      <SelectItem value=":">Colon (:)</SelectItem>
                      <SelectItem value=";">Semicolon (;)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="set-warranty">Default Warranty (Hours)</Label>
                  <Input
                    id="set-warranty"
                    type="number"
                    className="font-mono tabular-nums"
                    {...form.register('defaultWarrantyHours', { valueAsNumber: true })}
                  />
                  <FieldError message={form.formState.errors.defaultWarrantyHours?.message} />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="set-retention">Private File Retention (Days)</Label>
                  <Input
                    id="set-retention"
                    type="number"
                    className="font-mono tabular-nums"
                    {...form.register('privateFileRetentionDays', { valueAsNumber: true })}
                  />
                  <FieldError
                    message={form.formState.errors.privateFileRetentionDays?.message}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between rounded-lg border border-border px-4 py-3">
                <div className="pr-4">
                  <Label htmlFor="set-sheets-sync" className="text-xs font-medium">
                    Google Sheets Inventory Sync
                  </Label>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Enable server-side Google Sheets inventory sync and delivery write-back.
                  </p>
                </div>
                <Switch
                  id="set-sheets-sync"
                  checked={form.watch('googleSheetsSyncEnabled')}
                  onCheckedChange={(checked) =>
                    form.setValue('googleSheetsSyncEnabled', checked)
                  }
                />
              </div>
            </div>
          </TabsContent>

          {/* Owner Security Tab */}
          <TabsContent value="owner">
            <div className="rounded-xl border border-border bg-card p-6 space-y-5 max-w-2xl">
              <div className="flex items-start gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                  <Shield className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    Single Owner / Super Admin Security
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Social Vault Admin is architected for exactly one Owner account. Staff roles, team seats, and employee permissions are intentionally excluded.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="set-owner-name">Owner Display Name</Label>
                  <Input id="set-owner-name" {...form.register('ownerDisplayName')} />
                  <FieldError message={form.formState.errors.ownerDisplayName?.message} />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="set-owner-email">Owner Account Email</Label>
                  <Input
                    id="set-owner-email"
                    type="email"
                    {...form.register('ownerEmail')}
                  />
                  <FieldError message={form.formState.errors.ownerEmail?.message} />
                </div>
              </div>

              <div className="space-y-1.5 max-w-xs">
                <Label htmlFor="set-timeout">Session Idle Timeout (Minutes)</Label>
                <Input
                  id="set-timeout"
                  type="number"
                  className="font-mono tabular-nums"
                  {...form.register('sessionTimeoutMinutes', { valueAsNumber: true })}
                />
                <FieldError message={form.formState.errors.sessionTimeoutMinutes?.message} />
              </div>

              <div className="flex items-center justify-between rounded-lg border border-border px-4 py-3">
                <div className="pr-4">
                  <div className="flex items-center gap-2">
                    <Lock className="h-3.5 w-3.5 text-muted-foreground" />
                    <Label htmlFor="set-2fa" className="text-xs font-medium">
                      Optional Two-Factor Authentication (Future Enhancement)
                    </Label>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Not required at launch. Optional additional protection for Owner sign-in.
                  </p>
                </div>
                <Switch
                  id="set-2fa"
                  checked={form.watch('optionalTwoFactorEnabled')}
                  onCheckedChange={(checked) =>
                    form.setValue('optionalTwoFactorEnabled', checked)
                  }
                />
              </div>

              <div className="space-y-3 rounded-lg border border-border p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-foreground">Change Owner Password</p>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Your current password is verified before the change is saved.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => setShowPasswords((s) => !s)}
                  >
                    {showPasswords ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    {showPasswords ? 'Hide' : 'Show'}
                  </Button>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {(
                    [
                      { id: 'set-pwd-current', label: 'Current Password', value: currentPassword, set: setCurrentPassword },
                      { id: 'set-pwd-new', label: 'New Password', value: newPassword, set: setNewPassword },
                      { id: 'set-pwd-confirm', label: 'Confirm New Password', value: confirmPassword, set: setConfirmPassword },
                    ] as const
                  ).map((field) => (
                    <div key={field.id} className="space-y-1.5">
                      <Label htmlFor={field.id} className="text-xs">
                        {field.label}
                      </Label>
                      <Input
                        id={field.id}
                        type={showPasswords ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={field.value}
                        onChange={(e) => field.set(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') e.preventDefault();
                        }}
                      />
                    </div>
                  ))}
                </div>

                {passwordError && <p className="text-xs text-destructive">{passwordError}</p>}
                {passwordSuccess && <p className="text-xs text-primary">{passwordSuccess}</p>}

                <Button
                  type="button"
                  size="sm"
                  disabled={changingPassword}
                  onClick={handleChangePassword}
                >
                  {changingPassword ? 'Updating…' : 'Update Password'}
                </Button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-4 py-3">
                <div className="pr-4">
                  <p className="text-xs font-medium text-foreground">Other Signed-In Sessions</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    Sign out every other device and browser except this one.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={revokingSessions}
                  onClick={handleRevokeOtherSessions}
                >
                  {revokingSessions ? 'Signing out…' : 'Sign Out Other Sessions'}
                </Button>
              </div>
            </div>
          </TabsContent>

          {/* Backend Status Tab */}
          <TabsContent value="readiness">
            <div className="rounded-xl border border-border bg-card overflow-hidden max-w-3xl">
              <div className="border-b border-border px-5 py-4 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    Marketplace Services
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Core services powering Social Vault.
                  </p>
                </div>
                <span className="font-mono text-xs text-muted-foreground whitespace-nowrap shrink-0">
                  {isConnected ? 'Runtime: Operational' : 'Runtime: Limited'}
                </span>
              </div>
              <div className="divide-y divide-border">
                {READINESS_CHECKS.map((check) => (
                  <div key={check.title} className="flex items-start gap-3 px-5 py-3.5">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <div className="space-y-0.5">
                      <p className="text-sm font-medium text-foreground">{check.title}</p>
                      <p className="text-xs text-muted-foreground">{check.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </form>
    </div>
  );
}
