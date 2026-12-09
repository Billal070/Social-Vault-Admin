-- ============================================================================
-- Migration 005: Orders, Locked 1:1 Allocations, Durable Outbox, Delivery Files,
--                Crypto Deposits, Immutable USD Ledger, Disputes, Support & Audit
-- ============================================================================

-- Coupons & Redemptions
CREATE TABLE IF NOT EXISTS public.coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9_-]{3,32}$'),
  discount_type public.coupon_discount_type NOT NULL,
  discount_value integer NOT NULL CHECK (
    discount_value > 0
    AND (discount_type <> 'percentage' OR discount_value <= 100)
  ),
  min_spend_usd_cents integer NOT NULL DEFAULT 0 CHECK (min_spend_usd_cents >= 0),
  redemption_count integer NOT NULL DEFAULT 0 CHECK (redemption_count >= 0),
  max_redemptions integer CHECK (max_redemptions IS NULL OR max_redemptions > 0),
  status public.coupon_status NOT NULL DEFAULT 'active',
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT chk_coupons_redemption_cap CHECK (
    max_redemptions IS NULL OR redemption_count <= max_redemptions
  )
);

DROP TRIGGER IF EXISTS trg_coupons_touch_updated_at ON public.coupons;
CREATE TRIGGER trg_coupons_touch_updated_at
  BEFORE UPDATE ON public.coupons
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- Orders (declares UNIQUE (id, user_id) for composite ownership FK on private_delivery_files)
CREATE TABLE IF NOT EXISTS public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference text NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  idempotency_key text NOT NULL,
  subtotal_usd_cents bigint NOT NULL CHECK (subtotal_usd_cents >= 0),
  discount_usd_cents bigint NOT NULL DEFAULT 0 CHECK (discount_usd_cents >= 0),
  total_usd_cents bigint NOT NULL CHECK (total_usd_cents >= 0),
  coupon_id uuid REFERENCES public.coupons (id) ON DELETE SET NULL,
  fulfillment_status public.order_fulfillment_status NOT NULL DEFAULT 'pending_delivery',
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT uq_orders_id_user_id UNIQUE (id, user_id),
  CONSTRAINT uq_orders_user_idempotency UNIQUE (user_id, idempotency_key),
  CONSTRAINT chk_orders_totals CHECK (subtotal_usd_cents - discount_usd_cents = total_usd_cents)
);

CREATE INDEX IF NOT EXISTS idx_orders_user_created ON public.orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status_created ON public.orders (fulfillment_status, created_at DESC);

DROP TRIGGER IF EXISTS trg_orders_touch_updated_at ON public.orders;
CREATE TRIGGER trg_orders_touch_updated_at
  BEFORE UPDATE ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

CREATE TABLE IF NOT EXISTS public.coupon_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_id uuid NOT NULL REFERENCES public.coupons (id) ON DELETE RESTRICT,
  order_id uuid NOT NULL REFERENCES public.orders (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  discount_applied_usd_cents bigint NOT NULL CHECK (discount_applied_usd_cents >= 0),
  redeemed_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT uq_coupon_redemptions_coupon_order UNIQUE (coupon_id, order_id)
);

