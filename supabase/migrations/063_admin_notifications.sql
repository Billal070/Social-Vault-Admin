-- ============================================================================
-- Migration 063: Admin notification center (Owner-facing)
-- ============================================================================
-- Owner alerts are created by exception-safe triggers on real business
-- events. A notification failure can never roll back the business operation.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.admin_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL,
  title text NOT NULL,
  message text NOT NULL DEFAULT '',
  severity text NOT NULL DEFAULT 'info',
  record_type text,
  record_id uuid,
  href text NOT NULL,
  dedupe_key text NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admin_notifications_event_type_check CHECK (event_type ~ '^[a-z0-9_.-]{2,64}$'),
  CONSTRAINT admin_notifications_title_check CHECK (char_length(title) BETWEEN 1 AND 160),
  CONSTRAINT admin_notifications_message_check CHECK (char_length(message) <= 1000),
  CONSTRAINT admin_notifications_severity_check CHECK (severity IN ('info','warning','critical')),
  CONSTRAINT admin_notifications_href_check CHECK (href ~ '^/'),
  CONSTRAINT admin_notifications_dedupe_key_key UNIQUE (dedupe_key)
);

CREATE INDEX IF NOT EXISTS admin_notifications_created_idx
  ON public.admin_notifications (created_at DESC);
CREATE INDEX IF NOT EXISTS admin_notifications_unread_idx
  ON public.admin_notifications (created_at DESC) WHERE read_at IS NULL;

ALTER TABLE public.admin_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS admin_notifications_owner_select ON public.admin_notifications;
CREATE POLICY admin_notifications_owner_select
  ON public.admin_notifications FOR SELECT TO authenticated
  USING (public.is_owner());

