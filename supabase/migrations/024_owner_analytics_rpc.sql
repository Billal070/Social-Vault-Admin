-- ============================================================================
-- Migration 024: Owner analytics aggregation RPC
-- ============================================================================
-- One SECURITY DEFINER call returns every Phase 8 dashboard metric so the
-- Admin API never has to pull whole tables into the browser or server memory.
--
-- Metric definitions (all amounts in USD cents):
--   * Order revenue: SUM(orders.total_usd_cents) for orders created inside the
--     range whose fulfillment_status is pending_delivery/delivered/replaced.
--     Refunded and flagged orders are excluded. Crypto deposits, wallet
--     top-ups and owner adjustments are NEVER revenue.
--   * Orders: every order created inside the range.
--   * Failed deliveries: orders flagged inside the range plus fulfillment
--     jobs that ended in 'failed' inside the range.
--   * Wallet liability: SUM(wallets.balance_usd_cents) across buyer wallets
--     (current snapshot, not a range figure).
--   * Available stock: SUM(GREATEST(products.stock_quantity, 0)) over
--     non-archived listings (Admin-managed stock only).
--   * Low stock: non-archived listings with 0 < stock <= low_stock_threshold.
--   * Pending deposits: crypto_deposit_requests in pending_review/flagged
--     (counted, never treated as revenue).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_owner_analytics(
  p_from timestamp with time zone,
  p_to timestamp with time zone,
  p_timezone text DEFAULT 'UTC'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_from timestamptz := p_from;
  v_to timestamptz := p_to;
  v_tz text := COALESCE(NULLIF(pg_catalog.btrim(p_timezone), ''), 'UTC');
  v_first_day date;
  v_last_day date;
BEGIN
  IF NOT public.is_authorized_owner_caller() THEN
    RAISE EXCEPTION 'Owner authorization required.' USING ERRCODE = '42501';
  END IF;

  IF v_from IS NULL OR v_to IS NULL OR v_to <= v_from THEN
    RAISE EXCEPTION 'A valid date range is required.' USING ERRCODE = '22023';
  END IF;

  IF v_to - v_from > interval '366 days' THEN
    RAISE EXCEPTION 'Date range must be 366 days or fewer.' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names tz WHERE tz.name = v_tz) THEN
    RAISE EXCEPTION 'Unknown timezone: %', v_tz USING ERRCODE = '22023';
  END IF;

  v_first_day := (v_from AT TIME ZONE v_tz)::date;
  v_last_day := ((v_to - interval '1 microsecond') AT TIME ZONE v_tz)::date;

  RETURN jsonb_build_object(
    'range', jsonb_build_object('from', v_from, 'to', v_to, 'timezone', v_tz),

    'rangeMetrics', (
      SELECT jsonb_build_object(
        'revenueUsdCents', COALESCE(
          SUM(o.total_usd_cents) FILTER (
            WHERE o.fulfillment_status IN ('pending_delivery', 'delivered', 'replaced')
          ), 0
        ),
        'ordersCount', COUNT(*),
        'paidOrdersCount', COUNT(*) FILTER (
          WHERE o.fulfillment_status IN ('pending_delivery', 'delivered', 'replaced')
        ),
        'deliveredOrdersCount', COUNT(*) FILTER (
          WHERE o.fulfillment_status IN ('delivered', 'replaced')
        ),
        'failedDeliveriesCount', COUNT(*) FILTER (WHERE o.fulfillment_status = 'flagged')
      )
      FROM public.orders o
      WHERE o.created_at >= v_from AND o.created_at < v_to
    ),

    'snapshotMetrics', jsonb_build_object(
      'totalCustomers', (SELECT COUNT(*) FROM public.profiles p WHERE p.role = 'buyer'),
      'newCustomersCount', (
        SELECT COUNT(*) FROM public.profiles p
        WHERE p.role = 'buyer' AND p.created_at >= v_from AND p.created_at < v_to
      ),
      'pendingDepositsCount', (
        SELECT COUNT(*) FROM public.crypto_deposit_requests d
        WHERE d.status IN ('pending_review', 'flagged')
      ),
      'pendingDepositsUsdCents', (
        SELECT COALESCE(SUM(d.expected_usd_cents), 0) FROM public.crypto_deposit_requests d
        WHERE d.status IN ('pending_review', 'flagged')
      ),
      'pendingOrdersCount', (
        SELECT COUNT(*) FROM public.orders o WHERE o.fulfillment_status = 'pending_delivery'
      ),
      'walletLiabilityUsdCents', (
        SELECT COALESCE(SUM(w.balance_usd_cents), 0)
        FROM public.wallets w
        JOIN public.profiles p ON p.id = w.user_id
        WHERE p.role = 'buyer'
      ),
      'availableStockUnits', (
        SELECT COALESCE(SUM(GREATEST(p.stock_quantity, 0)), 0)
        FROM public.products p
        WHERE p.status IN ('active', 'out_of_stock')
      ),
      'lowStockProductsCount', (
        SELECT COUNT(*) FROM public.products p
        WHERE p.status IN ('active', 'out_of_stock')
          AND p.stock_quantity > 0
          AND p.stock_quantity <= p.low_stock_threshold
      ),
      'outOfStockProductsCount', (
        SELECT COUNT(*) FROM public.products p
        WHERE p.status IN ('active', 'out_of_stock') AND p.stock_quantity <= 0
      ),
      'failedJobsCount', (
        SELECT COUNT(*) FROM public.fulfillment_jobs j
        WHERE j.status = 'failed' AND j.created_at >= v_from AND j.created_at < v_to
      )
    ),

    'dailySeries', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'date', d.day,
          'revenueUsdCents', COALESCE(a.revenue, 0),
          'ordersCount', COALESCE(a.orders_count, 0)
        )
        ORDER BY d.day
      )
      FROM pg_catalog.generate_series(v_first_day, v_last_day, interval '1 day') AS d(day)
      LEFT JOIN (
        SELECT
          ((o.created_at AT TIME ZONE v_tz))::date AS day,
          SUM(o.total_usd_cents) FILTER (
            WHERE o.fulfillment_status IN ('pending_delivery', 'delivered', 'replaced')
          ) AS revenue,
          COUNT(*) AS orders_count
        FROM public.orders o
        WHERE o.created_at >= v_from AND o.created_at < v_to
        GROUP BY 1
      ) a ON a.day = d.day::date
    ), '[]'::jsonb),

    'productPerformance', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'productId', t.product_id,
          'title', t.title,
          'unitsSold', t.units,
          'revenueUsdCents', t.revenue
        )
        ORDER BY t.revenue DESC
      )
      FROM (
        SELECT
          oi.product_id,
          MAX(oi.product_title_snapshot) AS title,
          SUM(oi.quantity) AS units,
          SUM(oi.unit_price_usd_cents * oi.quantity) AS revenue
        FROM public.order_items oi
        JOIN public.orders o ON o.id = oi.order_id
        WHERE o.created_at >= v_from AND o.created_at < v_to
          AND o.fulfillment_status IN ('pending_delivery', 'delivered', 'replaced')
        GROUP BY oi.product_id
        ORDER BY revenue DESC
        LIMIT 10
      ) t
    ), '[]'::jsonb),

    'recentOrders', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'reference', r.reference,
          'buyerEmail', r.email,
          'totalUsdCents', r.total,
          'fulfillmentStatus', r.fulfillment_status,
          'createdAt', r.created_at
        )
        ORDER BY r.created_at DESC
      )
      FROM (
        SELECT o.id, o.reference, o.total_usd_cents AS total, o.fulfillment_status,
               o.created_at, COALESCE(p.email, 'unknown') AS email
        FROM public.orders o
        LEFT JOIN public.profiles p ON p.id = o.user_id
        ORDER BY o.created_at DESC
        LIMIT 8
      ) r
    ), '[]'::jsonb),

    'recentActivity', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'type', r.type,
          'amountUsdCents', r.amount,
          'note', r.note,
          'buyerEmail', r.email,
          'createdAt', r.created_at
        )
        ORDER BY r.created_at DESC
      )
      FROM (
        SELECT wt.id, wt.type, wt.amount_usd_cents AS amount, COALESCE(wt.note, '') AS note,
               wt.created_at, COALESCE(p.email, 'unknown') AS email
        FROM public.wallet_transactions wt
        LEFT JOIN public.profiles p ON p.id = wt.user_id
        ORDER BY wt.created_at DESC
        LIMIT 8
      ) r
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_owner_analytics(timestamptz, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_owner_analytics(timestamptz, timestamptz, text) TO service_role;
