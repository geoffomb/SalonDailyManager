-- SalonDailyManager
-- Stage 1 rollback / disable script
-- CORRECTED REVIEW DRAFT ONLY. Do not execute without separate approval.
-- This script is fail-closed. It never deletes sales, stock movements,
-- snapshots, bank transactions, or stock items.

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.sales') IS NULL
     OR to_regclass('public.stock_movements') IS NULL
     OR to_regclass('public.stock_items') IS NULL
     OR to_regclass('public.sale_cost_snapshots') IS NULL
     OR to_regclass('public.stock_cost_baselines') IS NULL THEN
    RAISE EXCEPTION 'Expected application, snapshot, or baseline tables are missing; rollback stopped.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.stock_movements
    WHERE movement_type IS NULL
       OR movement_type NOT IN (
         'received',
         'sold',
         'adjustment_in',
         'adjustment_out'
       )
  ) THEN
    RAISE EXCEPTION
      'Unexpected stock movement type found. Rollback stopped; reconcile movement history first.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (VALUES
      ('sales','idempotency_key'),('sales','unit_cost'),('sales','total_cost'),
      ('sales','profit'),('sales','reversed_sale_id'),('sales','reversal_reason'),
      ('stock_movements','unit_cost'),('stock_movements','total_cost'),
      ('stock_movements','source_sale_id'),('stock_movements','idempotency_key'),
      ('stock_cost_baselines','stock_item_id'),('stock_cost_baselines','baseline_date'),
      ('stock_cost_baselines','baseline_quantity'),('stock_cost_baselines','baseline_unit_cost'),
      ('stock_cost_baselines','created_by'),('stock_cost_baselines','creation_idempotency_key')
    ) AS expected(table_name,column_name)
    WHERE NOT EXISTS (
      SELECT 1 FROM information_schema.columns c
      WHERE c.table_schema='public'
        AND c.table_name=expected.table_name
        AND c.column_name=expected.column_name
    )
  ) THEN
    RAISE EXCEPTION 'One or more expected Stage 1 columns are missing; rollback stopped.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.sales
    WHERE idempotency_key IS NOT NULL OR reversed_sale_id IS NOT NULL
       OR unit_cost IS NOT NULL OR total_cost IS NOT NULL
       OR profit IS NOT NULL OR reversal_reason IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Rollback refused: Stage 1 sale, cost, or reversal data exists. Preserve data and use a forward-fix/disable plan.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.stock_movements
    WHERE source_sale_id IS NOT NULL OR idempotency_key IS NOT NULL
       OR unit_cost IS NOT NULL OR total_cost IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Rollback refused: Stage 1 receipt, adjustment, sale, or reversal movement data exists. Preserve data and use a forward-fix/disable plan.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.stock_cost_baselines
    WHERE creation_idempotency_key IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Rollback refused: stock items created through the new workflow exist. Preserve them and use a forward-fix/disable plan.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.stock_items
    WHERE opening_quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR buying_price IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR minimum_quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
  ) OR EXISTS (
    SELECT 1
    FROM public.stock_movements
    WHERE quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
  ) OR EXISTS (
    SELECT 1
    FROM public.stock_cost_baselines
    WHERE baseline_quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR baseline_unit_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
  ) THEN
    RAISE EXCEPTION 'Rollback refused: non-finite stock or baseline numeric value found. Preserve data and investigate first.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.stock_cost_baselines b
    LEFT JOIN public.stock_items si ON si.id=b.stock_item_id
    LEFT JOIN public.stock_movements sm
      ON sm.stock_item_id=si.id
     AND sm.created_by=si.created_by
     AND sm.movement_date < DATE '2026-12-15'
    GROUP BY b.stock_item_id,b.baseline_date,b.baseline_quantity,
             b.baseline_unit_cost,b.created_by,
             si.id,si.created_by,si.opening_quantity,si.buying_price
    HAVING si.id IS NULL
       OR b.created_by IS DISTINCT FROM si.created_by
       OR b.baseline_date IS DISTINCT FROM DATE '2026-12-15'
       OR b.baseline_unit_cost IS DISTINCT FROM si.buying_price
       OR b.baseline_quantity IS DISTINCT FROM
          (si.opening_quantity + COALESCE(SUM(
            CASE WHEN sm.movement_type IN ('received','adjustment_in') THEN sm.quantity
                 WHEN sm.movement_type IN ('sold','adjustment_out') THEN -sm.quantity
                 ELSE 0 END
          ),0))
  ) THEN
    RAISE EXCEPTION 'Rollback refused: baseline ownership, cutover date, or quantity does not match the original cutover state. Preserve data and use a forward-fix/disable plan.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.stock_items si
    LEFT JOIN public.stock_cost_baselines b ON b.stock_item_id=si.id
    WHERE b.stock_item_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Rollback refused: one or more stock items have no baseline. Preserve data and use a forward-fix/disable plan.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM (VALUES
      ('sales','sales_reversed_sale_id_fkey'),
      ('sales','sales_reversal_reason_required'),
      ('sales','sales_cost_values_nonnegative'),
      ('stock_movements','stock_movements_source_sale_id_fkey'),
      ('stock_movements','stock_movements_cost_values_nonnegative')
    ) AS expected(table_name,constraint_name)
    WHERE NOT EXISTS (
      SELECT 1 FROM pg_constraint c
      WHERE c.conrelid=to_regclass('public.'||expected.table_name)
        AND c.conname=expected.constraint_name
    )
  ) THEN
    RAISE EXCEPTION 'One or more expected Stage 1 constraints are missing; rollback stopped.';
  END IF;

  IF to_regclass('public.stock_cost_baselines_creation_key_unique') IS NULL
     OR to_regclass('public.sales_idempotency_key_unique') IS NULL
     OR to_regclass('public.sales_one_reversal_per_original') IS NULL
     OR to_regclass('public.stock_movements_idempotency_unique') IS NULL THEN
    RAISE EXCEPTION 'One or more expected Stage 1 indexes are missing; rollback stopped.';
  END IF;

  IF to_regclass('public.product_sale_profit') IS NULL
     OR to_regprocedure('public._stock_balance_for_operation(uuid,uuid,date)') IS NULL
     OR to_regprocedure('public.record_product_sale(uuid,numeric,numeric,text,uuid,date,text,boolean,uuid)') IS NULL
     OR to_regprocedure('public.receive_product_stock(uuid,numeric,numeric,uuid,date,text)') IS NULL
     OR to_regprocedure('public.create_stock_item_with_initial_stock(text,text,text,numeric,numeric,numeric,uuid,date,text)') IS NULL
     OR to_regprocedure('public.adjust_product_stock_in(uuid,numeric,uuid,date,text)') IS NULL
     OR to_regprocedure('public.adjust_product_stock_out(uuid,numeric,uuid,date,text)') IS NULL
     OR to_regprocedure('public.reverse_product_sale(uuid,text,uuid)') IS NULL THEN
    RAISE EXCEPTION 'Expected Stage 1 view or functions are missing; rollback stopped to avoid partial cleanup.';
  END IF;

  -- DROP statements below intentionally omit CASCADE. Unexpected dependencies
  -- must stop the transaction instead of being removed implicitly.
