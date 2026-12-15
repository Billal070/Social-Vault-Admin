-- ============================================================================
-- Migration 061: Persistent Buyer notifications
-- ============================================================================
-- Notifications are created by exception-safe database triggers on real
-- business events (orders, deposits, wallet ledger, support), never by
-- frontend clicks. A failure can never roll back the business operation.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  type text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  href text,
  dedupe_key text NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notifications_type_check CHECK (type ~ '^[a-z0-9_.-]{2,64}$'),
  CONSTRAINT notifications_title_check CHECK (char_length(title) BETWEEN 1 AND 160),
  CONSTRAINT notifications_body_check CHECK (char_length(body) <= 1000),
  CONSTRAINT notifications_href_check CHECK (href IS NULL OR href ~ '^/'),
  CONSTRAINT notifications_dedupe_key_key UNIQUE (dedupe_key)
);

CREATE INDEX IF NOT EXISTS notifications_user_created_idx
  ON public.notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_user_unread_idx
  ON public.notifications (user_id) WHERE read_at IS NULL;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notifications_select_own ON public.notifications;
CREATE POLICY notifications_select_own
  ON public.notifications FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS notifications_update_own ON public.notifications;
CREATE POLICY notifications_update_own
  ON public.notifications FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

GRANT SELECT ON public.notifications TO authenticated, service_role;
-- Buyers can only flip read_at; inserts happen through the secure helper below.
GRANT UPDATE (read_at) ON public.notifications TO authenticated;

