-- SalonDailyManager
-- Stage 1: Product stock costing and atomic product-stock operations
-- CORRECTED REVIEW DRAFT ONLY. DO NOT EXECUTE until separately reviewed and approved.
-- Cutover date: 2026-12-15.
--
-- Approved policy:
-- 1. Existing stock_items.buying_price is the weighted-average unit cost at cutover.
-- 2. Business dates use Africa/Nairobi (Kenya time), regardless of the DB session timezone.
-- 3. New stock operations are dated on/after the item's baseline date and not in the future.
-- 4. A backdated operation is rejected if a later-dated movement already exists for that item.
-- 5. Sales use stock and average cost available on the sale date. Later receipts cannot justify earlier sales.
-- 6. Saved sale costs are immutable; existing sales are never retroactively recosted.
-- 7. New stock items start with opening_quantity=0; their initial quantity is a costed receipt.
-- 8. Existing banking trigger/function, RLS policies, and existing table grants are not changed.
--
-- REVIEW DRAFT: test against a separate database matching the live schema before production.

BEGIN;

DO $$
DECLARE v_bad_count bigint;
BEGIN
  IF to_regclass('public.sales') IS NULL
     OR to_regclass('public.stock_items') IS NULL
     OR to_regclass('public.stock_movements') IS NULL
     OR to_regclass('public.sale_cost_snapshots') IS NULL
     OR to_regclass('public.bank_transactions') IS NULL
     OR to_regclass('public.bank_accounts') IS NULL THEN
    RAISE EXCEPTION 'Required SalonDailyManager tables are missing; migration stopped.';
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
      'Unexpected stock movement type found. Reconcile movement history before migration.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid='public.sales'::regclass
      AND tgname='sales_bank_transaction_sync'
      AND NOT tgisinternal
      AND tgfoid=to_regprocedure('public.sync_sale_bank_transaction()')
      AND tgenabled IN ('O', 'A')
  ) THEN
    RAISE EXCEPTION 'Expected sales_bank_transaction_sync trigger calling public.sync_sale_bank_transaction() was not found; migration stopped.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.stock_items
    WHERE buying_price IS NULL
       OR buying_price < 0
       OR buying_price IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR opening_quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR opening_quantity < 0
       OR minimum_quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
  ) THEN
    RAISE EXCEPTION 'A stock item has an invalid buying price or quantity; migration stopped.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.stock_movements
    WHERE quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
  ) THEN
    RAISE EXCEPTION 'A stock movement has a non-finite quantity; migration stopped.';
  END IF;

  SELECT count(*) INTO v_bad_count
  FROM (
    SELECT si.id
    FROM public.stock_items si
    LEFT JOIN public.stock_movements sm
      ON sm.stock_item_id=si.id AND sm.created_by=si.created_by
     AND sm.movement_date < DATE '2026-12-15'
    GROUP BY si.id, si.opening_quantity
    HAVING si.opening_quantity + COALESCE(SUM(
      CASE WHEN sm.movement_type IN ('received','adjustment_in') THEN sm.quantity
           WHEN sm.movement_type IN ('sold','adjustment_out') THEN -sm.quantity
           ELSE 0 END
    ),0) < 0
  ) bad;
  IF v_bad_count > 0 THEN
    RAISE EXCEPTION 'One or more stock items have negative pre-cutover stock. Reconcile them before migration.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public'
      AND ((table_name='sales' AND column_name IN
        ('idempotency_key','unit_cost','total_cost','profit','reversed_sale_id','reversal_reason'))
       OR (table_name='stock_movements' AND column_name IN
        ('unit_cost','total_cost','source_sale_id','idempotency_key'))))
  THEN
    RAISE EXCEPTION 'Some Stage 1 columns already exist. Inspect schema; do not rerun this migration.';
  END IF;

  IF to_regclass('public.stock_cost_baselines') IS NOT NULL
     OR to_regclass('public.product_sale_profit') IS NOT NULL
     OR to_regprocedure('public.record_product_sale(uuid,numeric,numeric,text,uuid,date,text,boolean,uuid)') IS NOT NULL
     OR to_regprocedure('public.receive_product_stock(uuid,numeric,numeric,uuid,date,text)') IS NOT NULL
     OR to_regprocedure('public.reverse_product_sale(uuid,text,uuid)') IS NOT NULL
     OR to_regprocedure('public.create_stock_item_with_initial_stock(text,text,text,numeric,numeric,numeric,uuid,date,text)') IS NOT NULL
     OR to_regprocedure('public.adjust_product_stock_in(uuid,numeric,uuid,date,text)') IS NOT NULL
     OR to_regprocedure('public.adjust_product_stock_out(uuid,numeric,uuid,date,text)') IS NOT NULL
  THEN
    RAISE EXCEPTION 'Stage 1 objects already exist. Inspect schema; migration stopped.';
  END IF;
END $$;

ALTER TABLE public.sales
  ADD COLUMN idempotency_key uuid,
  ADD COLUMN unit_cost numeric(12,2),
  ADD COLUMN total_cost numeric(12,2),
  ADD COLUMN profit numeric(12,2),
  ADD COLUMN reversed_sale_id uuid,
  ADD COLUMN reversal_reason text;

ALTER TABLE public.sales
  ADD CONSTRAINT sales_reversed_sale_id_fkey
    FOREIGN KEY (reversed_sale_id) REFERENCES public.sales(id) ON DELETE RESTRICT,
  ADD CONSTRAINT sales_reversal_reason_required
    CHECK (reversed_sale_id IS NULL OR
      (reversal_reason IS NOT NULL AND length(btrim(reversal_reason)) > 0)),
  ADD CONSTRAINT sales_cost_values_nonnegative
    CHECK (
      (
        unit_cost IS NULL
        AND total_cost IS NULL
        AND profit IS NULL
      )
      OR
      (
        unit_cost IS NOT NULL
        AND total_cost IS NOT NULL
        AND profit IS NOT NULL
        AND unit_cost NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
        AND total_cost NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
        AND profit NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
        AND unit_cost >= 0
        AND total_cost >= 0
      )
    );

CREATE UNIQUE INDEX sales_idempotency_key_unique
  ON public.sales(created_by,idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX sales_one_reversal_per_original
  ON public.sales(reversed_sale_id) WHERE reversed_sale_id IS NOT NULL;

ALTER TABLE public.stock_movements
  ADD COLUMN unit_cost numeric(12,2),
  ADD COLUMN total_cost numeric(12,2),
  ADD COLUMN source_sale_id uuid,
  ADD COLUMN idempotency_key uuid;

-- Fail closed if any post-cutover movement lacks its required cost snapshot.
-- This check runs after the cost columns exist and before the migration commits.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.stock_movements
    WHERE movement_date >= DATE '2026-12-15'
      AND (unit_cost IS NULL OR total_cost IS NULL)
  ) THEN
    RAISE EXCEPTION
      'Uncosted stock movements exist on or after 2026-12-15. Reconcile them before migration; no changes committed.';
  END IF;
