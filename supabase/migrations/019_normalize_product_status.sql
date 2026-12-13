-- ============================================================================
-- Migration 019: Normalize product availability status to current stock
-- ============================================================================
-- Status rules introduced with manual stock management are enforced on every
-- create/update/adjustment, but rows created before the migration still carried
-- a stale 'active' status at zero stock (and vice versa). This one-time,
-- idempotent normalization aligns stored status with the authoritative
-- products.stock_quantity value without touching prices or delivery data.
-- ============================================================================

UPDATE public.products
SET status = 'out_of_stock'
WHERE stock_quantity <= 0
  AND status = 'active';

UPDATE public.products
SET status = 'active'
WHERE stock_quantity > 0
  AND status = 'out_of_stock';