CREATE OR REPLACE FUNCTION public.notify_buyer(
  p_user_id uuid,
  p_type text,
  p_title text,
  p_body text,
  p_href text,
  p_dedupe_key text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF p_user_id IS NULL OR p_dedupe_key IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.notifications (user_id, type, title, body, href, dedupe_key)
  VALUES (
    p_user_id,
    p_type,
    pg_catalog.left(p_title, 160),
    pg_catalog.left(COALESCE(p_body, ''), 1000),
    p_href,
    p_dedupe_key
  )
  ON CONFLICT (dedupe_key) DO NOTHING;
EXCEPTION
  WHEN OTHERS THEN
    -- A notification failure must never roll back the business operation.
    RAISE WARNING 'notify_buyer failed for %: %', p_type, SQLERRM;
END;
$function$;

REVOKE ALL ON FUNCTION public.notify_buyer(uuid, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.notify_buyer(uuid, text, text, text, text, text) TO service_role;

-- ---------------------------------------------------------------------------
-- Event triggers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.notify_order_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_type text;
  v_title text;
  v_body text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.notify_buyer(
      NEW.user_id,
      'order.placed',
      'Order placed',
      'Your order ' || NEW.reference || ' has been placed successfully.',
      '/orders/' || NEW.id::text,
      'order:' || NEW.id::text || ':placed'
    );
    RETURN NEW;
  END IF;

  IF NEW.fulfillment_status IS NOT DISTINCT FROM OLD.fulfillment_status THEN
    RETURN NEW;
  END IF;

  CASE NEW.fulfillment_status
    WHEN 'pending_delivery' THEN
      v_type := 'order.processing';
      v_title := 'Order processing';
      v_body := 'Your order ' || NEW.reference || ' is being prepared for delivery.';
    WHEN 'delivered' THEN
      v_type := 'order.delivered';
      v_title := 'Order delivered';
      v_body := 'Your order ' || NEW.reference || ' has been delivered. Open your order to download the files.';
    WHEN 'replaced' THEN
      v_type := 'order.replaced';
      v_title := 'Order replaced';
      v_body := 'A replacement was issued for your order ' || NEW.reference || '.';
    WHEN 'refunded' THEN
      v_type := 'order.refunded';
      v_title := 'Refund completed';
      v_body := 'Your order ' || NEW.reference || ' was refunded to your USD wallet.';
    WHEN 'flagged' THEN
      v_type := 'order.flagged';
      v_title := 'Order under review';
      v_body := 'Your order ' || NEW.reference || ' is being reviewed by our team.';
    ELSE
      RETURN NEW;
  END CASE;

  PERFORM public.notify_buyer(
    NEW.user_id,
    v_type,
    v_title,
    v_body,
    '/orders/' || NEW.id::text,
    'order:' || NEW.id::text || ':status:' || NEW.fulfillment_status::text
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_notify_order ON public.orders;
CREATE TRIGGER trg_notify_order
  AFTER INSERT OR UPDATE OF fulfillment_status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.notify_order_event();

CREATE OR REPLACE FUNCTION public.notify_deposit_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_type text;
  v_title text;
  v_body text;
  v_amount bigint;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  v_amount := COALESCE(NEW.approved_usd_cents, NEW.expected_usd_cents, 0);

  CASE NEW.status
    WHEN 'approved' THEN
      v_type := 'deposit.approved';
      v_title := 'Deposit approved';
      v_body := 'Your deposit ' || COALESCE(NEW.public_deposit_reference, '') ||
        ' ($' || pg_catalog.to_char(v_amount / 100.0, 'FM999999990.00') ||
        ') was approved and credited to your USD wallet.';
    WHEN 'rejected' THEN
      v_type := 'deposit.rejected';
      v_title := 'Deposit rejected';
      v_body := 'Your deposit ' || COALESCE(NEW.public_deposit_reference, '') ||
        ' was rejected. No funds were credited. Contact support if you need help.';
    WHEN 'flagged' THEN
      v_type := 'deposit.flagged';
      v_title := 'Deposit under review';
      v_body := 'Your deposit ' || COALESCE(NEW.public_deposit_reference, '') ||
        ' is being reviewed by our team.';
    ELSE
      RETURN NEW;
  END CASE;

  PERFORM public.notify_buyer(
    NEW.user_id,
    v_type,
    v_title,
    v_body,
    '/wallet/deposits',
    'deposit:' || NEW.id::text || ':status:' || NEW.status::text
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_notify_deposit ON public.crypto_deposit_requests;
CREATE TRIGGER trg_notify_deposit
  AFTER UPDATE OF status ON public.crypto_deposit_requests
  FOR EACH ROW EXECUTE FUNCTION public.notify_deposit_event();

CREATE OR REPLACE FUNCTION public.notify_wallet_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_title text;
BEGIN
  -- Crypto deposit credits are announced by the deposit approval event.
  CASE NEW.type::text
    WHEN 'order_refund' THEN v_title := 'Wallet refund credited';
    WHEN 'dispute_refund' THEN v_title := 'Dispute refund credited';
    WHEN 'owner_adjustment' THEN v_title := 'Wallet balance adjusted';
    ELSE RETURN NEW;
  END CASE;

  PERFORM public.notify_buyer(
    NEW.user_id,
    'wallet.' || NEW.type::text,
    v_title,
    'Your USD wallet was updated: $' ||
      pg_catalog.to_char(ABS(NEW.amount_usd_cents) / 100.0, 'FM999999990.00') || '.',
    '/wallet/transactions',
    'wallet:' || NEW.id::text
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_notify_wallet ON public.wallet_transactions;
CREATE TRIGGER trg_notify_wallet
  AFTER INSERT ON public.wallet_transactions
  FOR EACH ROW EXECUTE FUNCTION public.notify_wallet_event();

CREATE OR REPLACE FUNCTION public.notify_ticket_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_buyer uuid;
BEGIN
  IF NEW.sender_role <> 'owner' THEN
    RETURN NEW;
  END IF;

  SELECT t.buyer_user_id INTO v_buyer FROM public.support_tickets t WHERE t.id = NEW.ticket_id;
  PERFORM public.notify_buyer(
    v_buyer,
    'support.reply',
    'New support reply',
    'Our team replied to your support ticket. Open support to read the message.',
    '/dashboard/support',
    'ticket-message:' || NEW.id::text
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_notify_ticket_message ON public.ticket_messages;
CREATE TRIGGER trg_notify_ticket_message
  AFTER INSERT ON public.ticket_messages
  FOR EACH ROW EXECUTE FUNCTION public.notify_ticket_message();

CREATE OR REPLACE FUNCTION public.notify_ticket_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_title text;
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  CASE NEW.status
    WHEN 'awaiting_buyer' THEN v_title := 'Support needs your reply';
    WHEN 'resolved' THEN v_title := 'Support ticket resolved';
    ELSE RETURN NEW;
  END CASE;

  PERFORM public.notify_buyer(
    NEW.buyer_user_id,
    'support.status',
    v_title,
    'Ticket "' || NEW.subject || '" is now ' || replace(NEW.status::text, '_', ' ') || '.',
    '/dashboard/support',
    'ticket:' || NEW.id::text || ':status:' || NEW.status::text
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_notify_ticket_status ON public.support_tickets;
CREATE TRIGGER trg_notify_ticket_status
  AFTER UPDATE OF status ON public.support_tickets
  FOR EACH ROW EXECUTE FUNCTION public.notify_ticket_status();
