# SalonDailyManager — Stage 2 stock item edit review package (revised)

**Review files only. Do not execute either SQL script or apply the frontend proposal without separate approval.**

This is a revised proposal for the separate TEST project. It is not production-approved. No production changes are authorized.

## Files

- `001_update_stock_item_details.sql` — proposed TEST migration.
- `001_update_stock_item_details_rollback.sql` — proposed rollback.
- `FRONTEND_INTEGRATION_REVIEW.md` — proposed local frontend integration, not applied.
- `README_Stage2_Review.md` — this document.

## Evidence incorporated from the TEST review

The user supplied read-only TEST query results confirming:

- `stock_items.id`: UUID, NOT NULL.
- `created_by`: UUID, NOT NULL, references `auth.users(id)`.
- `item_name`: TEXT, NOT NULL.
- `category`: TEXT, nullable.
- `minimum_quantity`: NUMERIC(12,2), NOT NULL.
- `is_active`: BOOLEAN, NOT NULL.
- Existing minimum quantity constraint requires a nonnegative value.
- `stock_items` has RLS enabled and FORCE RLS disabled.
- The `Owner access` policy applies to authenticated users and checks `created_by = auth.uid()`.
- Existing Stage 1 `create_stock_item_with_initial_stock` and `reverse_product_sale` functions are owned by `postgres`, use SECURITY DEFINER, and set `search_path=pg_catalog, pg_temp`; their reported ACL grants execution to authenticated and postgres.
- TEST `stock_items` currently has only the primary-key index.
- Earlier duplicate scan for active names grouped by owner and `lower(btrim(item_name))` returned no rows.
- `authenticated` has SELECT-only direct privileges on `stock_items`.

These results are observations from the reviewed TEST environment. Recheck them immediately before any future approved execution.

## What the revised SQL proposes

1. A partial unique expression index on `(created_by, lower(btrim(item_name)))` for active items.
2. A SECURITY DEFINER RPC named `public.update_stock_item_details(uuid,text,text,numeric)`.
3. The RPC requires `auth.uid()`, trims and validates the name/category, validates minimum quantity as 0–9,999,999,999.99 with at most two decimal places, checks for another active name, and updates only:
   - `item_name`
   - `category`
   - `minimum_quantity`
4. The UPDATE is scoped to the signed-in user's active item.
5. The unique index is the final protection against concurrent duplicate create/edit requests. A unique violation is translated to a clear duplicate-name error.
6. Function execution is revoked from PUBLIC, anon, and authenticated, then granted to authenticated.
7. The migration preflight verifies it is being run as `postgres`, that `postgres` owns `stock_items`, that FORCE RLS is disabled, that the six relevant columns have the reviewed types/nullability, that the function/index names are unused, and that no duplicate active names already exist.

The function does not change stock quantity, opening quantity, buying price, stock movements, sales, cost snapshots, banking records, triggers, RLS policies, or direct table grants.

## Important caveats

- The preflight deliberately stops if the execution role is not `postgres`, if `postgres` does not own `stock_items`, or if FORCE RLS is enabled. Do not weaken these guards just to make the script run.
- The unique index covers active rows and is scoped by `created_by`. It enforces one normalized active name per owner. This is a business-rule change that must be explicitly accepted.
- Stage 1 `create_stock_item_with_initial_stock` uses an idempotency-key advisory lock, not a name lock. The unique index is intended to arbitrate a concurrent create/edit name collision. The create RPC may still surface a unique-constraint error; its behavior must be tested.
- The function catches unique violations during its UPDATE and reports a duplicate-name error. Confirm that the actual TEST behavior and returned Supabase error shape are acceptable.
- The SQL package has not been run through a PostgreSQL parser, tested in a disposable clone, or applied to TEST.
- A static review cannot prove all role, ownership, grant, dependency, or application behavior.

## Frontend integration required

The current `src/Stock.tsx` handler performs a direct UPDATE, but TEST authenticated users have SELECT-only direct access to `stock_items`. The frontend must later call the RPC with the exact parameter names:

- `p_stock_item_id`
- `p_item_name`
- `p_category`
- `p_minimum_quantity`

The current input uses `step="0.001"` while the column is NUMERIC(12,2). The proposal changes it to `step="0.01"` and validates at most two decimal places. See `FRONTEND_INTEGRATION_REVIEW.md`.

The frontend change is not included or applied by this package.

## Required tests before any production consideration

Only after explicit approval to test on TEST, and after taking/confirming a fresh TEST backup:

1. Validate SQL syntax and run the migration in a disposable clone first.
2. Confirm function owner, SECURITY DEFINER, `search_path`, and effective ACL after installation.
3. Confirm authenticated owner can edit name/category/minimum quantity.
4. Confirm user cannot edit another owner's item, an inactive item, or a nonexistent item.
5. Confirm blank names, negative values, more than two decimal places, and numeric overflow are rejected.
6. Confirm duplicate names are rejected case-insensitively and after trimming.
7. Confirm a simultaneous create/edit collision leaves only one active normalized name and does not corrupt stock.
8. Confirm quantities, buying prices, opening quantities, movements, sales, cost snapshots, and banking records remain unchanged.
9. Verify the local app workflow and error handling before considering any deployment.

## Rollback

The rollback removes only the Stage 2 function and index, without CASCADE. It checks the expected objects exist and requires the `postgres` role. Do not run it while an application version depends on the RPC. Roll back the frontend dependency first, under separate approval.

## Status

- Revised package prepared for static review: **yes**
- TEST schema evidence incorporated: **yes**
- SQL parser validation: **not performed**
- Disposable-clone execution: **not performed**
- Applied to TEST: **not performed**
- Frontend source changed: **not performed**
- TEST workflow verification: **not performed**
- Production approval: **not granted**
- Production deployment: **not performed**