-- Order Items (declares UNIQUE (id, order_id) for composite FK on order_item_allocations)
CREATE TABLE IF NOT EXISTS public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders (id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products (id) ON DELETE RESTRICT,
  product_title_snapshot text NOT NULL,
  unit_price_usd_cents integer NOT NULL CHECK (unit_price_usd_cents > 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  warranty_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT uq_order_items_id_order_id UNIQUE (id, order_id)
);

CREATE INDEX IF NOT EXISTS idx_order_items_order ON public.order_items (order_id);

-- Disputes
CREATE TABLE IF NOT EXISTS public.disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders (id) ON DELETE RESTRICT,
  buyer_user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  reason text NOT NULL,
  amount_usd_cents bigint NOT NULL CHECK (amount_usd_cents >= 0),
  status public.dispute_status NOT NULL DEFAULT 'open',
  resolution_note text,
  resolved_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  resolved_at timestamptz,
  opened_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT fk_disputes_order_buyer
    FOREIGN KEY (order_id, buyer_user_id)
    REFERENCES public.orders (id, user_id)
    ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_disputes_status_opened ON public.disputes (status, opened_at DESC);
CREATE INDEX IF NOT EXISTS idx_disputes_order ON public.disputes (order_id);

DROP TRIGGER IF EXISTS trg_disputes_touch_updated_at ON public.disputes;
CREATE TRIGGER trg_disputes_touch_updated_at
  BEFORE UPDATE ON public.disputes
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- ============================================================================
-- Correction #3: Strict 1:1 Allocation Integrity & Row-Locked Quantity Guard
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.order_item_allocations (
  vault_item_id uuid PRIMARY KEY REFERENCES public.vault_items (id) ON DELETE RESTRICT,
  order_item_id uuid NOT NULL,
  order_id uuid NOT NULL,
  allocation_kind public.allocation_kind NOT NULL DEFAULT 'initial',
  dispute_id uuid REFERENCES public.disputes (id) ON DELETE RESTRICT,
  allocated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT fk_allocations_order_item_order
    FOREIGN KEY (order_item_id, order_id)
    REFERENCES public.order_items (id, order_id)
    ON DELETE RESTRICT,
  CONSTRAINT chk_allocations_kind_dispute CHECK (
    (allocation_kind = 'initial' AND dispute_id IS NULL)
    OR (allocation_kind = 'replacement' AND dispute_id IS NOT NULL)
  )
);

-- At most one replacement allocation per dispute
CREATE UNIQUE INDEX IF NOT EXISTS idx_allocations_dispute_unique
  ON public.order_item_allocations (dispute_id)
  WHERE dispute_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_allocations_order_item_kind
  ON public.order_item_allocations (order_item_id, allocation_kind);

CREATE INDEX IF NOT EXISTS idx_allocations_order_id
  ON public.order_item_allocations (order_id);

-- Row-locked BEFORE INSERT trigger preventing concurrent over-allocation,
-- cross-product mismatch, and invalid dispute replacements.
CREATE OR REPLACE FUNCTION public.enforce_allocation_integrity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_item_product_id uuid;
  v_item_quantity integer;
  v_vault_product_id uuid;
  v_existing_initial_count integer;
  v_dispute_order_id uuid;
  v_dispute_status public.dispute_status;
BEGIN
  -- Serialize concurrent allocations against the parent order_items row
  SELECT oi.product_id, oi.quantity
    INTO v_item_product_id, v_item_quantity
  FROM public.order_items oi
  WHERE oi.id = NEW.order_item_id
    AND oi.order_id = NEW.order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order item % does not belong to order %.', NEW.order_item_id, NEW.order_id
      USING ERRCODE = '23503';
  END IF;

  -- Confirm the allocated vault item belongs to the exact same product
  SELECT vi.product_id
    INTO v_vault_product_id
  FROM public.vault_items vi
  WHERE vi.id = NEW.vault_item_id;

  IF NOT FOUND OR v_vault_product_id <> v_item_product_id THEN
    RAISE EXCEPTION 'Vault item % does not match order item product %.', NEW.vault_item_id, v_item_product_id
      USING ERRCODE = '23514';
  END IF;

  IF NEW.allocation_kind = 'initial' THEN
    SELECT pg_catalog.count(*)::integer
      INTO v_existing_initial_count
    FROM public.order_item_allocations a
    WHERE a.order_item_id = NEW.order_item_id
      AND a.allocation_kind = 'initial';

    IF v_existing_initial_count >= v_item_quantity THEN
      RAISE EXCEPTION 'Initial allocation count (%) cannot exceed order item quantity (%).',
        v_existing_initial_count + 1, v_item_quantity
        USING ERRCODE = '23514';
    END IF;
  ELSE
    -- Replacement allocations must reference an approved/active dispute on the exact same order
    SELECT d.order_id, d.status
      INTO v_dispute_order_id, v_dispute_status
    FROM public.disputes d
    WHERE d.id = NEW.dispute_id
    FOR UPDATE;

    IF NOT FOUND OR v_dispute_order_id <> NEW.order_id THEN
      RAISE EXCEPTION 'Replacement allocation dispute % does not match order %.', NEW.dispute_id, NEW.order_id
        USING ERRCODE = '23514';
    END IF;

    IF v_dispute_status NOT IN ('open', 'under_review', 'resolved_replaced') THEN
      RAISE EXCEPTION 'Dispute % with status % is not eligible for replacement allocation.',
        NEW.dispute_id, v_dispute_status
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_order_item_allocations_integrity ON public.order_item_allocations;
CREATE TRIGGER trg_order_item_allocations_integrity
  BEFORE INSERT ON public.order_item_allocations
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_allocation_integrity();

-- ============================================================================
-- Correction #2: Private Delivery Files with Composite Ownership FK
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.private_delivery_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL,
  buyer_user_id uuid NOT NULL,
  delivery_version integer NOT NULL DEFAULT 1 CHECK (delivery_version >= 1),
  storage_bucket text NOT NULL DEFAULT 'private-deliveries'
    CHECK (storage_bucket = 'private-deliveries'),
  storage_path text NOT NULL UNIQUE,
  file_name text NOT NULL,
  mime_type text NOT NULL DEFAULT 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  sha256_checksum text NOT NULL,
  uploaded_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  revoked_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT fk_private_delivery_files_order_buyer
    FOREIGN KEY (order_id, buyer_user_id)
    REFERENCES public.orders (id, user_id)
    ON DELETE RESTRICT,
  CONSTRAINT uq_private_delivery_files_order_version
    UNIQUE (order_id, delivery_version)
);