END $$;

ALTER TABLE public.stock_movements
  ADD CONSTRAINT stock_movements_source_sale_id_fkey
    FOREIGN KEY (source_sale_id) REFERENCES public.sales(id) ON DELETE RESTRICT,
  ADD CONSTRAINT stock_movements_cost_values_nonnegative
    CHECK (
      (
        unit_cost IS NULL
        AND total_cost IS NULL
      )
      OR
      (
        unit_cost IS NOT NULL
        AND total_cost IS NOT NULL
        AND unit_cost NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
        AND total_cost NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
        AND unit_cost >= 0
        AND total_cost >= 0
      )
    );

CREATE UNIQUE INDEX stock_movements_idempotency_unique
  ON public.stock_movements(created_by,idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE public.stock_cost_baselines (
  stock_item_id uuid PRIMARY KEY
    REFERENCES public.stock_items(id) ON DELETE RESTRICT,
  baseline_date date NOT NULL,
  baseline_quantity numeric(12,2) NOT NULL CHECK (baseline_quantity >= 0 AND baseline_quantity NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)),
  baseline_unit_cost numeric(12,2) NOT NULL CHECK (baseline_unit_cost >= 0 AND baseline_unit_cost NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)),
  created_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  creation_idempotency_key uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX stock_cost_baselines_creation_key_unique
  ON public.stock_cost_baselines(created_by,creation_idempotency_key)
  WHERE creation_idempotency_key IS NOT NULL;

INSERT INTO public.stock_cost_baselines
  (stock_item_id,baseline_date,baseline_quantity,baseline_unit_cost,created_by)
SELECT si.id, DATE '2026-12-15',
       si.opening_quantity + COALESCE(SUM(
         CASE WHEN sm.movement_type IN ('received','adjustment_in') THEN sm.quantity
              WHEN sm.movement_type IN ('sold','adjustment_out') THEN -sm.quantity
              ELSE 0 END
       ),0),
       si.buying_price,si.created_by
FROM public.stock_items si
LEFT JOIN public.stock_movements sm
  ON sm.stock_item_id=si.id AND sm.created_by=si.created_by
 AND sm.movement_date < DATE '2026-12-15'
GROUP BY si.id,si.opening_quantity,si.buying_price,si.created_by;

ALTER TABLE public.stock_cost_baselines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.stock_cost_baselines FROM PUBLIC,anon,authenticated;

-- Allow authenticated users to read only their own stock cost baselines.
-- No direct INSERT, UPDATE or DELETE access is granted.
CREATE POLICY stock_cost_baselines_owner_select
  ON public.stock_cost_baselines
  FOR SELECT
  TO authenticated
  USING (created_by = (SELECT auth.uid()));

GRANT SELECT ON TABLE public.stock_cost_baselines TO authenticated;

-- Private helper: verifies the transaction date is valid and no later-dated
-- movement exists. Returns the stock balance as of the requested date.
CREATE OR REPLACE FUNCTION public._stock_balance_for_operation(
  p_stock_item_id uuid, p_user_id uuid, p_operation_date date
)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE
  v_baseline public.stock_cost_baselines%ROWTYPE;
  v_balance numeric(12,2);
  v_business_date date := (now() AT TIME ZONE 'Africa/Nairobi')::date;
