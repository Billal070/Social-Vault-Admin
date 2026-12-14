-- ============================================================================
-- Migration 038: Public wallet transaction references and descriptions
-- ============================================================================
-- wallet_transactions is append-only (immutable ledger). Instead of UPDATEing
-- historical rows, the public TXN- reference is a STORED GENERATED column
-- derived deterministically from the immutable, server-generated UUID. It is
-- therefore backfilled for history automatically and can never be regenerated
-- or drift. Internal UUID primary keys, amounts and balances are unchanged.
-- ============================================================================

ALTER TABLE public.wallet_transactions
  ADD COLUMN IF NOT EXISTS public_reference text
  GENERATED ALWAYS AS (
    'TXN-' || pg_catalog.upper(pg_catalog.substr(pg_catalog.md5(id::text), 1, 10))
  ) STORED;

CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_transactions_public_reference
  ON public.wallet_transactions (public_reference);

-- ---------------------------------------------------------------------------
-- Insert trigger: readable description built from order-item snapshots
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_wallet_transaction_public_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_description text;
  v_order_reference text;
BEGIN
  IF NEW.type = 'order_purchase' AND NEW.order_id IS NOT NULL THEN
    SELECT
      'Purchase: '
      || pg_catalog.string_agg(
           oi.product_title_snapshot || ' × ' || oi.quantity::text,
           ', ' ORDER BY oi.created_at
         )
      INTO v_description
    FROM public.order_items oi
    WHERE oi.order_id = NEW.order_id;

    SELECT o.reference INTO v_order_reference
    FROM public.orders o
    WHERE o.id = NEW.order_id;

    IF v_description IS NOT NULL THEN
      NEW.note := v_description
        || CASE WHEN v_order_reference IS NOT NULL THEN ' | Order: ' || v_order_reference ELSE '' END;
    END IF;
  ELSIF NEW.note IS NULL OR pg_catalog.btrim(NEW.note) = '' THEN
    NEW.note := CASE NEW.type
      WHEN 'crypto_deposit' THEN 'Wallet deposit'
      WHEN 'dispute_refund' THEN 'Dispute refund'
      WHEN 'owner_adjustment' THEN 'Owner wallet adjustment'
      ELSE 'Wallet transaction'
    END;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_wallet_transactions_public_fields ON public.wallet_transactions;
CREATE TRIGGER trg_wallet_transactions_public_fields
  BEFORE INSERT ON public.wallet_transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_wallet_transaction_public_fields();