CREATE INDEX IF NOT EXISTS idx_private_delivery_files_lookup
  ON public.private_delivery_files (storage_bucket, storage_path, buyer_user_id);

DROP TRIGGER IF EXISTS trg_private_delivery_files_touch_updated_at ON public.private_delivery_files;
CREATE TRIGGER trg_private_delivery_files_touch_updated_at
  BEFORE UPDATE ON public.private_delivery_files
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- ============================================================================
-- Correction #4: Durable Transactional Outbox & HMAC Nonce Replay Store
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.fulfillment_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders (id) ON DELETE CASCADE,
  dispute_id uuid REFERENCES public.disputes (id) ON DELETE SET NULL,
  job_type public.fulfillment_job_type NOT NULL DEFAULT 'initial_order',
  delivery_version integer NOT NULL DEFAULT 1 CHECK (delivery_version >= 1),
  idempotency_key text NOT NULL UNIQUE,
  status public.fulfillment_job_status NOT NULL DEFAULT 'pending',
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 8 CHECK (max_attempts >= 1),
  next_retry_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  lease_token uuid,
  locked_at timestamptz,
  lease_expires_at timestamptz,
  locked_by text,
  storage_object_path text,
  last_error text,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_fulfillment_jobs_pending_due
  ON public.fulfillment_jobs (status, next_retry_at ASC)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_fulfillment_jobs_expired_lease
  ON public.fulfillment_jobs (status, lease_expires_at ASC)
  WHERE status = 'processing';

