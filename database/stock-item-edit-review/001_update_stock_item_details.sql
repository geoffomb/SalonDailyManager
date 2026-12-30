-- SalonDailyManager Stage 2 — stock item details edit
-- REVIEW ONLY. DO NOT EXECUTE WITHOUT SEPARATE APPROVAL.
--
-- Adds:
--   1. Per-owner uniqueness for active stock item names, ignoring case/outer spaces.
--   2. A narrowly scoped authenticated RPC to update item name, category,
--      and minimum quantity only.
--
-- Does NOT modify stock quantities, buying_price, stock movements, sales,
-- sale cost snapshots, bank records, triggers, or RLS policies.

BEGIN;

DO $preflight$
BEGIN
  IF pg_catalog.to_regclass('public.stock_items') IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.stock_items does not exist.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = 'public.stock_items'::pg_catalog.regclass
      AND a.attname = 'id' AND NOT a.attisdropped
  ) OR NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = 'public.stock_items'::pg_catalog.regclass
      AND a.attname = 'created_by' AND NOT a.attisdropped
  ) OR NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = 'public.stock_items'::pg_catalog.regclass
      AND a.attname = 'item_name' AND NOT a.attisdropped
  ) OR NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = 'public.stock_items'::pg_catalog.regclass
      AND a.attname = 'category' AND NOT a.attisdropped
  ) OR NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = 'public.stock_items'::pg_catalog.regclass
      AND a.attname = 'minimum_quantity' AND NOT a.attisdropped
  ) OR NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = 'public.stock_items'::pg_catalog.regclass
      AND a.attname = 'is_active' AND NOT a.attisdropped
  ) THEN
    RAISE EXCEPTION 'Preflight failed: stock_items is missing one or more required columns.';
  END IF;

  IF pg_catalog.to_regclass('public.stock_items_owner_active_name_uidx') IS NOT NULL THEN
    RAISE EXCEPTION 'Preflight failed: index name public.stock_items_owner_active_name_uidx already exists.';
  END IF;

  IF pg_catalog.to_regprocedure(
    'public.update_stock_item_details(uuid,text,text,numeric)'
  ) IS NOT NULL THEN
    RAISE EXCEPTION 'Preflight failed: update_stock_item_details(uuid,text,text,numeric) already exists.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.stock_items si
    WHERE si.is_active IS TRUE
      AND si.created_by IS NOT NULL
    GROUP BY si.created_by, pg_catalog.lower(pg_catalog.btrim(si.item_name))
    HAVING pg_catalog.count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Preflight failed: duplicate active item names exist for at least one owner.';
  END IF;
END;
$preflight$;

-- This index is the concurrency-safe enforcement mechanism. Even if two
-- sessions attempt the same name at once, PostgreSQL permits only one row.
-- The scope is per owner and active items only.
CREATE UNIQUE INDEX stock_items_owner_active_name_uidx
ON public.stock_items (
  created_by,
  (pg_catalog.lower(pg_catalog.btrim(item_name)))
)
WHERE is_active IS TRUE
  AND created_by IS NOT NULL;

CREATE FUNCTION public.update_stock_item_details(
  p_stock_item_id uuid,
  p_item_name text,
  p_category text,
  p_minimum_quantity numeric
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_updated_id uuid;
  v_item_name text;
  v_category text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.';
  END IF;

  IF p_stock_item_id IS NULL THEN
    RAISE EXCEPTION 'A stock item is required.';
  END IF;

  v_item_name := pg_catalog.btrim(COALESCE(p_item_name, ''));

  IF v_item_name = '' THEN
    RAISE EXCEPTION 'Item name is required.';
  END IF;

  IF p_minimum_quantity IS NULL
     OR p_minimum_quantity < 0
     OR p_minimum_quantity <> pg_catalog.round(p_minimum_quantity, 2) THEN
    RAISE EXCEPTION 'Minimum quantity must be zero or greater with no more than 2 decimal places.';
  END IF;

  v_category := NULLIF(
    pg_catalog.btrim(COALESCE(p_category, '')),
    ''
  );

  -- Friendly duplicate check. The unique index above remains the final
  -- protection against concurrent requests.
  IF EXISTS (
    SELECT 1
    FROM public.stock_items si
    WHERE si.created_by = v_user_id
      AND si.is_active IS TRUE
      AND si.id <> p_stock_item_id
      AND pg_catalog.lower(pg_catalog.btrim(si.item_name))
          = pg_catalog.lower(v_item_name)
  ) THEN
    RAISE EXCEPTION 'Another active stock item already has this name.';
  END IF;

  UPDATE public.stock_items
  SET item_name = v_item_name,
      category = v_category,
      minimum_quantity = p_minimum_quantity
  WHERE id = p_stock_item_id
    AND created_by = v_user_id
    AND is_active IS TRUE
  RETURNING id INTO v_updated_id;

  IF v_updated_id IS NULL THEN
    RAISE EXCEPTION 'Stock item was not found, is inactive, or does not belong to the signed-in user.';
  END IF;

  RETURN v_updated_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.update_stock_item_details(uuid,text,text,numeric)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.update_stock_item_details(uuid,text,text,numeric)
TO authenticated;

COMMIT;