BEGIN
  SELECT * INTO v_baseline
  FROM public.stock_cost_baselines
  WHERE stock_item_id=p_stock_item_id AND created_by=p_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock baseline not found; operation stopped.'; END IF;
  IF p_operation_date IS NULL OR p_operation_date < v_baseline.baseline_date THEN
    RAISE EXCEPTION 'Stock operation date cannot be earlier than this item''s baseline date (%).',v_baseline.baseline_date;
  END IF;
  IF p_operation_date > v_business_date THEN
    RAISE EXCEPTION 'Future-dated stock operations are not allowed.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.stock_movements
    WHERE stock_item_id=p_stock_item_id AND created_by=p_user_id
      AND movement_date > p_operation_date
  ) THEN
    RAISE EXCEPTION 'Backdated operation refused: a later-dated stock movement already exists for this item.';
  END IF;
  -- Same-day movements are treated as one date bucket; their operational
  -- sequence is database posting order, not movement timestamp.
  SELECT v_baseline.baseline_quantity + COALESCE(SUM(
    CASE WHEN movement_type IN ('received','adjustment_in') THEN quantity
         WHEN movement_type IN ('sold','adjustment_out') THEN -quantity
         ELSE 0 END
  ),0)
  INTO v_balance
  FROM public.stock_movements
  WHERE stock_item_id=p_stock_item_id AND created_by=p_user_id
    AND movement_date >= v_baseline.baseline_date
    AND movement_date <= p_operation_date;
  RETURN v_balance;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_product_sale(
  p_stock_item_id uuid,p_quantity numeric,p_unit_price numeric,
  p_payment_method text,p_idempotency_key uuid,
  p_transaction_date date DEFAULT ((now() AT TIME ZONE 'Africa/Nairobi')::date),p_notes text DEFAULT NULL,
  p_banking_sync_enabled boolean DEFAULT false,p_bank_account_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE
  v_user_id uuid:=auth.uid(); v_item public.stock_items%ROWTYPE;
  v_existing public.sales%ROWTYPE; v_available numeric(12,2);
  v_unit_cost numeric(12,2); v_total_sales numeric(12,2);
  v_total_cost numeric(12,2); v_sale_id uuid;
  v_movement_count integer; v_snapshot_count integer;
  v_bank_count integer; v_bank public.bank_transactions%ROWTYPE;
  v_account_name text; v_expected_bank boolean;
  v_business_date date := (now() AT TIME ZONE 'Africa/Nairobi')::date;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication is required.'; END IF;
  IF p_idempotency_key IS NULL THEN RAISE EXCEPTION 'An idempotency key is required.'; END IF;
  IF p_quantity IS NULL OR p_quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) OR p_quantity<=0 OR p_quantity<>round(p_quantity,2) THEN
    RAISE EXCEPTION 'Quantity must be greater than zero and use no more than 2 decimal places.';
  END IF;
  IF p_unit_price IS NULL OR p_unit_price IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) OR p_unit_price<0 OR p_unit_price<>round(p_unit_price,2) THEN
    RAISE EXCEPTION 'Selling price must be zero or greater and use no more than 2 decimal places.';
  END IF;
  IF p_payment_method IS NULL
     OR p_payment_method NOT IN ('cash','mpesa','bank','card','other') THEN
    RAISE EXCEPTION 'Unsupported payment method.';
  END IF;
  IF p_transaction_date IS NULL OR p_transaction_date<DATE '2026-12-15'
     OR p_transaction_date>v_business_date THEN
    RAISE EXCEPTION 'New costed product sales must be dated from 2026-12-15 through today.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_user_id::text||':'||p_idempotency_key::text,0));
  SELECT * INTO v_existing FROM public.sales
  WHERE created_by=v_user_id AND idempotency_key=p_idempotency_key;
  IF FOUND THEN
    IF v_existing.sale_type IS DISTINCT FROM 'product'
       OR v_existing.stock_item_id IS DISTINCT FROM p_stock_item_id
       OR v_existing.quantity IS DISTINCT FROM p_quantity
       OR v_existing.unit_price IS DISTINCT FROM p_unit_price
       OR v_existing.payment_method IS DISTINCT FROM p_payment_method
       OR v_existing.transaction_date IS DISTINCT FROM p_transaction_date
       OR v_existing.notes IS DISTINCT FROM p_notes
       OR v_existing.banking_sync_enabled IS DISTINCT FROM COALESCE(p_banking_sync_enabled,false)
       OR v_existing.bank_account_id IS DISTINCT FROM p_bank_account_id
       OR v_existing.reversed_sale_id IS NOT NULL THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different sale.';
    END IF;
    SELECT count(*) INTO v_movement_count
    FROM public.stock_movements
    WHERE created_by=v_user_id
      AND idempotency_key=p_idempotency_key
      AND stock_item_id=v_existing.stock_item_id
      AND movement_type='sold'
      AND movement_date=v_existing.transaction_date
      AND quantity=v_existing.quantity
      AND unit_cost=v_existing.unit_cost
      AND total_cost=v_existing.total_cost
      AND source_sale_id=v_existing.id
      AND notes=COALESCE(v_existing.notes,'Product sale '||v_existing.id::text);

    SELECT count(*) INTO v_snapshot_count
    FROM public.sale_cost_snapshots
    WHERE created_by=v_user_id
      AND sale_id=v_existing.id
      AND stock_item_id=v_existing.stock_item_id
      AND buying_price=v_existing.unit_cost
      AND selling_price=v_existing.unit_price
      AND quantity=v_existing.quantity
      AND total_sales=v_existing.total_amount
      AND total_cost=v_existing.total_cost
      AND profit=v_existing.profit;

    IF v_movement_count <> 1 OR v_snapshot_count <> 1
       OR v_existing.unit_cost IS NULL
       OR v_existing.total_cost IS NULL
       OR v_existing.profit IS NULL
       OR v_existing.quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.unit_price IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.total_amount IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.unit_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.total_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.profit IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.total_amount IS DISTINCT FROM round(v_existing.quantity*v_existing.unit_price,2)
       OR v_existing.total_cost IS DISTINCT FROM round(v_existing.quantity*v_existing.unit_cost,2)
       OR v_existing.profit IS DISTINCT FROM round(v_existing.total_amount-v_existing.total_cost,2) THEN
      RAISE EXCEPTION 'Existing sale is missing a matching stock movement or cost snapshot; retry stopped.';
    END IF;

    SELECT COUNT(*) INTO v_bank_count
    FROM public.bank_transactions
    WHERE sale_id=v_existing.id;

    v_bank := NULL;
    v_account_name := NULL;
    v_expected_bank := v_existing.banking_sync_enabled IS TRUE
      AND v_existing.payment_method IN ('cash','mpesa','bank');

    IF v_expected_bank THEN
      IF v_existing.total_amount <= 0 THEN
        RAISE EXCEPTION 'Existing synchronized sale has an invalid amount; retry stopped.';
      END IF;

      IF v_bank_count <> 1 THEN
        RAISE EXCEPTION 'Expected exactly one linked bank deposit; sale retry stopped.';
      END IF;

      SELECT * INTO v_bank
      FROM public.bank_transactions
      WHERE sale_id=v_existing.id
      FOR UPDATE;

      IF v_bank.created_by IS DISTINCT FROM v_user_id
        OR v_bank.transaction_type IS DISTINCT FROM 'deposit'
        OR v_bank.amount IS DISTINCT FROM v_existing.total_amount
        OR v_bank.transaction_date IS DISTINCT FROM v_existing.transaction_date THEN
        RAISE EXCEPTION 'Linked bank deposit does not match the sale; retry stopped.';
      END IF;

      SELECT account_name INTO v_account_name
      FROM public.bank_accounts
      WHERE id=v_bank.bank_account_id
        AND created_by=v_user_id
        AND opening_date <= v_existing.transaction_date;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Linked bank account ownership or date could not be verified; retry stopped.';
      END IF;

      IF (v_existing.payment_method='bank'
          AND v_bank.bank_account_id IS DISTINCT FROM v_existing.bank_account_id)
        OR (v_existing.payment_method='cash'
          AND v_account_name IS DISTINCT FROM 'Cash')
        OR (v_existing.payment_method='mpesa'
          AND v_account_name IS DISTINCT FROM 'Mpesa') THEN
        RAISE EXCEPTION 'Linked bank deposit uses an unexpected account; retry stopped.';
      END IF;

    ELSIF v_bank_count <> 0 THEN
      RAISE EXCEPTION 'Unexpected linked bank transaction; sale retry stopped.';
    END IF;

    RETURN v_existing.id;
  END IF;

  SELECT * INTO v_item FROM public.stock_items
  WHERE id=p_stock_item_id AND created_by=v_user_id AND is_active=true FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock item not found, inactive, or not owned by this user.'; END IF;
IF v_item.buying_price IS NULL OR v_item.buying_price < 0
   OR v_item.buying_price IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) THEN
  RAISE EXCEPTION 'Stock item has an invalid weighted-average cost; operation stopped.';