GRANT SELECT ON public.admin_notifications TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.notify_admin(
  p_event_type text,
  p_title text,
  p_message text,
  p_severity text,
  p_record_type text,
  p_record_id uuid,
  p_href text,
  p_dedupe_key text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF p_dedupe_key IS NULL OR p_href IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.admin_notifications (
    event_type, title, message, severity, record_type, record_id, href, dedupe_key
  )
  VALUES (
    p_event_type,
    pg_catalog.left(p_title, 160),
    pg_catalog.left(COALESCE(p_message, ''), 1000),
    CASE WHEN p_severity IN ('info','warning','critical') THEN p_severity ELSE 'info' END,
    p_record_type,
    p_record_id,
    p_href,
    p_dedupe_key
  )
  ON CONFLICT (dedupe_key) DO NOTHING;
EXCEPTION
  WHEN OTHERS THEN
    RAISE WARNING 'notify_admin failed for %: %', p_event_type, SQLERRM;
END;
$function$;

REVOKE ALL ON FUNCTION public.notify_admin(text, text, text, text, text, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.notify_admin(text, text, text, text, text, uuid, text, text) TO service_role;

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_notify_order_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.notify_admin(
      'order.new', 'New order received',
      'Order ' || NEW.reference || ' for $' ||
        pg_catalog.to_char(NEW.total_usd_cents / 100.0, 'FM999999990.00') ||
        ' was placed and needs fulfillment.',
      'info', 'order', NEW.id, '/orders', 'admin-order:' || NEW.id::text
    );
  ELSIF NEW.fulfillment_status = 'flagged'
        AND NEW.fulfillment_status IS DISTINCT FROM OLD.fulfillment_status THEN
    PERFORM public.notify_admin(
      'order.flagged', 'Order flagged',
      'Order ' || NEW.reference || ' was flagged and needs Owner review.',
      'warning', 'order', NEW.id, '/orders', 'admin-order:flagged:' || NEW.id::text
    );
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_admin_notify_order ON public.orders;
CREATE TRIGGER trg_admin_notify_order
  AFTER INSERT OR UPDATE OF fulfillment_status ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.admin_notify_order_event();

-- ---------------------------------------------------------------------------
-- Deposits
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_notify_deposit_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_ref text;
BEGIN
  v_ref := COALESCE(NEW.public_deposit_reference, pg_catalog.left(NEW.id::text, 8));

  IF TG_OP = 'INSERT' THEN
    PERFORM public.notify_admin(
      'deposit.new', 'New deposit awaiting review',
      'Deposit ' || v_ref || ' for $' ||
        pg_catalog.to_char(NEW.expected_usd_cents / 100.0, 'FM999999990.00') ||
        ' needs verification.',
      'warning', 'crypto_deposit_request', NEW.id, '/wallets', 'admin-deposit:' || NEW.id::text
    );
  ELSIF NEW.status = 'flagged' AND NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM public.notify_admin(
      'deposit.flagged', 'Deposit flagged',
      'Deposit ' || v_ref || ' was flagged and needs Owner attention.',
      'warning', 'crypto_deposit_request', NEW.id, '/wallets',
      'admin-deposit:flagged:' || NEW.id::text
    );
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_admin_notify_deposit ON public.crypto_deposit_requests;
CREATE TRIGGER trg_admin_notify_deposit
  AFTER INSERT OR UPDATE OF status ON public.crypto_deposit_requests
  FOR EACH ROW EXECUTE FUNCTION public.admin_notify_deposit_event();

CREATE OR REPLACE FUNCTION public.admin_notify_deposit_cancelled()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  PERFORM public.notify_admin(
    'deposit.cancelled', 'Deposit cancelled by buyer',
    'Deposit quote ' || NEW.public_reference || ' ($' ||
      pg_catalog.to_char(NEW.usd_cents / 100.0, 'FM999999990.00') ||
      ') was cancelled. No wallet funds moved.',
    'info', 'deposit_cancellation', NEW.id, '/wallets',
    'admin-deposit-cancelled:' || NEW.id::text
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_admin_notify_deposit_cancelled ON public.deposit_cancellations;
CREATE TRIGGER trg_admin_notify_deposit_cancelled
  AFTER INSERT ON public.deposit_cancellations
  FOR EACH ROW EXECUTE FUNCTION public.admin_notify_deposit_cancelled();

-- ---------------------------------------------------------------------------
-- Support
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_notify_support_ticket()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_urgent boolean := NEW.priority::text IN ('high', 'urgent');
BEGIN
  PERFORM public.notify_admin(
    'support.new', 'New support ticket',
    'Ticket "' || pg_catalog.left(NEW.subject, 80) || '" was opened' ||
      CASE WHEN v_urgent THEN ' with ' || NEW.priority::text || ' priority.' ELSE '.' END,
    CASE WHEN v_urgent THEN 'warning' ELSE 'info' END,
    'support_ticket', NEW.id, '/support', 'admin-ticket:' || NEW.id::text
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_admin_notify_support_ticket ON public.support_tickets;
CREATE TRIGGER trg_admin_notify_support_ticket
  AFTER INSERT ON public.support_tickets
  FOR EACH ROW EXECUTE FUNCTION public.admin_notify_support_ticket();

CREATE OR REPLACE FUNCTION public.admin_notify_support_message()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_priority text;
  v_subject text;
  v_message_count int;
BEGIN
  IF NEW.sender_role <> 'buyer' THEN
    RETURN NEW;
  END IF;

  -- The first message is part of "New support ticket"; do not notify twice.
  SELECT count(*) INTO v_message_count FROM public.ticket_messages m WHERE m.ticket_id = NEW.ticket_id;
  IF v_message_count <= 1 THEN
    RETURN NEW;
  END IF;

  SELECT t.priority::text, t.subject INTO v_priority, v_subject
  FROM public.support_tickets t WHERE t.id = NEW.ticket_id;

  PERFORM public.notify_admin(
    'support.buyer_message', 'New buyer message',
    'Buyer replied on "' || pg_catalog.left(COALESCE(v_subject, 'a support ticket'), 80) || '".',
    CASE WHEN v_priority IN ('high', 'urgent') THEN 'warning' ELSE 'info' END,
    'support_ticket', NEW.ticket_id, '/support', 'admin-ticket-msg:' || NEW.id::text
  );
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_admin_notify_support_message ON public.ticket_messages;
CREATE TRIGGER trg_admin_notify_support_message
  AFTER INSERT ON public.ticket_messages
  FOR EACH ROW EXECUTE FUNCTION public.admin_notify_support_message();

-- ---------------------------------------------------------------------------
-- Inventory, fulfillment and integrations
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.admin_notify_stock_event()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_title text;
  v_threshold int;
BEGIN
  IF NEW.source <> 'checkout' THEN
    RETURN NEW;
  END IF;

  SELECT p.title, p.low_stock_threshold INTO v_title, v_threshold
  FROM public.products p WHERE p.id = NEW.product_id;

  IF NEW.quantity_after = 0 AND NEW.quantity_before > 0 THEN
    PERFORM public.notify_admin(
      'inventory.out_of_stock', 'Product out of stock',
      COALESCE(v_title, 'A product') || ' is now out of stock.',
      'critical', 'product', NEW.product_id, '/products', 'admin-stock:out:' || NEW.id::text
    );
  ELSIF NEW.quantity_after > 0
        AND NEW.quantity_after <= COALESCE(v_threshold, 0)
        AND NEW.quantity_before > COALESCE(v_threshold, 0) THEN
    PERFORM public.notify_admin(
      'inventory.low_stock', 'Product low on stock',
      COALESCE(v_title, 'A product') || ' has only ' || NEW.quantity_after ||
        ' left (threshold ' || COALESCE(v_threshold, 0) || ').',
      'warning', 'product', NEW.product_id, '/products', 'admin-stock:low:' || NEW.id::text
    );
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_admin_notify_stock ON public.product_stock_adjustments;
CREATE TRIGGER trg_admin_notify_stock
  AFTER INSERT ON public.product_stock_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.admin_notify_stock_event();

CREATE OR REPLACE FUNCTION public.admin_notify_fulfillment_failed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  v_ref text;
BEGIN
  IF NEW.status = 'failed' AND NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT o.reference INTO v_ref FROM public.orders o WHERE o.id = NEW.order_id;
    PERFORM public.notify_admin(
      'fulfillment.failed', 'Fulfillment failed',
      'Automatic fulfillment failed for order ' || COALESCE(v_ref, '') || ' after ' ||
        NEW.attempts || ' attempt(s).' ||
        CASE WHEN NEW.last_error IS NOT NULL THEN ' ' || pg_catalog.left(NEW.last_error, 160) ELSE '' END,
      'critical', 'order', NEW.order_id, '/orders',
      'admin-fulfillment-failed:' || NEW.id::text || ':' || NEW.attempts
    );
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_admin_notify_fulfillment_failed ON public.fulfillment_jobs;
CREATE TRIGGER trg_admin_notify_fulfillment_failed
  AFTER UPDATE OF status ON public.fulfillment_jobs
  FOR EACH ROW EXECUTE FUNCTION public.admin_notify_fulfillment_failed();

CREATE OR REPLACE FUNCTION public.admin_notify_sheets_error()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
BEGIN
  IF NEW.last_error IS NOT NULL AND NEW.last_error IS DISTINCT FROM OLD.last_error THEN
    PERFORM public.notify_admin(
      'integration.sheets_error', 'Google Sheets integration error',
      'Sync source "' || pg_catalog.left(NEW.label, 60) || '": ' || pg_catalog.left(NEW.last_error, 180),
      'warning', 'inventory_sync_source', NEW.id, '/delivery-types',
      'admin-sheets-error:' || NEW.id::text || ':' || pg_catalog.left(md5(NEW.last_error), 12)
    );
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_admin_notify_sheets_error ON public.inventory_sync_sources;
CREATE TRIGGER trg_admin_notify_sheets_error
  AFTER UPDATE OF last_error ON public.inventory_sync_sources
  FOR EACH ROW EXECUTE FUNCTION public.admin_notify_sheets_error();

-- Realtime delivery of new Admin notifications (RLS still applies per subscriber).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'admin_notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.admin_notifications;
  END IF;
END;
$$;
