-- ============================================================================
-- Migration 059: Product images and dynamic specifications
-- ============================================================================
-- Storefront display content only. Nothing here touches stock_quantity,
-- delivery mappings, order snapshots or fulfillment.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Product images
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.product_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  storage_path text NOT NULL,
  alt_text text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  is_primary boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT product_images_storage_path_key UNIQUE (storage_path),
  CONSTRAINT product_images_sort_order_check CHECK (sort_order >= 0),
  CONSTRAINT product_images_alt_text_check CHECK (char_length(alt_text) <= 200),
  CONSTRAINT product_images_storage_path_check CHECK (storage_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]+$')
);

CREATE INDEX IF NOT EXISTS product_images_product_order_idx
  ON public.product_images (product_id, sort_order);
CREATE UNIQUE INDEX IF NOT EXISTS product_images_one_primary_idx
  ON public.product_images (product_id) WHERE is_primary;

DROP TRIGGER IF EXISTS trg_product_images_touch ON public.product_images;
CREATE TRIGGER trg_product_images_touch
  BEFORE UPDATE ON public.product_images
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

ALTER TABLE public.product_images ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS product_images_anon_select_storefront ON public.product_images;
CREATE POLICY product_images_anon_select_storefront
  ON public.product_images FOR SELECT TO anon
  USING (EXISTS (
    SELECT 1 FROM public.products p
    JOIN public.categories c ON c.id = p.category_id
    WHERE p.id = product_id
      AND p.status IN ('active', 'out_of_stock')
      AND c.is_visible
  ));

DROP POLICY IF EXISTS product_images_authenticated_select_storefront ON public.product_images;
CREATE POLICY product_images_authenticated_select_storefront
  ON public.product_images FOR SELECT TO authenticated
  USING (public.is_owner() OR EXISTS (
    SELECT 1 FROM public.products p
    JOIN public.categories c ON c.id = p.category_id
    WHERE p.id = product_id
      AND p.status IN ('active', 'out_of_stock')
      AND c.is_visible
  ));

DROP POLICY IF EXISTS product_images_owner_write ON public.product_images;
CREATE POLICY product_images_owner_write
  ON public.product_images FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

GRANT SELECT ON public.product_images TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Product specifications
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.product_specs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  label text NOT NULL,
  value text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT product_specs_label_check CHECK (char_length(btrim(label)) BETWEEN 1 AND 60),
  CONSTRAINT product_specs_value_check CHECK (char_length(btrim(value)) BETWEEN 1 AND 500),
  CONSTRAINT product_specs_sort_order_check CHECK (sort_order >= 0),
  CONSTRAINT product_specs_label_unique UNIQUE (product_id, label)
);

CREATE INDEX IF NOT EXISTS product_specs_product_order_idx
  ON public.product_specs (product_id, sort_order);

DROP TRIGGER IF EXISTS trg_product_specs_touch ON public.product_specs;
CREATE TRIGGER trg_product_specs_touch
  BEFORE UPDATE ON public.product_specs
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE OR REPLACE FUNCTION public.enforce_product_spec_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF TG_OP = 'INSERT'
     AND (SELECT count(*) FROM public.product_specs s WHERE s.product_id = NEW.product_id) >= 40 THEN
    RAISE EXCEPTION 'A product can have at most 40 specifications.' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_product_specs_limit ON public.product_specs;
CREATE TRIGGER trg_product_specs_limit
  BEFORE INSERT ON public.product_specs
  FOR EACH ROW EXECUTE FUNCTION public.enforce_product_spec_limit();

ALTER TABLE public.product_specs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS product_specs_anon_select_storefront ON public.product_specs;
CREATE POLICY product_specs_anon_select_storefront
  ON public.product_specs FOR SELECT TO anon
  USING (EXISTS (
    SELECT 1 FROM public.products p
    JOIN public.categories c ON c.id = p.category_id
    WHERE p.id = product_id
      AND p.status IN ('active', 'out_of_stock')
      AND c.is_visible
  ));

DROP POLICY IF EXISTS product_specs_authenticated_select_storefront ON public.product_specs;
CREATE POLICY product_specs_authenticated_select_storefront
  ON public.product_specs FOR SELECT TO authenticated
  USING (public.is_owner() OR EXISTS (
    SELECT 1 FROM public.products p
    JOIN public.categories c ON c.id = p.category_id
    WHERE p.id = product_id
      AND p.status IN ('active', 'out_of_stock')
      AND c.is_visible
  ));

DROP POLICY IF EXISTS product_specs_owner_write ON public.product_specs;
CREATE POLICY product_specs_owner_write
  ON public.product_specs FOR ALL TO authenticated
  USING (public.is_owner())
  WITH CHECK (public.is_owner());

GRANT SELECT ON public.product_specs TO anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Private image bucket: published storefront images only
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_storefront_product_image(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.product_images pi
    JOIN public.products p ON p.id = pi.product_id
    JOIN public.categories c ON c.id = p.category_id
    WHERE pi.storage_path = p_name
      AND p.status IN ('active', 'out_of_stock')
      AND c.is_visible
  );
$function$;

REVOKE ALL ON FUNCTION public.is_storefront_product_image(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_storefront_product_image(text) TO anon, authenticated, service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'product-images',
  'product-images',
  false,
  2097152,
  ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS product_images_storage_anon_read ON storage.objects;
CREATE POLICY product_images_storage_anon_read
  ON storage.objects FOR SELECT TO anon
  USING (bucket_id = 'product-images' AND public.is_storefront_product_image(name));

DROP POLICY IF EXISTS product_images_storage_authenticated_read ON storage.objects;
CREATE POLICY product_images_storage_authenticated_read
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'product-images'
    AND (public.is_storefront_product_image(name) OR public.is_owner())
  );

DROP POLICY IF EXISTS product_images_storage_owner_insert ON storage.objects;
CREATE POLICY product_images_storage_owner_insert
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'product-images' AND public.is_owner());

DROP POLICY IF EXISTS product_images_storage_owner_update ON storage.objects;
CREATE POLICY product_images_storage_owner_update
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'product-images' AND public.is_owner())
  WITH CHECK (bucket_id = 'product-images' AND public.is_owner());

DROP POLICY IF EXISTS product_images_storage_owner_delete ON storage.objects;
CREATE POLICY product_images_storage_owner_delete
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'product-images' AND public.is_owner());