END IF;

  v_available:=public._stock_balance_for_operation(v_item.id,v_user_id,p_transaction_date);
  IF v_available<0 THEN RAISE EXCEPTION 'Stock is negative on the sale date; sale stopped.'; END IF;
  IF v_available<p_quantity THEN
    RAISE EXCEPTION 'Insufficient stock on the sale date. Available: %, requested: %.',v_available,p_quantity;
  END IF;

  -- The later-movement guard guarantees buying_price is the current average
  -- for this date; no later-dated receipt can affect this sale.
  v_unit_cost:=v_item.buying_price;
  v_total_sales:=round(p_quantity*p_unit_price,2);
  v_total_cost:=round(p_quantity*v_unit_cost,2);

  INSERT INTO public.sales(
    transaction_date,sale_type,item_name,stock_item_id,quantity,unit_price,
    total_amount,payment_method,notes,created_by,bank_account_id,
    banking_sync_enabled,idempotency_key,unit_cost,total_cost,profit
  ) VALUES (
    p_transaction_date,'product',v_item.item_name,v_item.id,p_quantity,p_unit_price,
    v_total_sales,p_payment_method,p_notes,v_user_id,p_bank_account_id,
    COALESCE(p_banking_sync_enabled,false),p_idempotency_key,
    v_unit_cost,v_total_cost,round(v_total_sales-v_total_cost,2)
  ) RETURNING id INTO v_sale_id;

  INSERT INTO public.stock_movements(
    stock_item_id,movement_date,movement_type,quantity,notes,created_by,
    unit_cost,total_cost,source_sale_id,idempotency_key
  ) VALUES (
    v_item.id,p_transaction_date,'sold',p_quantity,
    COALESCE(p_notes,'Product sale '||v_sale_id::text),v_user_id,
    v_unit_cost,v_total_cost,v_sale_id,p_idempotency_key
  );

  INSERT INTO public.sale_cost_snapshots(
    sale_id,stock_item_id,buying_price,selling_price,quantity,
    total_sales,total_cost,profit,created_by
  ) VALUES (
    v_sale_id,v_item.id,v_unit_cost,p_unit_price,p_quantity,
    v_total_sales,v_total_cost,round(v_total_sales-v_total_cost,2),v_user_id
  );
  RETURN v_sale_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.receive_product_stock(
  p_stock_item_id uuid,p_quantity numeric,p_unit_cost numeric,
  p_idempotency_key uuid,p_movement_date date DEFAULT ((now() AT TIME ZONE 'Africa/Nairobi')::date),
  p_notes text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE
  v_user_id uuid:=auth.uid(); v_item public.stock_items%ROWTYPE;
  v_existing public.stock_movements%ROWTYPE; v_on_hand numeric(12,2);
  v_new_average numeric(12,2); v_movement_id uuid;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication is required.'; END IF;
  IF p_idempotency_key IS NULL THEN RAISE EXCEPTION 'An idempotency key is required.'; END IF;
  IF p_quantity IS NULL OR p_quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) OR p_quantity<=0 OR p_quantity<>round(p_quantity,2) THEN
    RAISE EXCEPTION 'Receipt quantity must be greater than zero and use no more than 2 decimal places.';
  END IF;
  IF p_unit_cost IS NULL OR p_unit_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) OR p_unit_cost<0 OR p_unit_cost<>round(p_unit_cost,2) THEN
    RAISE EXCEPTION 'Purchase cost must be zero or greater and use no more than 2 decimal places.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_user_id::text||':'||p_idempotency_key::text,0));
  SELECT * INTO v_existing FROM public.stock_movements
  WHERE created_by=v_user_id AND idempotency_key=p_idempotency_key;
  IF FOUND THEN
    IF v_existing.movement_type IS DISTINCT FROM 'received'
       OR v_existing.stock_item_id IS DISTINCT FROM p_stock_item_id
       OR v_existing.quantity IS DISTINCT FROM p_quantity
       OR v_existing.unit_cost IS DISTINCT FROM p_unit_cost
       OR v_existing.total_cost IS DISTINCT FROM round(p_quantity*p_unit_cost,2)
       OR v_existing.source_sale_id IS NOT NULL
       OR v_existing.movement_date IS DISTINCT FROM p_movement_date
       OR v_existing.notes IS DISTINCT FROM COALESCE(p_notes,'Stock received')
       OR v_existing.quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.unit_cost IS NULL
       OR v_existing.unit_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.total_cost IS NULL
       OR v_existing.total_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different receipt.';
    END IF;
    RETURN v_existing.id;
  END IF;
  SELECT * INTO v_item FROM public.stock_items
  WHERE id=p_stock_item_id AND created_by=v_user_id AND is_active=true FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock item not found, inactive, or not owned by this user.'; END IF;
IF v_item.buying_price IS NULL OR v_item.buying_price < 0 OR v_item.buying_price IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) THEN
  RAISE EXCEPTION 'Stock item has an invalid weighted-average cost; operation stopped.';
