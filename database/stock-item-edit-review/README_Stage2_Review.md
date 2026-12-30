# SalonDailyManager — Stage 2 stock item edit review package

**Review package and implementation record.**

**Production deployment record — 30 December 2026:** The Stage 2 migration was successfully installed in the production Supabase project with explicit authorization. Production verification confirmed the unique index is valid, the RPC function has the expected security settings and grants, and the stock item, baseline, sales, and banking transaction counts remain unchanged. The rollback script has not been executed. The SQL files are retained as implementation and rollback records.

## Files

- `001_update_stock_item_details.sql`
- `001_update_stock_item_details_rollback.sql`

## Background

The local `src/Stock.tsx` edit handler currently performs a direct `UPDATE` on
`public.stock_items`. The verified TEST permissions give `authenticated`
SELECT only on `stock_items`, so the direct update is expected to be denied.

The proposed function updates only:

- `item_name`
- `category`
- `minimum_quantity`

It does not update stock quantity, `buying_price`, opening quantity, active status,
stock movements, sales, cost snapshots, or banking records.

## Proposed protections

1. The function is `SECURITY DEFINER` with a restricted `search_path`.
2. It requires `auth.uid()` and updates only an active item owned by that user.
3. It validates a nonblank item name and a nonnegative minimum quantity with
   no more than two decimal places.
4. It performs a case-insensitive duplicate-name check after trimming outer
   whitespace.
5. A partial unique index enforces active-name uniqueness per owner. This index
   is the concurrency-safe protection; the function's duplicate check provides
   a clearer error for ordinary conflicts.
6. Function execution is revoked from `PUBLIC` and `anon`, and granted only to
   `authenticated`.
7. Existing table grants and RLS policies are not changed.

## Important compatibility note

The Stage 1 `create_stock_item_with_initial_stock` function inserts into
`stock_items` and uses an idempotency-key advisory lock, not a name lock.
The proposed unique index therefore also protects against a concurrent create
request. A create request that races with an existing name may receive a unique
constraint error; the Stage 1 function itself is not modified by this package.

The unique index covers rows where `is_active IS TRUE` and `created_by IS NOT
NULL`. It scopes uniqueness by `created_by`, so different owners may use the
same name. Inactive items do not block reuse.

## Pre-execution review and validation record

The pre-execution TEST evidence showed:

- `stock_items_pkey` was the only index returned by the TEST index query.

- A duplicate scan for active names using `lower(btrim(item_name))`, grouped
  by `created_by`, returned no rows.

- `authenticated` had SELECT-only direct privileges on `stock_items`.

The Stage 2 migration was subsequently installed in TEST. The recorded review
and validation covered the expected schema, ownership, function security,
grants, RLS interaction, and application RPC integration.

The local application was updated to call the RPC using the exact parameter
names listed below, and the TEST workflow was checked.

The unique-index conflict path during simultaneous item creation has not been
independently confirmed by the recorded test evidence and remains an
unverified concurrency test.

## Application integration

The local `src/Stock.tsx` frontend now calls
`supabase.rpc('update_stock_item_details', { ... })`, passing the following
parameters:

- `p_stock_item_id`
- `p_item_name`
- `p_category`
- `p_minimum_quantity`

The frontend integration was tested against the TEST Supabase project.
The Stage 2 database migration is installed in production. Production application deployment and live application verification remain pending.

## Rollback

The rollback removes only the Stage 2 function and index. It does not delete
or modify business records. However, once the application uses the RPC,
removing the function will make the Edit action unavailable until the app is
reverted or another compatible function is installed.

Do not run rollback while the deployed/local application depends on this RPC.
The rollback uses no `CASCADE`; unexpected dependencies should stop it.

## Status

- Package prepared and statically reviewed: **yes**
- Stage 2 SQL installed in TEST: **yes**
- Frontend RPC integration in `src/Stock.tsx`: **completed**
- Local TEST workflow verification: **completed**
- Production approval: **granted; Stage 2 installation completed on 30 December 2026**
- Production database migration: **installed and verified**

- Production application deployment: **pending**
