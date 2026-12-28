-- SalonDailyManager Stage 2 — stock item details edit rollback
-- REVIEW ONLY. DO NOT EXECUTE WITHOUT SEPARATE APPROVAL.
--
-- Removes only the Stage 2 RPC and active-name unique index.
-- Does not delete or alter stock item/business records.

BEGIN;

DO $preflight$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION
      'Rollback stopped: run as postgres; current role is %.', current_user;
  END IF;

  IF pg_catalog.to_regclass('public.stock_items_owner_active_name_uidx') IS NULL THEN
    RAISE EXCEPTION 'Rollback stopped: expected Stage 2 index is missing.';
  END IF;

  IF pg_catalog.to_regprocedure(
    'public.update_stock_item_details(uuid,text,text,numeric)'
  ) IS NULL THEN
    RAISE EXCEPTION 'Rollback stopped: expected Stage 2 function is missing.';
  END IF;
END;
$preflight$;

DROP FUNCTION public.update_stock_item_details(uuid,text,text,numeric);
DROP INDEX public.stock_items_owner_active_name_uidx;

COMMIT;