END IF;

  v_on_hand:=public._stock_balance_for_operation(v_item.id,v_user_id,p_movement_date);
  IF v_on_hand<0 THEN RAISE EXCEPTION 'Stock is negative on the receipt date; receipt stopped.'; END IF;
  IF v_on_hand=0 THEN
    v_new_average:=round(p_unit_cost,2);
  ELSE
    v_new_average:=round(((v_on_hand*v_item.buying_price)+(p_quantity*p_unit_cost))/(v_on_hand+p_quantity),2);
  END IF;

  INSERT INTO public.stock_movements(
    stock_item_id,movement_date,movement_type,quantity,notes,created_by,
    unit_cost,total_cost,idempotency_key
  ) VALUES (
    v_item.id,p_movement_date,'received',p_quantity,COALESCE(p_notes,'Stock received'),
    v_user_id,p_unit_cost,round(p_quantity*p_unit_cost,2),p_idempotency_key
  ) RETURNING id INTO v_movement_id;

  UPDATE public.stock_items SET buying_price=v_new_average
  WHERE id=v_item.id AND created_by=v_user_id;
  RETURN v_movement_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_stock_item_with_initial_stock(
  p_item_name text,p_category text,p_unit text,p_minimum_quantity numeric,
  p_initial_quantity numeric,p_initial_unit_cost numeric,p_idempotency_key uuid,
  p_initial_date date DEFAULT ((now() AT TIME ZONE 'Africa/Nairobi')::date),p_notes text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE
  v_user_id uuid:=auth.uid(); v_existing public.stock_cost_baselines%ROWTYPE;
  v_item_id uuid; v_notes text;
  v_business_date date := (now() AT TIME ZONE 'Africa/Nairobi')::date;
  v_movement_count integer; v_matching_movement_count integer;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication is required.'; END IF;
  IF p_idempotency_key IS NULL THEN RAISE EXCEPTION 'An idempotency key is required.'; END IF;
  IF p_item_name IS NULL OR length(btrim(p_item_name))=0
     OR p_unit IS NULL OR length(btrim(p_unit))=0 THEN
    RAISE EXCEPTION 'Item name and unit are required.';
  END IF;
  IF p_minimum_quantity IS NULL OR p_minimum_quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) OR p_minimum_quantity<0
     OR p_minimum_quantity<>round(p_minimum_quantity,2) THEN
    RAISE EXCEPTION 'Minimum quantity must be zero or greater with no more than 2 decimal places.';
  END IF;
  IF p_initial_quantity IS NULL OR p_initial_quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) OR p_initial_quantity<=0
     OR p_initial_quantity<>round(p_initial_quantity,2) THEN
    RAISE EXCEPTION 'Initial quantity must be greater than zero with no more than 2 decimal places.';
  END IF;
  IF p_initial_unit_cost IS NULL OR p_initial_unit_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) OR p_initial_unit_cost<0
     OR p_initial_unit_cost<>round(p_initial_unit_cost,2) THEN
    RAISE EXCEPTION 'Initial unit cost must be zero or greater with no more than 2 decimal places.';
  END IF;
  IF p_initial_date IS NULL OR p_initial_date<DATE '2026-12-15' OR p_initial_date>v_business_date THEN
    RAISE EXCEPTION 'Initial stock date must be from 2026-12-15 through today.';
  END IF;
  v_notes:=COALESCE(p_notes,'Initial stock receipt');

  PERFORM pg_advisory_xact_lock(hashtextextended(v_user_id::text||':'||p_idempotency_key::text,0));
  SELECT * INTO v_existing FROM public.stock_cost_baselines
  WHERE created_by=v_user_id AND creation_idempotency_key=p_idempotency_key;
  IF FOUND THEN
    v_item_id:=v_existing.stock_item_id;

    IF v_existing.created_by IS DISTINCT FROM v_user_id
       OR v_existing.baseline_date IS DISTINCT FROM p_initial_date
       OR v_existing.baseline_quantity IS DISTINCT FROM 0
       OR v_existing.baseline_unit_cost IS DISTINCT FROM p_initial_unit_cost
       OR v_existing.baseline_quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.baseline_unit_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR NOT EXISTS (
         SELECT 1 FROM public.stock_items si
         WHERE si.id=v_item_id AND si.created_by=v_user_id
           AND si.item_name=btrim(p_item_name)
           AND si.category IS NOT DISTINCT FROM NULLIF(btrim(COALESCE(p_category,'')),'')
           AND si.unit=btrim(p_unit)
           AND si.opening_quantity=0
           AND si.minimum_quantity=p_minimum_quantity
           AND si.opening_quantity NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
           AND si.minimum_quantity NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
           AND si.buying_price IS NOT NULL
           AND si.buying_price NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       ) THEN
      RAISE EXCEPTION 'This idempotency key was already used for different stock-item or baseline details.';
    END IF;

    SELECT COUNT(*) INTO v_movement_count
    FROM public.stock_movements
    WHERE created_by=v_user_id AND idempotency_key=p_idempotency_key;

    SELECT COUNT(*) INTO v_matching_movement_count
    FROM public.stock_movements
    WHERE created_by=v_user_id AND idempotency_key=p_idempotency_key
      AND stock_item_id=v_item_id
      AND movement_type='received'
      AND quantity=p_initial_quantity
      AND notes=v_notes
      AND movement_date=p_initial_date
      AND unit_cost=p_initial_unit_cost
      AND total_cost=round(p_initial_quantity*p_initial_unit_cost,2)
      AND source_sale_id IS NULL
      AND quantity NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
      AND unit_cost NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
      AND total_cost NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric);

    IF v_movement_count<>1 OR v_matching_movement_count<>1 THEN
      RAISE EXCEPTION 'Initial stock receipt is missing, duplicated, or inconsistent; retry stopped.';
    END IF;

    RETURN v_item_id;
  END IF;

  INSERT INTO public.stock_items(
    item_name,category,unit,opening_quantity,minimum_quantity,is_active,
    created_by,buying_price
  ) VALUES (
    btrim(p_item_name),NULLIF(btrim(COALESCE(p_category,'')),''),btrim(p_unit),
    0,p_minimum_quantity,true,v_user_id,p_initial_unit_cost
  ) RETURNING id INTO v_item_id;

  INSERT INTO public.stock_cost_baselines(
    stock_item_id,baseline_date,baseline_quantity,baseline_unit_cost,
    created_by,creation_idempotency_key
  ) VALUES (
    v_item_id,p_initial_date,0,p_initial_unit_cost,v_user_id,p_idempotency_key
  );

  INSERT INTO public.stock_movements(
    stock_item_id,movement_date,movement_type,quantity,notes,created_by,
    unit_cost,total_cost,idempotency_key
  ) VALUES (
    v_item_id,p_initial_date,'received',p_initial_quantity,v_notes,v_user_id,
    p_initial_unit_cost,round(p_initial_quantity*p_initial_unit_cost,2),p_idempotency_key
  );
  RETURN v_item_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.adjust_product_stock_in(
  p_stock_item_id uuid,
  p_quantity numeric,
  p_idempotency_key uuid,
  p_movement_date date DEFAULT ((now() AT TIME ZONE 'Africa/Nairobi')::date),
  p_notes text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_item public.stock_items%ROWTYPE;
  v_existing public.stock_movements%ROWTYPE;
  v_on_hand numeric(12,2);
  v_cost numeric(12,2);
  v_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.';
  END IF;

  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'An idempotency key is required.';
  END IF;

  IF p_quantity IS NULL OR p_quantity <= 0
     OR p_quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR p_quantity <> round(p_quantity, 2) THEN
    RAISE EXCEPTION 'Adjustment-in quantity must be greater than zero with no more than 2 decimal places.';
  END IF;

  PERFORM pg_advisory_xact_lock(
    hashtextextended(v_user_id::text || ':' || p_idempotency_key::text, 0)
  );

  SELECT * INTO v_existing
  FROM public.stock_movements
  WHERE created_by = v_user_id
    AND idempotency_key = p_idempotency_key;

  IF FOUND THEN
    IF v_existing.movement_type IS DISTINCT FROM 'adjustment_in'
       OR v_existing.stock_item_id IS DISTINCT FROM p_stock_item_id
       OR v_existing.quantity IS DISTINCT FROM p_quantity
       OR v_existing.quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.movement_date IS DISTINCT FROM p_movement_date
       OR v_existing.notes IS DISTINCT FROM COALESCE(p_notes, 'Stock adjustment in')
       OR v_existing.unit_cost IS NULL
       OR v_existing.unit_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.unit_cost < 0
       OR v_existing.total_cost IS NULL
       OR v_existing.total_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.total_cost < 0
       OR v_existing.total_cost IS DISTINCT FROM round(p_quantity*v_existing.unit_cost,2)
       OR v_existing.source_sale_id IS NOT NULL THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different adjustment.';
    END IF;

    RETURN v_existing.id;
  END IF;

  SELECT * INTO v_item
  FROM public.stock_items
  WHERE id = p_stock_item_id
    AND created_by = v_user_id
    AND is_active = true
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock item not found, inactive, or not owned by this user.';
  END IF;
IF v_item.buying_price IS NULL OR v_item.buying_price < 0
   OR v_item.buying_price IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) THEN
  RAISE EXCEPTION 'Stock item has an invalid weighted-average cost; operation stopped.';
