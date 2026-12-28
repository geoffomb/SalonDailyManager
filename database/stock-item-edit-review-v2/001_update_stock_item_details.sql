-- SalonDailyManager Stage 2 — stock item details edit
-- REVIEW ONLY. DO NOT EXECUTE WITHOUT SEPARATE APPROVAL.
--
-- Adds:
--   1. Per-owner uniqueness for active stock item names, ignoring case/outer spaces.
--   2. A narrowly scoped authenticated RPC to update item name, category,
--      and minimum quantity only.
--
-- Does NOT modify stock quantities, buying_price, opening quantity, stock
-- movements, sales, sale cost snapshots, bank records, triggers, or RLS policies.

BEGIN;

DO $preflight$
DECLARE
  v_table_oid regclass;
  v_table_owner name;
  v_force_rls boolean;
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION
      'Preflight failed: run this review migration as postgres; current role is %.',
      current_user;
  END IF;

  v_table_oid := pg_catalog.to_regclass('public.stock_items');
  IF v_table_oid IS NULL THEN
    RAISE EXCEPTION 'Preflight failed: public.stock_items does not exist.';
  END IF;

  SELECT pg_catalog.pg_get_userbyid(c.relowner), c.relforcerowsecurity
    INTO v_table_owner, v_force_rls
  FROM pg_catalog.pg_class c
  WHERE c.oid = v_table_oid;

  IF v_table_owner <> current_user THEN
    RAISE EXCEPTION
      'Preflight failed: stock_items owner is %, but current role is %.',
      v_table_owner, current_user;
  END IF;

  IF v_force_rls THEN
    RAISE EXCEPTION
      'Preflight failed: stock_items has FORCE ROW LEVEL SECURITY enabled.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = v_table_oid AND a.attname = 'id'
      AND NOT a.attisdropped AND a.attnotnull
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) = 'uuid'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = v_table_oid AND a.attname = 'created_by'
      AND NOT a.attisdropped AND a.attnotnull
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) = 'uuid'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = v_table_oid AND a.attname = 'item_name'
      AND NOT a.attisdropped AND a.attnotnull
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) = 'text'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = v_table_oid AND a.attname = 'category'
      AND NOT a.attisdropped AND NOT a.attnotnull
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) = 'text'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = v_table_oid AND a.attname = 'minimum_quantity'
      AND NOT a.attisdropped AND a.attnotnull
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) = 'numeric(12,2)'
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    WHERE a.attrelid = v_table_oid AND a.attname = 'is_active'
      AND NOT a.attisdropped AND a.attnotnull
      AND pg_catalog.format_type(a.atttypid, a.atttypmod) = 'boolean'
  ) THEN
    RAISE EXCEPTION
      'Preflight failed: stock_items column types/nullability differ from the reviewed TEST schema.';
  END IF;

  IF pg_catalog.to_regclass('public.stock_items_owner_active_name_uidx') IS NOT NULL THEN
    RAISE EXCEPTION
      'Preflight failed: index public.stock_items_owner_active_name_uidx already exists.';
  END IF;

  IF pg_catalog.to_regprocedure(
    'public.update_stock_item_details(uuid,text,text,numeric)'
  ) IS NOT NULL THEN
    RAISE EXCEPTION
      'Preflight failed: update_stock_item_details(uuid,text,text,numeric) already exists.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.stock_items si
    WHERE si.is_active IS TRUE
    GROUP BY si.created_by, pg_catalog.lower(pg_catalog.btrim(si.item_name))
    HAVING pg_catalog.count(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Preflight failed: duplicate active item names exist for at least one owner.';
  END IF;
END;
$preflight$;

-- The unique index is the concurrency-safe enforcement mechanism.
-- TEST schema confirms created_by is NOT NULL; no NULL-owner rows are excluded.
CREATE UNIQUE INDEX stock_items_owner_active_name_uidx
ON public.stock_items (
  created_by,
  (pg_catalog.lower(pg_catalog.btrim(item_name)))
)
WHERE is_active IS TRUE;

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
     OR p_minimum_quantity <> pg_catalog.round(p_minimum_quantity, 2)
     OR p_minimum_quantity > 9999999999.99 THEN
    RAISE EXCEPTION
      'Minimum quantity must be between 0 and 9999999999.99 with no more than 2 decimal places.';
  END IF;

  v_category := NULLIF(
    pg_catalog.btrim(COALESCE(p_category, '')),
    ''
  );

  -- Friendly sequential-conflict check. The unique index remains the
  -- final protection against concurrent create/edit requests.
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

  BEGIN
    UPDATE public.stock_items
    SET item_name = v_item_name,
        category = v_category,
        minimum_quantity = p_minimum_quantity
    WHERE id = p_stock_item_id
      AND created_by = v_user_id
      AND is_active IS TRUE
    RETURNING id INTO v_updated_id;
  EXCEPTION
    WHEN unique_violation THEN
      RAISE EXCEPTION 'Another active stock item already has this name.'
        USING ERRCODE = '23505';
  END;

  IF v_updated_id IS NULL THEN
    RAISE EXCEPTION
      'Stock item was not found, is inactive, or does not belong to the signed-in user.';
  END IF;

  RETURN v_updated_id;
END;
$function$;

-- Creation under the preflight-verified postgres role makes postgres the owner.
REVOKE ALL ON FUNCTION public.update_stock_item_details(uuid,text,text,numeric)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.update_stock_item_details(uuid,text,text,numeric)
TO authenticated;

COMMIT;
