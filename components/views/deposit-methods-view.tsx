'use client';

import * as React from 'react';
import { AlertTriangle, QrCode, Save } from 'lucide-react';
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
  useDepositMethodsQuery,
  useUpdateDepositMethodMutation,
} from '@/lib/queries/admin-queries';
import type { DepositPaymentMethod } from '@/lib/types/admin';

function MethodCard({
  method,
  onEdit,
}: {
  method: DepositPaymentMethod;
  onEdit: () => void;
}) {
  return (
    <div className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-foreground">
            USDT · {method.networkDisplayName}
          </h2>
          <p className="font-mono text-[11px] text-muted-foreground">
            {method.asset} / {method.network}
          </p>
        </div>
        <span
          className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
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
            <img
              src={method.qrDataUrl}
              alt={`${method.network} deposit address QR`}
              className="h-full w-full object-contain"
            />
          ) : (
            <div className="flex flex-col items-center gap-1 text-muted-foreground">
              <QrCode className="h-7 w-7" />
              <span className="px-2 text-center text-[10px]">QR after a real address is saved</span>
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-2 text-xs">
          <div>
            <p className="text-muted-foreground">Wallet address</p>
            <p className="break-all font-mono text-foreground">
              {method.walletAddress || 'Not configured'}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <p className="text-muted-foreground">Minimum</p>
              <p className="tabular-nums text-foreground">{formatUsdCents(method.minUsdCents)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Maximum</p>
              <p className="tabular-nums text-foreground">{formatUsdCents(method.maxUsdCents)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Proof</p>
              <p className="text-foreground">{method.proofRequired ? 'Required' : 'Optional'}</p>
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

function MethodEditor({
  method,
  onClose,
}: {
  method: DepositPaymentMethod;
  onClose: () => void;
}) {
  const updateMutation = useUpdateDepositMethodMutation();

  const [walletAddress, setWalletAddress] = React.useState(method.walletAddress ?? '');
  const [qrPayload, setQrPayload] = React.useState(method.qrPayload ?? '');
  const [memo, setMemo] = React.useState(method.memo ?? '');
  const [instructions, setInstructions] = React.useState(method.instructions);
  const [minUsd, setMinUsd] = React.useState((method.minUsdCents / 100).toFixed(2));
  const [maxUsd, setMaxUsd] = React.useState((method.maxUsdCents / 100).toFixed(2));
  const [proofRequired, setProofRequired] = React.useState(method.proofRequired);
  const [isEnabled, setIsEnabled] = React.useState(method.isEnabled);
  const [sortOrder, setSortOrder] = React.useState(String(method.sortOrder));
  const [confirmAddress, setConfirmAddress] = React.useState(false);

  const addressError = validateDepositAddress(method.network, walletAddress);
  const canEnable = !addressError && confirmAddress;

  const handleSave = async () => {
    const minCents = Math.round(Number(minUsd) * 100);
    const maxCents = Math.round(Number(maxUsd) * 100);

    if (!Number.isFinite(minCents) || minCents < 20) {
      toast.error('Minimum deposit must be at least $0.20.');
      return;
    }
    if (!Number.isFinite(maxCents) || maxCents <= minCents) {
      toast.error('Maximum must be greater than the minimum.');
      return;
    }
    if (isEnabled && !canEnable) {
      toast.error('Confirm the real wallet address before enabling this method.');
      return;
    }

    const result = await updateMutation.mutateAsync({
      methodId: method.id,
      input: {
        walletAddress,
        qrPayload,
        memo,
        instructions,
        minUsdCents: minCents,
        maxUsdCents: maxCents,
        proofRequired,
        isEnabled,
        sortOrder: Number(sortOrder) || 0,
      },
    });

    if (result.ok) {
      toast.success(`${method.network} method saved`);
      onClose();
    } else {
      toast.error('Method was not saved', { description: result.message });
    }
  };

  return (
    <div className="mt-4 space-y-5">
      <div className="space-y-1.5">
        <Label htmlFor="method-address">Real wallet address ({method.network})</Label>
        <Input
          id="method-address"
          className="font-mono text-xs"
          value={walletAddress}
          onChange={(event) => setWalletAddress(event.target.value.trim())}
          placeholder={method.network === 'TRC20' ? 'T...' : '0x...'}
        />
        <FieldError message={walletAddress ? (addressError ?? undefined) : undefined} />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="method-qr">QR payload (optional)</Label>
        <Input
          id="method-qr"
          className="font-mono text-xs"
          value={qrPayload}
          onChange={(event) => setQrPayload(event.target.value)}
          placeholder="Defaults to the wallet address"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
            Buyer must upload a screenshot/receipt in addition to the TXID.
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
            disabled={!isEnabled && !canEnable}
          />
        </div>

        <label className="flex items-start gap-2 text-xs text-muted-foreground">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={confirmAddress}
            onChange={(event) => setConfirmAddress(event.target.checked)}
          />
          I confirm this is the real {method.network} wallet address controlled by Social Vault.
        </label>

        {isEnabled && (
          <p className="flex items-start gap-1.5 text-xs text-amber-600 dark:text-amber-400">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Enabling shows this address and QR to every Buyer. Verify it twice.
          </p>
        )}
      </div>

      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          onClick={() => void handleSave()}
          disabled={updateMutation.isPending}
        >
          <Save className="h-4 w-4" />
          {updateMutation.isPending ? 'Saving…' : 'Save method'}
        </Button>
      </div>
    </div>
  );
}

export function DepositMethodsView() {
  const { data: methods = [], isPending } = useDepositMethodsQuery();
  const [editing, setEditing] = React.useState<DepositPaymentMethod | null>(null);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Deposit Methods"
        description="Owner-only USDT TRC20 and BEP20 configuration. The fixed rate is 1 USDT = $1.00."
      />

      <div className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-xs text-muted-foreground">
        Both methods stay disabled until a real wallet address is saved and explicitly
        confirmed. Buyers never see a disabled method. Editing or disabling a method does not
        change existing deposit requests.
      </div>

      {isPending ? (
        <div className="rounded-xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
          Loading deposit methods…
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {methods.map((method) => (
            <MethodCard
              key={method.id}
              method={method}
              onEdit={() => setEditing(method)}
            />
          ))}
        </div>
      )}

      <Sheet
        open={Boolean(editing)}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      >
        <SheetContent side="right" className="sm:max-w-xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle>
              Configure {editing ? `USDT ${editing.network}` : 'Deposit Method'}
            </SheetTitle>
            <SheetDescription>
              Real addresses only. The QR is generated from the saved address or custom payload.
            </SheetDescription>
          </SheetHeader>

          {editing && (
            <MethodEditor
              key={editing.id}
              method={editing}
              onClose={() => setEditing(null)}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