END IF;

  v_on_hand := public._stock_balance_for_operation(
    v_item.id, v_user_id, p_movement_date
  );

  IF v_on_hand < 0 THEN
    RAISE EXCEPTION 'Stock is negative; adjustment stopped.';
  END IF;

  -- A positive adjustment uses the existing weighted-average cost.
  -- It does not change stock_items.buying_price.
  v_cost := v_item.buying_price;

  INSERT INTO public.stock_movements(
    stock_item_id, movement_date, movement_type, quantity, notes,
    created_by, unit_cost, total_cost, idempotency_key
  ) VALUES (
    v_item.id, p_movement_date, 'adjustment_in', p_quantity,
    COALESCE(p_notes, 'Stock adjustment in'),
    v_user_id, v_cost, round(p_quantity * v_cost, 2), p_idempotency_key
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.adjust_product_stock_out(
  p_stock_item_id uuid,p_quantity numeric,p_idempotency_key uuid,
  p_movement_date date DEFAULT ((now() AT TIME ZONE 'Africa/Nairobi')::date),p_notes text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE
  v_user_id uuid:=auth.uid(); v_item public.stock_items%ROWTYPE;
  v_existing public.stock_movements%ROWTYPE; v_on_hand numeric(12,2);
  v_cost numeric(12,2); v_id uuid;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication is required.'; END IF;
  IF p_idempotency_key IS NULL THEN RAISE EXCEPTION 'An idempotency key is required.'; END IF;
  IF p_quantity IS NULL OR p_quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) OR p_quantity<=0 OR p_quantity<>round(p_quantity,2) THEN
    RAISE EXCEPTION 'Adjustment-out quantity must be greater than zero with no more than 2 decimal places.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_user_id::text||':'||p_idempotency_key::text,0));
  SELECT * INTO v_existing FROM public.stock_movements
  WHERE created_by=v_user_id AND idempotency_key=p_idempotency_key;
  IF FOUND THEN
    IF v_existing.movement_type IS DISTINCT FROM 'adjustment_out'
       OR v_existing.stock_item_id IS DISTINCT FROM p_stock_item_id
       OR v_existing.quantity IS DISTINCT FROM p_quantity
       OR v_existing.quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.movement_date IS DISTINCT FROM p_movement_date
       OR v_existing.notes IS DISTINCT FROM COALESCE(p_notes,'Stock adjustment out')
       OR v_existing.unit_cost IS NULL
       OR v_existing.unit_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.unit_cost < 0
       OR v_existing.total_cost IS NULL
       OR v_existing.total_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.total_cost < 0
       OR v_existing.total_cost IS DISTINCT FROM round(p_quantity*v_existing.unit_cost,2)
       OR v_existing.source_sale_id IS NOT NULL THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different adjustment.';
    END IF;
    RETURN v_existing.id;
  END IF;
  SELECT * INTO v_item FROM public.stock_items
  WHERE id=p_stock_item_id AND created_by=v_user_id AND is_active=true FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Stock item not found, inactive, or not owned by this user.'; END IF;
IF v_item.buying_price IS NULL OR v_item.buying_price < 0
   OR v_item.buying_price IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) THEN
  RAISE EXCEPTION 'Stock item has an invalid weighted-average cost; operation stopped.';
