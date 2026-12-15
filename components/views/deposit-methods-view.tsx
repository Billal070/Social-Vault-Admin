'use client';

import * as React from 'react';
import {
  AlertTriangle,
  Coins,
  Percent,
  Plus,
  QrCode,
  RefreshCw,
  Save,
  Settings2,
  ShieldCheck,
  Trash2,
  UploadCloud,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { FieldError, PageHeader } from '@/components/admin/shared';
import { formatUsdCents } from '@/lib/format/currency';
import { validateDepositAddress } from '@/lib/format/deposit-address';
import {
  useCreateDepositMethodMutation,
  useDepositMethodsQuery,
  useDepositSettingsQuery,
  useRefreshCoinRatesMutation,
  useUpdateDepositMethodMutation,
  useUpdateDepositSettingsMutation,
} from '@/lib/queries/admin-queries';
import type {
  DepositFeeType,
  DepositMethodType,
  DepositPaymentMethod,
} from '@/lib/types/admin';

function toCents(value: string): number {
  return Math.round(Number(value) * 100);
}

function toDollars(cents: number | null | undefined): string {
  return ((cents ?? 0) / 100).toFixed(2);
}

function formatRate(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', { maximumFractionDigits: 8 });
}

function activeRate(method: DepositPaymentMethod): number | null {
  if (method.methodType === 'binance_pay' || method.rateSource === 'manual') {
    return method.manualRateUsd;
  }
  return method.liveRateUsd;
}

function methodTitle(method: DepositPaymentMethod): string {
  return method.methodType === 'binance_pay'
    ? 'Binance Pay'
    : `${method.asset} · ${method.networkDisplayName}`;
}

function feeSummary(method: DepositPaymentMethod): string {
  if (method.feeType === 'fixed') return `${formatUsdCents(method.feeFixedUsdCents)} fixed`;
  if (method.feeType === 'percent') {
    const min = method.feeMinUsdCents > 0 ? ` · min ${formatUsdCents(method.feeMinUsdCents)}` : '';
    const max =
      method.feeMaxUsdCents !== null ? ` · max ${formatUsdCents(method.feeMaxUsdCents)}` : '';
    return `${method.feePercent}%${min}${max}`;
  }
  return 'No fee';
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="flex flex-wrap gap-1 rounded-lg border border-border bg-muted/40 p-1"
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
          className={`flex-1 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${
            value === option.value
              ? 'bg-card text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function MethodCard({
  method,
  onEdit,
}: {
  method: DepositPaymentMethod;
  onEdit: () => void;
}) {
  const destination =
    method.methodType === 'binance_pay'
      ? method.payIdentifier || method.payEmail || 'Not configured'
      : method.walletAddress || 'Not configured';

  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {method.logoPreviewUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={method.logoPreviewUrl}
              alt={`${method.asset} logo`}
              className="h-10 w-10 shrink-0 rounded-lg border border-border bg-white object-contain p-0.5"
            />
          ) : (
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-muted font-display text-sm font-bold text-foreground">
              {method.asset.slice(0, 1)}
            </span>
          )}
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-foreground">
              {methodTitle(method)}
            </h2>
            <p className="font-mono text-[11px] text-muted-foreground">
              {method.methodType === 'binance_pay'
                ? 'BINANCE PAY · no network'
                : `${method.asset} / ${method.network}`}
            </p>
          </div>
        </div>
        <span
          className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
            method.isEnabled
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
              : 'border-border bg-muted text-muted-foreground'
          }`}
        >
          {method.isEnabled ? 'Enabled' : 'Disabled'}
        </span>
      </div>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="flex h-[120px] w-[120px] shrink-0 items-center justify-center rounded-xl border border-border bg-white p-1">
          {method.qrDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={method.qrDataUrl}
              alt={`${methodTitle(method)} payment QR`}
              className="h-full w-full object-contain"
            />
          ) : (
            <div className="flex flex-col items-center gap-1 text-muted-foreground">
              <QrCode className="h-7 w-7" />
              <span className="px-2 text-center text-[10px]">
                Add an address or QR payload
              </span>
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-2 text-xs">
          <div>
            <p className="text-muted-foreground">
              {method.methodType === 'binance_pay' ? 'Binance ID / email' : 'Wallet address'}
            </p>
            <p className="break-all font-mono text-foreground">{destination}</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <p className="text-muted-foreground">Minimum</p>
              <p className="tabular-nums text-foreground">
                {formatUsdCents(method.minUsdCents)}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">Maximum</p>
              <p className="tabular-nums text-foreground">
                {formatUsdCents(method.maxUsdCents)}
              </p>
            </div>
            <div className="col-span-2">
              <p className="text-muted-foreground">Exchange rate</p>
              <p className="flex flex-wrap items-center gap-1.5 text-foreground">
                <span className="tabular-nums">
                  ${formatRate(activeRate(method))} / {method.asset}
                </span>
                <span
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                    method.methodType === 'binance_pay' || method.rateSource === 'manual'
                      ? 'border-border bg-muted text-muted-foreground'
                      : method.liveRateUsd !== null
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {method.methodType === 'binance_pay' || method.rateSource === 'manual'
                    ? 'Manual'
                    : method.liveRateUsd !== null
                      ? 'Live'
                      : 'Live · unavailable'}
                </span>
                {method.binanceSymbol && (
                  <span className="font-mono text-[10px] text-muted-foreground">
                    {method.binanceSymbol}
                  </span>
                )}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">Processing</p>
              <p className="text-foreground">
                {method.avgProcessingMinutes
                  ? `~${method.avgProcessingMinutes} min`
                  : 'Not set'}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">Fee</p>
              <p className="text-foreground">{feeSummary(method)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Proof</p>
              <p className="text-foreground">
                {method.proofRequired ? 'Required' : 'Optional'}
              </p>
            </div>
            <div>
              <p className="text-muted-foreground">Display order</p>
              <p className="tabular-nums text-foreground">{method.sortOrder}</p>
            </div>
          </div>
        </div>
      </div>

      <p className="line-clamp-2 text-xs text-muted-foreground">{method.instructions}</p>

      <Button type="button" variant="outline" size="sm" onClick={onEdit}>
        Configure method
      </Button>
    </div>
  );
}

const DEFAULT_INSTRUCTIONS =
  'Send the exact amount using the payment details shown. Include your deposit reference in the payment note when possible.';

function MethodEditor({
  method,
  onClose,
}: {
  method: DepositPaymentMethod | null;
  onClose: () => void;
}) {
  const isCreate = method === null;
  const createMutation = useCreateDepositMethodMutation();
  const updateMutation = useUpdateDepositMethodMutation();
  const pending = createMutation.isPending || updateMutation.isPending;

  const [methodType, setMethodType] = React.useState<DepositMethodType>(
    method?.methodType ?? 'crypto'
  );
  const [asset, setAsset] = React.useState(method?.asset ?? 'USDT');
  const [network, setNetwork] = React.useState(method?.network ?? 'TRC20');
  const [networkDisplayName, setNetworkDisplayName] = React.useState(
    method?.networkDisplayName ?? ''
  );
  const [walletAddress, setWalletAddress] = React.useState(method?.walletAddress ?? '');
  const [payIdentifier, setPayIdentifier] = React.useState(method?.payIdentifier ?? '');
  const [payEmail, setPayEmail] = React.useState(method?.payEmail ?? '');
  const [qrPayload, setQrPayload] = React.useState(method?.qrPayload ?? '');
  const [memo, setMemo] = React.useState(method?.memo ?? '');
  const [instructions, setInstructions] = React.useState(
    method?.instructions || DEFAULT_INSTRUCTIONS
  );
  const [minUsd, setMinUsd] = React.useState(toDollars(method?.minUsdCents ?? 100));
  const [maxUsd, setMaxUsd] = React.useState(toDollars(method?.maxUsdCents ?? 100000));
  const [processing, setProcessing] = React.useState(
    method?.avgProcessingMinutes ? String(method.avgProcessingMinutes) : ''
  );
  const [rateSource, setRateSource] = React.useState<'manual' | 'live'>(
    method?.rateSource ?? 'manual'
  );
  const [manualRate, setManualRate] = React.useState(String(method?.manualRateUsd ?? 1));
  const [binanceSymbol, setBinanceSymbol] = React.useState(method?.binanceSymbol ?? '');
  const [feeType, setFeeType] = React.useState<DepositFeeType>(method?.feeType ?? 'none');
  const [feeFixed, setFeeFixed] = React.useState(toDollars(method?.feeFixedUsdCents ?? 0));
  const [feePercent, setFeePercent] = React.useState(String(method?.feePercent ?? 0));
  const [feeMin, setFeeMin] = React.useState(toDollars(method?.feeMinUsdCents ?? 0));
  const [feeMax, setFeeMax] = React.useState(
    method?.feeMaxUsdCents === null || method?.feeMaxUsdCents === undefined
      ? ''
      : toDollars(method.feeMaxUsdCents)
  );
  const [proofRequired, setProofRequired] = React.useState(method?.proofRequired ?? false);
  const [isEnabled, setIsEnabled] = React.useState(method?.isEnabled ?? false);
  const [sortOrder, setSortOrder] = React.useState(String(method?.sortOrder ?? 0));
  const [confirmTarget, setConfirmTarget] = React.useState(false);

  const [qrMode, setQrMode] = React.useState<'auto' | 'custom'>(method?.qrMode ?? 'auto');
  const [qrPreview, setQrPreview] = React.useState<string | null>(method?.qrDataUrl ?? null);
  const [qrFile, setQrFile] = React.useState<{ file: File; previewUrl: string } | null>(null);
  const [qrBusy, setQrBusy] = React.useState(false);
  const [qrError, setQrError] = React.useState<string | null>(null);
  const qrInputRef = React.useRef<HTMLInputElement | null>(null);

  const [logoPreview, setLogoPreview] = React.useState<string | null>(
    method?.logoPreviewUrl ?? null
  );
  const [logoFile, setLogoFile] = React.useState<{ file: File; previewUrl: string } | null>(
    null
  );
  const [logoBusy, setLogoBusy] = React.useState(false);
  const [logoError, setLogoError] = React.useState<string | null>(null);
  const logoInputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(
    () => () => {
      if (qrFile?.previewUrl) URL.revokeObjectURL(qrFile.previewUrl);
    },
    [qrFile]
  );

  React.useEffect(
    () => () => {
      if (logoFile?.previewUrl) URL.revokeObjectURL(logoFile.previewUrl);
    },
    [logoFile]
  );

  const isBinance = methodType === 'binance_pay';
  const addressError =
    !isBinance && walletAddress ? validateDepositAddress(network, walletAddress) : null;
  const previewActiveRate =
    !isBinance && rateSource === 'live'
      ? (method?.liveRateUsd ?? null)
      : Number(manualRate) || null;

  const handleSave = async () => {
    const minCents = toCents(minUsd);
    const maxCents = toCents(maxUsd);
    const fixedCents = toCents(feeFixed);
    const feeMinCents = toCents(feeMin);
    const feeMaxCents = feeMax.trim() === '' ? null : toCents(feeMax);

    if (!Number.isFinite(minCents) || minCents < 20) {
      toast.error('Minimum deposit must be at least $0.20.');
      return;
    }
    if (!Number.isFinite(maxCents) || maxCents <= minCents) {
      toast.error('Maximum must be greater than the minimum.');
      return;
    }
    if (isEnabled && !confirmTarget) {
      toast.error(
        isBinance
          ? 'Confirm the Binance ID/email before enabling this method.'
          : 'Confirm the real wallet address before enabling this method.'
      );
      return;
    }
    if (isEnabled && !isBinance && !walletAddress.trim()) {
      toast.error('Enter the real wallet address before enabling this method.');
      return;
    }
    if (isEnabled && !isBinance && addressError) {
      toast.error(addressError);
      return;
    }
    if (isEnabled && isBinance && !payIdentifier.trim() && !payEmail.trim()) {
      toast.error('Add a Binance ID or email before enabling this method.');
      return;
    }

    const manualRateNumber = Number(manualRate);
    const manualRateValid = Number.isFinite(manualRateNumber) && manualRateNumber > 0;
    // A live method still stores a manual fallback, but an invalid manual field
    // must never block turning Live Rate on.
    const effectiveManualRate = manualRateValid
      ? manualRateNumber
      : (method?.manualRateUsd ?? 1);
    if ((isBinance || rateSource === 'manual') && !manualRateValid) {
      toast.error('Enter an exchange rate greater than zero.');
      return;
    }
    if (!isBinance && rateSource === 'live' && !binanceSymbol.trim()) {
      toast.error('Enter a Binance trading pair for live rates.');
      return;
    }

    const input = {
      methodType,
      asset: asset.trim().toUpperCase(),
      network: isBinance ? 'BINANCE_PAY' : network.trim().toUpperCase(),
      networkDisplayName: isBinance ? 'Binance Pay' : networkDisplayName.trim(),
      walletAddress: isBinance ? '' : walletAddress.trim(),
      payIdentifier: isBinance ? payIdentifier.trim() : '',
      payEmail: isBinance ? payEmail.trim() : '',
      qrPayload: qrPayload.trim(),
      memo: memo.trim(),
      instructions: instructions.trim(),
      minUsdCents: minCents,
      maxUsdCents: maxCents,
      avgProcessingMinutes: processing.trim() === '' ? null : Number(processing),
      rateSource: isBinance ? 'manual' : rateSource,
      manualRateUsd: effectiveManualRate,
      binanceSymbol: isBinance ? '' : binanceSymbol.trim().toUpperCase(),
      feeType,
      feeFixedUsdCents: feeType === 'fixed' ? fixedCents : 0,
      feePercent: feeType === 'percent' ? Number(feePercent) : 0,
      feeMinUsdCents: feeType === 'percent' ? feeMinCents : 0,
      feeMaxUsdCents: feeType === 'percent' ? feeMaxCents : null,
      proofRequired,
      isEnabled,
      sortOrder: Number(sortOrder) || 0,
    };

    const result = isCreate
      ? await createMutation.mutateAsync(input)
      : await updateMutation.mutateAsync({ methodId: method.id, input });

    if (result.ok) {
      const saved = result.data;
      const liveRateMissing =
        saved.methodType === 'crypto' &&
        saved.rateSource === 'live' &&
        (saved.liveRateUsd === null || Boolean(saved.liveRateError));
      if (liveRateMissing) {
        // The method row is saved, but claiming success would hide that Buyers
        // cannot get a usable live price yet.
        toast.warning('Method saved · live rate unavailable', {
          description:
            saved.liveRateError ??
            'Binance did not return a price. The saved pair retries automatically every 5 minutes.',
        });
      } else {
        toast.success(isCreate ? 'Payment method created' : 'Payment method saved');
      }
      onClose();
    } else {
      toast.error('Method was not saved', { description: result.message });
    }
  };

  const handleLogoFile = (file: File | undefined) => {
    setLogoError(null);
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setLogoError('Use a PNG, JPG or WebP image.');
      if (logoInputRef.current) logoInputRef.current.value = '';
      return;
    }
    if (file.size > 1024 * 1024) {
      setLogoError('Logo image must be 1 MB or smaller.');
      if (logoInputRef.current) logoInputRef.current.value = '';
      return;
    }
    setLogoFile({ file, previewUrl: URL.createObjectURL(file) });
  };

  const saveLogo = async () => {
    if (!method || !logoFile || logoBusy) return;
    setLogoBusy(true);
    setLogoError(null);
    try {
      const form = new FormData();
      form.append('file', logoFile.file);
      const response = await fetch(
        `/api/admin/deposit-methods/${encodeURIComponent(method.id)}/logo`,
        { method: 'POST', body: form, credentials: 'same-origin', cache: 'no-store' }
      );
      const json = (await response.json().catch(() => ({}))) as {
        message?: string;
        data?: DepositPaymentMethod;
      };
      if (!response.ok || !json.data) {
        throw new Error(json.message ?? 'Could not save the logo image.');
      }
      setLogoPreview(json.data.logoPreviewUrl);
      setLogoFile(null);
      if (logoInputRef.current) logoInputRef.current.value = '';
      toast.success('Token logo saved');
    } catch (error) {
      setLogoError(error instanceof Error ? error.message : 'Could not save the logo image.');
    } finally {
      setLogoBusy(false);
    }
  };

  const removeLogo = async () => {
    if (!method || logoBusy) return;
    setLogoBusy(true);
    setLogoError(null);
    try {
      const response = await fetch(
        `/api/admin/deposit-methods/${encodeURIComponent(method.id)}/logo`,
        { method: 'DELETE', credentials: 'same-origin', cache: 'no-store' }
      );
      const json = (await response.json().catch(() => ({}))) as {
        message?: string;
        data?: DepositPaymentMethod;
      };
      if (!response.ok || !json.data) {
        throw new Error(json.message ?? 'Could not remove the logo image.');
      }
      setLogoPreview(json.data.logoPreviewUrl);
      setLogoFile(null);
      if (logoInputRef.current) logoInputRef.current.value = '';
      toast.success('Token logo removed');
    } catch (error) {
      setLogoError(error instanceof Error ? error.message : 'Could not remove the logo image.');
    } finally {
      setLogoBusy(false);
    }
  };

  const handleQrFile = (file: File | undefined) => {
    setQrError(null);
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setQrError('Use a PNG, JPG or WebP image.');
      if (qrInputRef.current) qrInputRef.current.value = '';
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setQrError('QR image must be 2 MB or smaller.');
      if (qrInputRef.current) qrInputRef.current.value = '';
      return;
    }
    setQrFile({ file, previewUrl: URL.createObjectURL(file) });
    setQrMode('custom');
  };

  const saveQr = async () => {
    if (!method || !qrFile || qrBusy) return;
    setQrBusy(true);
    setQrError(null);
    try {
      const form = new FormData();
      form.append('file', qrFile.file);
      const response = await fetch(
        `/api/admin/deposit-methods/${encodeURIComponent(method.id)}/qr`,
        { method: 'POST', body: form, credentials: 'same-origin', cache: 'no-store' }
      );
      const json = (await response.json().catch(() => ({}))) as {
        message?: string;
        data?: DepositPaymentMethod;
      };
      if (!response.ok || !json.data) {
        throw new Error(json.message ?? 'Could not save the QR image.');
      }
      setQrPreview(json.data.qrDataUrl);
      setQrMode(json.data.qrMode);
      setQrFile(null);
      if (qrInputRef.current) qrInputRef.current.value = '';
      toast.success('QR image saved');
    } catch (error) {
      setQrError(error instanceof Error ? error.message : 'Could not save the QR image.');
    } finally {
      setQrBusy(false);
    }
  };

  const removeQr = async () => {
    if (!method || qrBusy) return;
    setQrBusy(true);
    setQrError(null);
    try {
      const response = await fetch(
        `/api/admin/deposit-methods/${encodeURIComponent(method.id)}/qr`,
        { method: 'DELETE', credentials: 'same-origin', cache: 'no-store' }
      );
      const json = (await response.json().catch(() => ({}))) as {
        message?: string;
        data?: DepositPaymentMethod;
      };
      if (!response.ok || !json.data) {
        throw new Error(json.message ?? 'Could not remove the QR image.');
      }
      setQrPreview(json.data.qrDataUrl);
      setQrMode('auto');
      setQrFile(null);
      if (qrInputRef.current) qrInputRef.current.value = '';
      toast.success('Custom QR removed · auto-generated QR restored');
    } catch (error) {
      setQrError(error instanceof Error ? error.message : 'Could not remove the QR image.');
    } finally {
      setQrBusy(false);
    }
  };

  return (
    <div className="mt-4 space-y-5">
      <div className="space-y-1.5">
        <Label>Method type</Label>
        <Segmented
          ariaLabel="Method type"
          value={methodType}
          onChange={setMethodType}
          options={[
            { value: 'crypto', label: 'Crypto transfer' },
            { value: 'binance_pay', label: 'Binance Pay' },
          ]}
        />
      </div>

      {isBinance ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="method-binance-id">Binance ID / Pay ID</Label>
            <Input
              id="method-binance-id"
              className="font-mono text-xs"
              value={payIdentifier}
              onChange={(event) => setPayIdentifier(event.target.value.trim())}
              placeholder="e.g. 123456789"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="method-binance-email">Binance email (optional)</Label>
            <Input
              id="method-binance-email"
              type="email"
              value={payEmail}
              onChange={(event) => setPayEmail(event.target.value.trim())}
              placeholder="owner@example.com"
            />
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="method-asset">Token symbol</Label>
              <Input
                id="method-asset"
                className="font-mono text-xs uppercase"
                value={asset}
                onChange={(event) => setAsset(event.target.value.toUpperCase())}
                placeholder="USDT"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="method-network">Network code</Label>
              <Input
                id="method-network"
                className="font-mono text-xs uppercase"
                value={network}
                onChange={(event) => setNetwork(event.target.value.toUpperCase())}
                placeholder="TRC20"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="method-network-name">Display name</Label>
              <Input
                id="method-network-name"
                value={networkDisplayName}
                onChange={(event) => setNetworkDisplayName(event.target.value)}
                placeholder="Tron (TRC20)"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="method-address">Real wallet address</Label>
            <Input
              id="method-address"
              className="font-mono text-xs"
              value={walletAddress}
              onChange={(event) => setWalletAddress(event.target.value.trim())}
              placeholder={network === 'TRC20' ? 'T...' : '0x...'}
            />
            <FieldError message={addressError ?? undefined} />
          </div>
        </>
      )}

      <div className="space-y-3 rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Coins className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-medium text-foreground">Token logo</span>
          <span className="ml-auto rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
            {logoPreview ? 'Custom' : 'Symbol fallback'}
          </span>
        </div>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-white p-1">
            {logoFile?.previewUrl || logoPreview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={logoFile?.previewUrl ?? logoPreview ?? ''}
                alt="Token logo preview"
                className="h-full w-full object-contain"
              />
            ) : (
              <span className="font-display text-sm font-bold text-muted-foreground">
                {asset.trim().slice(0, 4) || '?'}
              </span>
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-2">
            {method ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => logoInputRef.current?.click()}
                    disabled={logoBusy}
                  >
                    <UploadCloud className="h-3.5 w-3.5" />
                    {logoPreview ? 'Replace logo' : 'Upload logo'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void saveLogo()}
                    disabled={!logoFile || logoBusy}
                  >
                    <Save className="h-3.5 w-3.5" />
                    {logoBusy ? 'Saving…' : 'Save logo'}
                  </Button>
                  {logoPreview && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => void removeLogo()}
                      disabled={logoBusy}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </Button>
                  )}
                </div>
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(event) => handleLogoFile(event.target.files?.[0])}
                />
                <p className="text-[11px] text-muted-foreground">
                  PNG, JPG or WebP · up to 1 MB. Shown to Buyers next to this token.
                </p>
              </>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                Save this payment method first, then upload a token logo.
              </p>
            )}
            {logoError && <p className="text-xs font-medium text-destructive">{logoError}</p>}
          </div>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="method-qr">QR payload (optional)</Label>
        <Input
          id="method-qr"
          className="font-mono text-xs"
          value={qrPayload}
          onChange={(event) => setQrPayload(event.target.value)}
          placeholder={
            isBinance
              ? 'Paste the Binance Pay QR payload if you have one'
              : 'Defaults to the wallet address'
          }
        />
      </div>

      <div className="space-y-3 rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-center gap-2">
          <QrCode className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-medium text-foreground">QR code</span>
          <span className="ml-auto rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
            {qrMode === 'custom' ? 'Custom image' : 'Auto-generated'}
          </span>
        </div>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <div className="flex h-[140px] w-[140px] shrink-0 items-center justify-center rounded-xl border border-border bg-white p-1.5">
            {qrFile?.previewUrl || qrPreview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={qrFile?.previewUrl ?? qrPreview ?? ''}
                alt="QR code preview"
                className="h-full w-full object-contain"
              />
            ) : (
              <span className="px-2 text-center text-[10px] text-muted-foreground">
                Add a wallet address or QR payload to generate a QR.
              </span>
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-2.5">
            {method ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => qrInputRef.current?.click()}
                    disabled={qrBusy}
                  >
                    <UploadCloud className="h-3.5 w-3.5" />
                    {qrMode === 'custom' ? 'Replace image' : 'Upload image'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void saveQr()}
                    disabled={!qrFile || qrBusy}
                  >
                    <Save className="h-3.5 w-3.5" />
                    {qrBusy ? 'Saving…' : 'Save QR'}
                  </Button>
                  {qrMode === 'custom' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => void removeQr()}
                      disabled={qrBusy}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </Button>
                  )}
                </div>
                <input
                  ref={qrInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  onChange={(event) => handleQrFile(event.target.files?.[0])}
                />
                <p className="text-[11px] text-muted-foreground">
                  PNG, JPG or WebP · up to 2 MB. With no custom image the QR is generated from
                  the saved address or payload. Buyers see the saved QR in Step 2.
                </p>
              </>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                Save this payment method first, then upload a custom QR image.
              </p>
            )}
            {qrError && <p className="text-xs font-medium text-destructive">{qrError}</p>}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="method-min">Minimum USD</Label>
          <Input
            id="method-min"
            inputMode="decimal"
            className="tabular-nums"
            value={minUsd}
            onChange={(event) => setMinUsd(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="method-max">Maximum USD</Label>
          <Input
            id="method-max"
            inputMode="decimal"
            className="tabular-nums"
            value={maxUsd}
            onChange={(event) => setMaxUsd(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="method-processing">Avg. processing (minutes)</Label>
          <Input
            id="method-processing"
            type="number"
            min={1}
            max={10080}
            className="tabular-nums"
            value={processing}
            onChange={(event) => setProcessing(event.target.value)}
            placeholder="e.g. 5"
          />
        </div>
      </div>

      <div className="space-y-3 rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Coins className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-medium text-foreground">Exchange rate</span>
          <span className="ml-auto rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
            {isBinance ? 'Binance Pay · manual only' : rateSource === 'live' ? 'Binance live' : 'Manual'}
          </span>
        </div>

        {!isBinance && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
            <div>
              <div className="text-xs font-medium text-foreground">Live Rate</div>
              <div className="text-[11px] text-muted-foreground">
                Fetched from Binance when saved, then refreshed every 5 minutes.
              </div>
            </div>
            <Switch
              aria-label="Live rate"
              checked={rateSource === 'live'}
              onCheckedChange={(checked) => setRateSource(checked ? 'live' : 'manual')}
            />
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="method-manual-rate">
              {isBinance
                ? '1 USDT = ? USD'
                : `Manual rate (USD per 1 ${asset.trim() || 'coin'})`}
            </Label>
            <Input
              id="method-manual-rate"
              inputMode="decimal"
              className="tabular-nums"
              value={manualRate}
              onChange={(event) => setManualRate(event.target.value)}
            />
            <p className="text-[11px] text-muted-foreground">
              {isBinance
                ? 'Initial rate is 1.00 (1 USD = 1 USDT). Binance Pay never uses live prices.'
                : 'Used when Live Rate is off. This is the USD value of one coin.'}
            </p>
          </div>

          {!isBinance && (
            <div className="space-y-1.5">
              <Label htmlFor="method-binance-pair">Binance pair</Label>
              <Input
                id="method-binance-pair"
                className="font-mono text-xs uppercase"
                value={binanceSymbol}
                onChange={(event) => setBinanceSymbol(event.target.value.toUpperCase())}
                placeholder="BTCUSDT"
                disabled={rateSource !== 'live'}
              />
              <p className="text-[11px] text-muted-foreground">
                Required for live rates. Use a pair quoted in USDT, e.g. TRXUSDT.
              </p>
            </div>
          )}
        </div>

        <div className="rounded-lg bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
          Active rate:{' '}
          <span className="font-semibold tabular-nums text-foreground">
            ${formatRate(previewActiveRate)}
          </span>
          {!isBinance && rateSource === 'live' && (
            <span>
              {' '}
              ·{' '}
              {method?.liveRateFetchedAt
                ? `as of ${new Date(method.liveRateFetchedAt).toLocaleString()}`
                : 'waiting for the next live refresh'}
            </span>
          )}
          {!isBinance && rateSource === 'live' && method?.liveRateError && (
            <span className="mt-1 block text-amber-600 dark:text-amber-400">
              Last live error: {method.liveRateError}
            </span>
          )}
        </div>
      </div>

      <div className="space-y-3 rounded-xl border border-border p-4">
        <div className="flex items-center gap-2">
          <Percent className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-medium text-foreground">Deposit fee</span>
        </div>
        <Segmented
          ariaLabel="Fee type"
          value={feeType}
          onChange={setFeeType}
          options={[
            { value: 'none', label: 'No fee' },
            { value: 'fixed', label: 'Fixed' },
            { value: 'percent', label: 'Percentage' },
          ]}
        />
        {feeType === 'fixed' && (
          <div className="space-y-1.5">
            <Label htmlFor="method-fee-fixed">Fixed fee (USD)</Label>
            <Input
              id="method-fee-fixed"
              inputMode="decimal"
              className="tabular-nums"
              value={feeFixed}
              onChange={(event) => setFeeFixed(event.target.value)}
            />
          </div>
        )}
        {feeType === 'percent' && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="method-fee-percent">Fee (%)</Label>
              <Input
                id="method-fee-percent"
                inputMode="decimal"
                className="tabular-nums"
                value={feePercent}
                onChange={(event) => setFeePercent(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="method-fee-min">Minimum fee (USD)</Label>
              <Input
                id="method-fee-min"
                inputMode="decimal"
                className="tabular-nums"
                value={feeMin}
                onChange={(event) => setFeeMin(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="method-fee-max">Maximum fee (USD)</Label>
              <Input
                id="method-fee-max"
                inputMode="decimal"
                className="tabular-nums"
                value={feeMax}
                onChange={(event) => setFeeMax(event.target.value)}
                placeholder="No cap"
              />
            </div>
          </div>
        )}
        <p className="text-[11px] text-muted-foreground">
          Fees are added on top of the deposit amount at quote time. With no fee configured the
          Buyer UI shows no fee text.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="method-memo">Memo / tag (optional)</Label>
          <Input
            id="method-memo"
            value={memo}
            onChange={(event) => setMemo(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="method-order">Display order</Label>
          <Input
            id="method-order"
            type="number"
            min={0}
            max={100}
            className="tabular-nums"
            value={sortOrder}
            onChange={(event) => setSortOrder(event.target.value)}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="method-instructions">Payment instructions</Label>
        <Textarea
          id="method-instructions"
          rows={3}
          value={instructions}
          onChange={(event) => setInstructions(event.target.value)}
        />
      </div>

      <div className="flex items-center justify-between gap-3 rounded-xl border border-border p-4">
        <div>
          <div className="text-sm font-medium text-foreground">Proof required</div>
          <div className="text-xs text-muted-foreground">
            Buyer must upload a screenshot/receipt in addition to the transaction reference.
          </div>
        </div>
        <Switch
          aria-label="Proof required"
          checked={proofRequired}
          onCheckedChange={setProofRequired}
        />
      </div>

      <div className="space-y-3 rounded-xl border border-border p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-sm font-medium text-foreground">Enabled</div>
            <div className="text-xs text-muted-foreground">
              Buyers can only select enabled methods.
            </div>
          </div>
          <Switch
            aria-label="Method enabled"
            checked={isEnabled}
            onCheckedChange={setIsEnabled}
          />
        </div>

        <label className="flex items-start gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={confirmTarget}
            onChange={(event) => setConfirmTarget(event.target.checked)}
          />
          {isBinance
            ? 'I confirm this Binance ID/email belongs to Social Vault.'
            : `I confirm this is the real ${network || 'network'} wallet address controlled by Social Vault.`}
        </label>

        {isEnabled && (
          <p className="flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Enabling shows these payment details to every Buyer. Verify them twice.
          </p>
        )}
      </div>

      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="button" onClick={() => void handleSave()} disabled={pending}>
          <Save className="h-4 w-4" />
          {pending ? 'Saving…' : isCreate ? 'Create method' : 'Save method'}
        </Button>
      </div>
    </div>
  );
}

function DepositSettingsCard() {
  const { data: settings, isPending } = useDepositSettingsQuery();
  const mutation = useUpdateDepositSettingsMutation();
  const [draft, setDraft] = React.useState<{ minutes: string; staleness: string } | null>(
    null
  );

  const minutes =
    draft?.minutes ?? (settings ? String(Math.round(settings.quoteDurationSeconds / 60)) : '');
  const staleness =
    draft?.staleness ??
    (settings ? String(Math.round(settings.liveRateMaxStalenessSeconds / 60)) : '');

  const handleSave = async () => {
    const minutesNumber = Number(minutes);
    const stalenessNumber = Number(staleness);
    if (!Number.isFinite(minutesNumber) || minutesNumber < 1 || minutesNumber > 1440) {
      toast.error('Quote duration must be between 1 and 1440 minutes.');
      return;
    }
    if (!Number.isFinite(stalenessNumber) || stalenessNumber < 1 || stalenessNumber > 1440) {
      toast.error('Live rate staleness must be between 1 and 1440 minutes.');
      return;
    }

    const result = await mutation.mutateAsync({
      rateUsdtUsd: settings?.rateUsdtUsd ?? 1,
      quoteDurationSeconds: Math.round(minutesNumber * 60),
      liveRateMaxStalenessSeconds: Math.round(stalenessNumber * 60),
    });
    if (result.ok) {
      setDraft(null);
      toast.success('Deposit settings saved');
    } else {
      toast.error('Settings were not saved', { description: result.message });
    }
  };

  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-display text-base font-semibold text-foreground">
            <Settings2 className="h-4 w-4 text-muted-foreground" />
            Deposit configuration
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Quote validity and live-rate freshness. Coin rates are configured per method below.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => void handleSave()}
          disabled={mutation.isPending || isPending}
        >
          <Save className="h-3.5 w-3.5" />
          {mutation.isPending ? 'Saving…' : 'Save settings'}
        </Button>
      </div>

      {isPending ? (
        <p className="mt-4 text-xs text-muted-foreground">Loading deposit settings…</p>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="deposit-quote-minutes">Quote duration (minutes)</Label>
            <Input
              id="deposit-quote-minutes"
              type="number"
              min={1}
              max={1440}
              className="tabular-nums"
              value={minutes}
              onChange={(event) =>
                setDraft({ minutes: event.target.value, staleness })
              }
            />
            <p className="text-[11px] text-muted-foreground">
              The Buyer countdown. Default is 10 minutes.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="deposit-live-staleness">Live rate max age (minutes)</Label>
            <Input
              id="deposit-live-staleness"
              type="number"
              min={1}
              max={1440}
              className="tabular-nums"
              value={staleness}
              onChange={(event) =>
                setDraft({ minutes, staleness: event.target.value })
              }
            />
            <p className="text-[11px] text-muted-foreground">
              A live-rate method is hidden from quotes when its Binance price is older than this.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

export function DepositMethodsView() {
  const { data: methods = [], isPending } = useDepositMethodsQuery();
  const refreshMutation = useRefreshCoinRatesMutation();
  const [editing, setEditing] = React.useState<DepositPaymentMethod | null>(null);
  const [creating, setCreating] = React.useState(false);

  const sheetOpen = creating || Boolean(editing);
  const hasLiveMethods = methods.some((method) => method.rateSource === 'live');

  const handleRefreshRates = async () => {
    const result = await refreshMutation.mutateAsync();
    if (!result.ok) {
      toast.error('Live rates were not refreshed', { description: result.message });
      return;
    }
    const ok = result.data.results.filter((item) => item.ok).length;
    const failed = result.data.results.filter((item) => !item.ok);
    if (result.data.results.length === 0) {
      toast.success('No live-rate methods to refresh');
    } else if (failed.length > 0) {
      toast.error(`${ok} rate(s) refreshed, ${failed.length} failed`, {
        description: failed
          .map((item) => `${item.symbol || 'pair'}: ${item.error ?? 'failed'}`)
          .join(' · '),
      });
    } else {
      toast.success(`${ok} live rate(s) refreshed`);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Deposit Methods"
        description="Tokens, networks, Binance Pay, fees, processing times, QR codes and quote settings."
      />

      <div className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
        Each method represents one token/network pair, or Binance Pay. Add a method to make a new
        token or network available to Buyers. Disabled methods are never shown. Editing a method
        does not change existing deposit requests.
      </div>

      <DepositSettingsCard />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-foreground">
            <Wallet className="h-4 w-4 text-muted-foreground" />
            Payment methods
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            {methods.length} configured · crypto transfers and Binance Pay
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hasLiveMethods && (
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleRefreshRates()}
              disabled={refreshMutation.isPending}
            >
              <RefreshCw
                className={refreshMutation.isPending ? 'h-4 w-4 animate-spin' : 'h-4 w-4'}
              />
              Refresh live rates
            </Button>
          )}
          <Button type="button" onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" />
            Add payment method
          </Button>
        </div>
      </div>

      {isPending ? (
        <div className="rounded-xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
          Loading deposit methods…
        </div>
      ) : methods.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-10 text-center">
          <QrCode className="mx-auto h-8 w-8 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium text-foreground">No payment methods yet.</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Add USDT TRC20, Binance Pay or any other token/network.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {methods.map((method) => (
            <MethodCard key={method.id} method={method} onEdit={() => setEditing(method)} />
          ))}
        </div>
      )}

      <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          Wallet crediting stays Owner-only: approval and rejection happen in{' '}
          <span className="font-medium text-foreground">Wallets &amp; Crypto</span> and are
          recorded in the wallet ledger.
        </p>
      </div>

      <Sheet
        open={sheetOpen}
        onOpenChange={(open) => {
          if (!open) {
            setEditing(null);
            setCreating(false);
          }
        }}
      >
        <SheetContent side="right" className="overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>
              {creating
                ? 'Add payment method'
                : editing
                  ? `Configure ${methodTitle(editing)}`
                  : 'Deposit method'}
            </SheetTitle>
            <SheetDescription>
              Real payment details only. The QR is generated from the saved address or a custom
              payload.
            </SheetDescription>
          </SheetHeader>

          {sheetOpen && (
            <MethodEditor
              key={editing?.id ?? 'new'}
              method={editing}
              onClose={() => {
                setEditing(null);
                setCreating(false);
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