END $$;

DROP VIEW public.product_sale_profit;

DROP FUNCTION public.reverse_product_sale(uuid,text,uuid);
DROP FUNCTION public.adjust_product_stock_out(uuid,numeric,uuid,date,text);
DROP FUNCTION public.adjust_product_stock_in(uuid,numeric,uuid,date,text);
DROP FUNCTION public.create_stock_item_with_initial_stock(text,text,text,numeric,numeric,numeric,uuid,date,text);
DROP FUNCTION public.receive_product_stock(uuid,numeric,numeric,uuid,date,text);
DROP FUNCTION public.record_product_sale(uuid,numeric,numeric,text,uuid,date,text,boolean,uuid);
DROP FUNCTION public._stock_balance_for_operation(uuid,uuid,date);

DROP INDEX public.stock_cost_baselines_creation_key_unique;

DROP TABLE public.stock_cost_baselines;

DROP INDEX public.sales_idempotency_key_unique;
DROP INDEX public.sales_one_reversal_per_original;
DROP INDEX public.stock_movements_idempotency_unique;

ALTER TABLE public.stock_movements
  DROP CONSTRAINT stock_movements_source_sale_id_fkey,
  DROP CONSTRAINT stock_movements_cost_values_nonnegative,
  DROP COLUMN unit_cost,
  DROP COLUMN total_cost,
  DROP COLUMN source_sale_id,
  DROP COLUMN idempotency_key;

ALTER TABLE public.sales
  DROP CONSTRAINT sales_reversed_sale_id_fkey,
  DROP CONSTRAINT sales_reversal_reason_required,
  DROP CONSTRAINT sales_cost_values_nonnegative,
  DROP COLUMN idempotency_key,
  DROP COLUMN unit_cost,
  DROP COLUMN total_cost,
  DROP COLUMN profit,
  DROP COLUMN reversed_sale_id,
  DROP COLUMN reversal_reason;

COMMIT;