END IF;
  v_on_hand:=public._stock_balance_for_operation(v_item.id,v_user_id,p_movement_date);
  IF v_on_hand<0 OR v_on_hand<p_quantity THEN
    RAISE EXCEPTION 'Insufficient stock for adjustment out. Available: %, requested: %.',v_on_hand,p_quantity;
  END IF;
  v_cost:=v_item.buying_price;
  INSERT INTO public.stock_movements(
    stock_item_id,movement_date,movement_type,quantity,notes,created_by,
    unit_cost,total_cost,idempotency_key
  ) VALUES (
    v_item.id,p_movement_date,'adjustment_out',p_quantity,COALESCE(p_notes,'Stock adjustment out'),
    v_user_id,v_cost,round(p_quantity*v_cost,2),p_idempotency_key
  ) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.reverse_product_sale(
  p_original_sale_id uuid,p_reason text,p_idempotency_key uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog,pg_temp
AS $$
DECLARE
  v_user_id uuid:=auth.uid(); v_original public.sales%ROWTYPE;
  v_existing public.sales%ROWTYPE; v_reversal_id uuid;
  v_original_bank public.bank_transactions%ROWTYPE; v_item public.stock_items%ROWTYPE;
  v_on_hand numeric(12,2); v_new_average numeric(12,2);
  v_movement_count integer; v_matching_movement_count integer;
  v_expected_bank boolean;
  v_original_bank_count integer;
  v_original_account_name text;
  v_business_date date := (now() AT TIME ZONE 'Africa/Nairobi')::date;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication is required.'; END IF;
  IF p_idempotency_key IS NULL THEN RAISE EXCEPTION 'An idempotency key is required.'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason))=0 THEN RAISE EXCEPTION 'A reason is required for a reversal.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_user_id::text||':'||p_idempotency_key::text,0));
  SELECT * INTO v_existing FROM public.sales
  WHERE created_by=v_user_id AND idempotency_key=p_idempotency_key;
  IF FOUND THEN
    IF v_existing.reversed_sale_id IS DISTINCT FROM p_original_sale_id
       OR v_existing.reversal_reason IS DISTINCT FROM btrim(p_reason) THEN
      RAISE EXCEPTION 'This idempotency key was already used for a different reversal.';
    END IF;

    SELECT * INTO v_original FROM public.sales
    WHERE id=p_original_sale_id AND created_by=v_user_id
      AND sale_type='product' AND reversed_sale_id IS NULL;

    IF NOT FOUND
       OR v_original.unit_cost IS NULL
       OR v_original.total_cost IS NULL
       OR v_original.profit IS NULL
       OR v_original.quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_original.unit_price IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_original.total_amount IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_original.unit_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_original.total_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_original.profit IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_original.quantity <= 0 OR v_original.unit_price < 0
       OR v_original.total_amount < 0 OR v_original.unit_cost < 0
       OR v_original.total_cost < 0
       OR v_existing.sale_type IS DISTINCT FROM 'product'
       OR v_existing.transaction_date IS NULL
       OR v_existing.item_name IS DISTINCT FROM 'Reversal: '||v_original.item_name
       OR v_existing.stock_item_id IS DISTINCT FROM v_original.stock_item_id
       OR v_existing.quantity IS DISTINCT FROM v_original.quantity
       OR v_existing.unit_price IS DISTINCT FROM 0
       OR v_existing.total_amount IS DISTINCT FROM 0
       OR v_existing.payment_method IS DISTINCT FROM v_original.payment_method
       OR v_existing.notes IS DISTINCT FROM 'Reversal of sale '||v_original.id::text
       OR v_existing.bank_account_id IS DISTINCT FROM v_original.bank_account_id
       OR v_existing.banking_sync_enabled IS DISTINCT FROM false
       OR v_existing.unit_cost IS DISTINCT FROM v_original.unit_cost
       OR v_existing.total_cost IS DISTINCT FROM v_original.total_cost
       OR v_existing.profit IS DISTINCT FROM -v_original.profit
       OR v_existing.created_by IS DISTINCT FROM v_user_id
       OR v_existing.quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.unit_price IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.total_amount IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.unit_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.total_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
       OR v_existing.profit IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) THEN
      RAISE EXCEPTION 'Existing reversal sale is missing or inconsistent; retry stopped.';
    END IF;

    SELECT COUNT(*) INTO v_movement_count
    FROM public.stock_movements
    WHERE created_by=v_user_id AND source_sale_id=v_existing.id;

    SELECT COUNT(*) INTO v_matching_movement_count
    FROM public.stock_movements
    WHERE created_by=v_user_id
      AND source_sale_id=v_existing.id
      AND stock_item_id=v_original.stock_item_id
      AND movement_date=v_existing.transaction_date
      AND movement_type='adjustment_in'
      AND quantity=v_original.quantity
      AND notes='Reversal of sale '||v_original.id::text||': '||btrim(p_reason)
      AND unit_cost=v_original.unit_cost
      AND total_cost=v_original.total_cost
      AND quantity NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
      AND unit_cost NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
      AND total_cost NOT IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric);

    IF v_movement_count<>1 OR v_matching_movement_count<>1 THEN
      RAISE EXCEPTION 'Reversal stock-restoration movement is missing, duplicated, or inconsistent; retry stopped.';
    END IF;

    SELECT COUNT(*) INTO v_original_bank_count
    FROM public.bank_transactions
    WHERE sale_id=v_original.id;

    v_original_bank := NULL;
    v_original_account_name := NULL;
    v_expected_bank := v_original.banking_sync_enabled IS TRUE
      AND v_original.payment_method IN ('cash','mpesa','bank');

    IF v_expected_bank THEN
      IF v_original.total_amount <= 0 THEN
        RAISE EXCEPTION 'Original synchronized sale has an invalid amount; reversal retry stopped.';
      END IF;
      IF v_original_bank_count <> 1 THEN
        RAISE EXCEPTION 'Expected exactly one original bank deposit; reversal retry stopped.';
      END IF;

      SELECT * INTO v_original_bank
      FROM public.bank_transactions
      WHERE sale_id=v_original.id
      FOR UPDATE;

      IF v_original_bank.created_by IS DISTINCT FROM v_user_id
        OR v_original_bank.transaction_type IS DISTINCT FROM 'deposit'
        OR v_original_bank.amount IS DISTINCT FROM v_original.total_amount
        OR v_original_bank.transaction_date IS DISTINCT FROM v_original.transaction_date THEN
        RAISE EXCEPTION 'Original bank deposit does not match the sale; reversal retry stopped.';
      END IF;

      SELECT account_name INTO v_original_account_name
      FROM public.bank_accounts
      WHERE id=v_original_bank.bank_account_id
        AND created_by=v_user_id
        AND opening_date <= v_original.transaction_date;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Original bank account ownership or date could not be verified; reversal retry stopped.';
      END IF;

      IF (v_original.payment_method='bank'
          AND v_original_bank.bank_account_id IS DISTINCT FROM v_original.bank_account_id)
        OR (v_original.payment_method='cash'
          AND v_original_account_name IS DISTINCT FROM 'Cash')
        OR (v_original.payment_method='mpesa'
          AND v_original_account_name IS DISTINCT FROM 'Mpesa') THEN
        RAISE EXCEPTION 'Original bank deposit uses an unexpected account; reversal retry stopped.';
      END IF;
    ELSIF v_original_bank_count <> 0 THEN
      RAISE EXCEPTION 'Unexpected original bank transaction; reversal retry stopped.';
    END IF;

    IF v_expected_bank THEN
      IF v_original_bank.created_by IS DISTINCT FROM v_user_id THEN
        RAISE EXCEPTION
          'Original bank transaction ownership could not be verified; reversal retry stopped.';
      END IF;
      IF NOT EXISTS (
        SELECT 1
        FROM public.bank_accounts
        WHERE id=v_original_bank.bank_account_id
          AND created_by=v_user_id
      ) THEN
        RAISE EXCEPTION
          'Original bank account ownership could not be verified; reversal retry stopped.';
      END IF;

      SELECT COUNT(*) INTO v_movement_count
      FROM public.bank_transactions
      WHERE sale_id=v_existing.id;

      IF v_original.total_amount>0 THEN
        SELECT COUNT(*) INTO v_matching_movement_count
        FROM public.bank_transactions
        WHERE sale_id=v_existing.id
          AND bank_account_id=v_original_bank.bank_account_id
          AND transaction_date=v_existing.transaction_date
          AND transaction_type='withdrawal'
          AND amount=v_original.total_amount
          AND reference='REV-'||left(v_existing.id::text,8)
          AND description='Reversal of sale '||v_original.id::text||': '||btrim(p_reason)
          AND created_by=v_user_id;

        IF v_movement_count<>1 OR v_matching_movement_count<>1 THEN
          RAISE EXCEPTION 'Reversal bank withdrawal is missing, duplicated, or inconsistent; retry stopped.';
        END IF;
      ELSIF v_movement_count<>0 THEN
        RAISE EXCEPTION 'Unexpected bank transaction exists for this reversal; retry stopped.';
      END IF;
    ELSE
      SELECT COUNT(*) INTO v_movement_count
      FROM public.bank_transactions
      WHERE sale_id=v_existing.id;

      IF v_movement_count<>0 THEN
        RAISE EXCEPTION 'Unexpected bank transaction exists for a reversal without an original linked transaction; retry stopped.';
      END IF;
    END IF;

    RETURN v_existing.id;
  END IF;
  SELECT * INTO v_original FROM public.sales
  WHERE id=p_original_sale_id AND created_by=v_user_id
    AND sale_type='product' AND reversed_sale_id IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original product sale not found or not eligible for reversal.'; END IF;
  IF EXISTS(SELECT 1 FROM public.sales WHERE reversed_sale_id=v_original.id) THEN
    RAISE EXCEPTION 'This sale has already been reversed.';
  END IF;
  IF v_original.unit_cost IS NULL OR v_original.total_cost IS NULL OR v_original.profit IS NULL THEN
    RAISE EXCEPTION 'This historical sale has no complete saved cost and cannot be reversed through the new cost workflow.';
  END IF;
  IF v_original.quantity IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR v_original.unit_price IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR v_original.total_amount IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR v_original.unit_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR v_original.total_cost IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR v_original.profit IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
     OR v_original.quantity <= 0 OR v_original.unit_price < 0
     OR v_original.total_amount < 0 OR v_original.unit_cost < 0
     OR v_original.total_cost < 0 THEN
    RAISE EXCEPTION 'Original sale contains an invalid numeric value; reversal stopped.';
  END IF;
  IF v_original.stock_item_id IS NULL THEN RAISE EXCEPTION 'Original sale has no linked stock item; reversal stopped.'; END IF;

  SELECT * INTO v_item FROM public.stock_items
  WHERE id=v_original.stock_item_id AND created_by=v_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Original stock item is unavailable; reversal stopped.'; END IF;
IF v_item.buying_price IS NULL OR v_item.buying_price < 0
   OR v_item.buying_price IN ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric) THEN
  RAISE EXCEPTION 'Stock item has an invalid weighted-average cost; operation stopped.';
