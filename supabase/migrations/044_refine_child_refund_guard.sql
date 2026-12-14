-- ============================================================================
-- Migration 044: Allow partial child delivery when only some types refunded
-- ============================================================================
-- A child order can contain several Account Types. Refunding one type must not
-- block delivering another. Only a fully refunded child is barred from being
-- marked delivered; per-file protection stays in
-- guard_refunded_delivery_file().
-- ============================================================================

CREATE OR REPLACE FUNCTION public.guard_child_delivery_after_refund()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.delivery_status = 'delivered' AND OLD.delivery_status IS DISTINCT FROM 'delivered' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.order_items oi
      WHERE oi.child_order_id = NEW.id AND oi.refunded_quantity < oi.quantity
    ) THEN
      RAISE EXCEPTION 'Cannot mark a fully refunded platform child order delivered.'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