CREATE INDEX IF NOT EXISTS idx_fulfillment_jobs_order
  ON public.fulfillment_jobs (order_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_fulfillment_jobs_touch_updated_at ON public.fulfillment_jobs;
CREATE TRIGGER trg_fulfillment_jobs_touch_updated_at
  BEFORE UPDATE ON public.fulfillment_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- Post-HMAC replay-protection nonces (inserted ONLY after signature verification)
CREATE TABLE IF NOT EXISTS public.internal_request_nonces (
  nonce text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_internal_request_nonces_expires
  ON public.internal_request_nonces (expires_at);

-- ============================================================================
-- Crypto Deposits (Unique Normalized Tx Hash Across ALL Statuses) & USD Ledger
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.crypto_deposit_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  crypto_asset text NOT NULL,
  network text NOT NULL,
  tx_hash text NOT NULL,
  destination_address text NOT NULL,
  expected_usd_cents bigint NOT NULL CHECK (expected_usd_cents > 0),
  approved_usd_cents bigint CHECK (approved_usd_cents IS NULL OR approved_usd_cents > 0),
  status public.crypto_deposit_status NOT NULL DEFAULT 'pending_review',
  owner_review_note text,
  reviewed_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  submitted_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

-- Enforce global uniqueness on normalized (network, tx_hash) across ALL statuses
CREATE UNIQUE INDEX IF NOT EXISTS idx_crypto_deposits_normalized_tx_unique
  ON public.crypto_deposit_requests (lower(btrim(network)), lower(btrim(tx_hash)));

CREATE INDEX IF NOT EXISTS idx_crypto_deposits_status_submitted
  ON public.crypto_deposit_requests (status, submitted_at DESC);

DROP TRIGGER IF EXISTS trg_crypto_deposits_touch_updated_at ON public.crypto_deposit_requests;
CREATE TRIGGER trg_crypto_deposits_touch_updated_at
  BEFORE UPDATE ON public.crypto_deposit_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- Immutable append-only USD wallet ledger
CREATE TABLE IF NOT EXISTS public.wallet_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  type public.wallet_transaction_type NOT NULL,
  amount_usd_cents bigint NOT NULL CHECK (amount_usd_cents <> 0),
  balance_after_usd_cents bigint NOT NULL CHECK (balance_after_usd_cents >= 0),
  reference text NOT NULL,
  deposit_request_id uuid REFERENCES public.crypto_deposit_requests (id) ON DELETE RESTRICT,
  order_id uuid REFERENCES public.orders (id) ON DELETE RESTRICT,
  dispute_id uuid REFERENCES public.disputes (id) ON DELETE RESTRICT,
  note text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_user_created
  ON public.wallet_transactions (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_wallet_transactions_type_created
  ON public.wallet_transactions (type, created_at DESC);

DROP TRIGGER IF EXISTS trg_wallet_transactions_immutable ON public.wallet_transactions;
CREATE TRIGGER trg_wallet_transactions_immutable
  BEFORE UPDATE OR DELETE ON public.wallet_transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_mutation();

-- ============================================================================
-- Support Tickets, Announcements & Immutable Audit Logs
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  order_id uuid REFERENCES public.orders (id) ON DELETE SET NULL,
  subject text NOT NULL,
  status public.ticket_status NOT NULL DEFAULT 'open',
  priority public.ticket_priority NOT NULL DEFAULT 'normal',
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_support_tickets_status_updated
  ON public.support_tickets (status, updated_at DESC);

DROP TRIGGER IF EXISTS trg_support_tickets_touch_updated_at ON public.support_tickets;
CREATE TRIGGER trg_support_tickets_touch_updated_at
  BEFORE UPDATE ON public.support_tickets
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

CREATE TABLE IF NOT EXISTS public.ticket_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES public.support_tickets (id) ON DELETE CASCADE,
  sender_user_id uuid NOT NULL REFERENCES public.profiles (id) ON DELETE RESTRICT,
  sender_role public.user_role NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_ticket_messages_ticket_created
  ON public.ticket_messages (ticket_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  message text NOT NULL,
  tone public.announcement_tone NOT NULL DEFAULT 'info',
  is_published boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

DROP TRIGGER IF EXISTS trg_announcements_touch_updated_at ON public.announcements;
CREATE TRIGGER trg_announcements_touch_updated_at
  BEFORE UPDATE ON public.announcements
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_updated_at();

-- Immutable append-only audit log
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES public.profiles (id) ON DELETE SET NULL,
  category public.audit_event_category NOT NULL,
  action text NOT NULL,
  target_entity text NOT NULL,
  sensitivity public.audit_sensitivity NOT NULL DEFAULT 'standard',
  ip_address text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_category_created
  ON public.audit_logs (category, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created
  ON public.audit_logs (created_at DESC);

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_mutation();
