-- ============================================================================
-- Migration 060: Category images and icons
-- ============================================================================
-- Storefront display content for categories. Product, stock, delivery and
-- order data are untouched.
-- ============================================================================

ALTER TABLE public.categories
  ADD COLUMN IF NOT EXISTS image_path text,
  ADD COLUMN IF NOT EXISTS icon text;

COMMENT ON COLUMN public.categories.image_path IS
  'Private storage object path in the category-images bucket for a custom category image.';
COMMENT ON COLUMN public.categories.icon IS
  'Icon key shown when no custom category image is configured.';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'categories_icon_check'
      AND conrelid = 'public.categories'::regclass
  ) THEN
    ALTER TABLE public.categories
      ADD CONSTRAINT categories_icon_check
      CHECK (icon IS NULL OR icon ~ '^[a-z0-9-]{2,32}$');
  END IF;
END;
$$;

-- Buyers may only mint signed URLs for images of visible categories.
CREATE OR REPLACE FUNCTION public.is_visible_category_image(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.categories c
    WHERE c.image_path = p_name
      AND c.is_visible
  );
$function$;

REVOKE ALL ON FUNCTION public.is_visible_category_image(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_visible_category_image(text) TO anon, authenticated, service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'category-images',
  'category-images',
  false,
  2097152,
  ARRAY['image/png', 'image/jpeg', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS category_images_storage_anon_read ON storage.objects;
CREATE POLICY category_images_storage_anon_read
  ON storage.objects FOR SELECT TO anon
  USING (bucket_id = 'category-images' AND public.is_visible_category_image(name));

DROP POLICY IF EXISTS category_images_storage_authenticated_read ON storage.objects;
CREATE POLICY category_images_storage_authenticated_read
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'category-images'
    AND (public.is_visible_category_image(name) OR public.is_owner())
  );

DROP POLICY IF EXISTS category_images_storage_owner_insert ON storage.objects;
CREATE POLICY category_images_storage_owner_insert
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'category-images' AND public.is_owner());

DROP POLICY IF EXISTS category_images_storage_owner_update ON storage.objects;
CREATE POLICY category_images_storage_owner_update
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'category-images' AND public.is_owner())
  WITH CHECK (bucket_id = 'category-images' AND public.is_owner());

DROP POLICY IF EXISTS category_images_storage_owner_delete ON storage.objects;
CREATE POLICY category_images_storage_owner_delete
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'category-images' AND public.is_owner());