END IF;
  v_on_hand:=public._stock_balance_for_operation(v_item.id,v_user_id,v_business_date);
  IF v_on_hand<0 THEN RAISE EXCEPTION 'Stock is negative; reversal stopped.'; END IF;
  IF v_on_hand=0 THEN
    v_new_average:=v_original.unit_cost;
  ELSE
    v_new_average:=round(((v_on_hand*v_item.buying_price)+(v_original.quantity*v_original.unit_cost))
      /(v_on_hand+v_original.quantity),2);
  END IF;

  INSERT INTO public.sales(
    transaction_date,sale_type,item_name,stock_item_id,quantity,unit_price,total_amount,
    payment_method,notes,created_by,bank_account_id,banking_sync_enabled,idempotency_key,
    unit_cost,total_cost,profit,reversed_sale_id,reversal_reason
  ) VALUES (
    v_business_date,'product','Reversal: '||v_original.item_name,v_original.stock_item_id,
    v_original.quantity,0,0,v_original.payment_method,
    'Reversal of sale '||v_original.id::text,v_user_id,v_original.bank_account_id,
    false,p_idempotency_key,v_original.unit_cost,v_original.total_cost,
    -v_original.profit,v_original.id,btrim(p_reason)
  ) RETURNING id INTO v_reversal_id;

  INSERT INTO public.stock_movements(
    stock_item_id,movement_date,movement_type,quantity,notes,created_by,
    unit_cost,total_cost,source_sale_id
  ) VALUES (
    v_original.stock_item_id,v_business_date,'adjustment_in',v_original.quantity,
    'Reversal of sale '||v_original.id::text||': '||btrim(p_reason),v_user_id,
    v_original.unit_cost,v_original.total_cost,v_reversal_id
  );

  UPDATE public.stock_items SET buying_price=v_new_average
  WHERE id=v_item.id AND created_by=v_user_id;

  SELECT COUNT(*) INTO v_original_bank_count
  FROM public.bank_transactions
  WHERE sale_id=v_original.id;

  v_original_bank := NULL;
  v_original_account_name := NULL;
  v_expected_bank := v_original.banking_sync_enabled IS TRUE
    AND v_original.payment_method IN ('cash','mpesa','bank');

  IF v_expected_bank THEN
    IF v_original.total_amount <= 0 THEN
      RAISE EXCEPTION 'Original synchronized sale has an invalid amount; reversal stopped.';
    END IF;
    IF v_original_bank_count <> 1 THEN
      RAISE EXCEPTION 'Expected exactly one original bank deposit; reversal stopped.';
    END IF;

    SELECT * INTO v_original_bank
    FROM public.bank_transactions
    WHERE sale_id=v_original.id
    FOR UPDATE;

    IF v_original_bank.created_by IS DISTINCT FROM v_user_id
      OR v_original_bank.transaction_type IS DISTINCT FROM 'deposit'
      OR v_original_bank.amount IS DISTINCT FROM v_original.total_amount
      OR v_original_bank.transaction_date IS DISTINCT FROM v_original.transaction_date THEN
      RAISE EXCEPTION 'Original bank deposit does not match the sale; reversal stopped.';
    END IF;

    SELECT account_name INTO v_original_account_name
    FROM public.bank_accounts
    WHERE id=v_original_bank.bank_account_id
      AND created_by=v_user_id
      AND opening_date <= v_original.transaction_date;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Original bank account ownership or date could not be verified; reversal stopped.';
    END IF;

    IF (v_original.payment_method='bank'
        AND v_original_bank.bank_account_id IS DISTINCT FROM v_original.bank_account_id)
      OR (v_original.payment_method='cash'
        AND v_original_account_name IS DISTINCT FROM 'Cash')
      OR (v_original.payment_method='mpesa'
        AND v_original_account_name IS DISTINCT FROM 'Mpesa') THEN
      RAISE EXCEPTION 'Original bank deposit uses an unexpected account; reversal stopped.';
    END IF;
  ELSIF v_original_bank_count <> 0 THEN
    RAISE EXCEPTION 'Unexpected original bank transaction; reversal stopped.';
  END IF;

  IF v_expected_bank THEN
    IF v_original_bank.created_by IS DISTINCT FROM v_user_id THEN
      RAISE EXCEPTION
        'Original bank transaction ownership could not be verified; reversal stopped.';
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM public.bank_accounts
      WHERE id=v_original_bank.bank_account_id
        AND created_by=v_user_id
    ) THEN
      RAISE EXCEPTION
        'Original bank account ownership could not be verified; reversal stopped.';
    END IF;

    IF v_original.total_amount>0 THEN
      INSERT INTO public.bank_transactions(
        bank_account_id,transaction_date,transaction_type,amount,reference,
        description,created_by,sale_id
      ) VALUES (
        v_original_bank.bank_account_id,v_business_date,'withdrawal',v_original.total_amount,
        'REV-'||left(v_reversal_id::text,8),
        'Reversal of sale '||v_original.id::text||': '||btrim(p_reason),
        v_user_id,v_reversal_id
      );
    END IF;
  END IF;
  RETURN v_reversal_id;
END;
$$;

CREATE OR REPLACE VIEW public.product_sale_profit
WITH (security_invoker=true) AS
SELECT
  s.id AS sale_id,s.transaction_date,
  COALESCE(original.item_name,s.item_name) AS item_name,s.stock_item_id,
  CASE WHEN s.reversed_sale_id IS NULL THEN s.quantity ELSE -s.quantity END AS quantity,
  CASE WHEN s.reversed_sale_id IS NULL THEN s.total_amount ELSE -original.total_amount END AS net_sales,
  s.unit_cost,
  CASE WHEN s.reversed_sale_id IS NULL THEN s.total_cost ELSE -s.total_cost END AS net_cost,
  s.profit AS net_profit,s.reversed_sale_id,s.reversal_reason,s.created_by
FROM public.sales s
LEFT JOIN public.sales original
  ON original.id=s.reversed_sale_id AND original.created_by=s.created_by
WHERE s.sale_type='product' AND s.created_by=auth.uid()
  AND s.unit_cost IS NOT NULL AND s.total_cost IS NOT NULL;

GRANT SELECT ON public.product_sale_profit TO authenticated;

REVOKE ALL ON FUNCTION public._stock_balance_for_operation(uuid,uuid,date) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.record_product_sale(uuid,numeric,numeric,text,uuid,date,text,boolean,uuid) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.receive_product_stock(uuid,numeric,numeric,uuid,date,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.create_stock_item_with_initial_stock(text,text,text,numeric,numeric,numeric,uuid,date,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.adjust_product_stock_in(uuid,numeric,uuid,date,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.adjust_product_stock_out(uuid,numeric,uuid,date,text) FROM PUBLIC,anon;
REVOKE ALL ON FUNCTION public.reverse_product_sale(uuid,text,uuid) FROM PUBLIC,anon;

GRANT EXECUTE ON FUNCTION public.record_product_sale(uuid,numeric,numeric,text,uuid,date,text,boolean,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.receive_product_stock(uuid,numeric,numeric,uuid,date,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_stock_item_with_initial_stock(text,text,text,numeric,numeric,numeric,uuid,date,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_product_stock_in(uuid,numeric,uuid,date,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_product_stock_out(uuid,numeric,uuid,date,text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reverse_product_sale(uuid,text,uuid) TO authenticated;

COMMIT;
