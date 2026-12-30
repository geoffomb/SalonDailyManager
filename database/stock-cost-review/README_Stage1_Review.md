# SalonDailyManager — Stage 1 corrected review package

**Production deployment record — 30 December 2026:** The Stage 1 migration was successfully installed in the production Supabase project with explicit authorization. Production verification confirmed 36 baselines, the profit view, 11 sales, and 14 bank transactions. The rollback script has not been executed. Do not rerun the migration or execute the rollback without a separate review and authorization.

## Files

- `001_product_stock_cost_migration.sql`
- `001_product_stock_cost_rollback.sql`

## Scope

This database preparation supports costed product sales, weighted-average stock costing, receipts, initial stock for newly created items, stock adjustments, and costed-sale reversals.

It is designed to preserve historical sales, service sales, existing bank records, the existing sales banking trigger/function, current RLS policies, and current table grants. These SQL scripts do not themselves update application source files. Local Stage 2 frontend changes are in progress; the complete application/database integration must be reviewed and deployed in a coordinated release before relying on these functions.

## Approved business rules

- Cutover date is **15 December 2026**.
- Existing stock quantities and `stock_items.buying_price` are captured as each item's baseline quantity and baseline average unit cost.
- Historical product sales without cost snapshots remain unchanged and are not assigned invented costs. They cannot be reversed through the new costed-sale reversal function.
- New product sales require an active stock item and are recorded atomically with their stock deduction and cost snapshot.
- A sale can use only stock available on its transaction date. Movements after that date cannot justify the sale.
- New stock operations cannot be dated in the future or before the item's baseline date.
- A backdated operation is rejected when a later-dated movement already exists for that item. This preserves chronological movement order at date-level granularity.
- Previously saved sale costs are not retroactively recalculated.
- Receipts use the actual purchase unit cost and update weighted-average cost.
- Ordinary adjustment-ins increase quantity using the existing weighted-average cost and do not change it. Adjustment-outs use the existing weighted-average cost and do not change it; they cannot oversell.
- Sale reversals are a special exception: they restore the original quantity at the original sale's saved unit cost and recalculate weighted-average cost using that returned stock.
- New stock items are created with `opening_quantity = 0`; their initial quantity is recorded as a costed receipt in the same database transaction.
- A costed product sale is reversed with a reason. The reversal restores the original quantity at the original saved unit cost and records a corresponding banking withdrawal when the original sale has a linked bank transaction.
- **Official business timezone: `Africa/Nairobi` (Kenya time, EAT / UTC+3).** All business-date defaults and future-date validation in the Stage 1 functions derive the date explicitly with `(now() AT TIME ZONE 'Africa/Nairobi')::date`; they do not rely on PostgreSQL session `CURRENT_DATE`. The database may remain on UTC. Timestamp audit fields such as `created_at DEFAULT now()` remain timestamps and are not business-date calculations.

## Important technical review items

The Stage 1 migration has been executed successfully in the separate TEST project and in a disposable local PostgreSQL database. Product-sale, receipt, adjustment, reversal, idempotent retry, banking synchronization, and local TEST application integration checks have been completed as recorded below.

The following technical review points document the pre-deployment evidence and safeguards considered. They formed part of the review before the authorized production installation:

1. The live table definitions, constraints, indexes, RLS, grants, trigger, and trigger function.
2. The PostgreSQL version and Supabase role/function ownership behavior.
3. Sale, receipt, new-item, adjustment-in, adjustment-out, reversal, idempotent retry, and concurrent-request behavior.
4. Date boundaries, same-day movement ordering, backdated-operation rejection, and stock availability as of the sale date.
5. The migration must stop and roll back if any stock movement dated on or after 15 December 2026 has a missing `unit_cost` or `total_cost`. Reconcile such movements before retrying.

6. Banking trigger behavior for cash, M-Pesa, bank, card, and other payment methods, including reversal withdrawals. Idempotent product-sale retries also validate the linked deposit's count, ownership, type, amount, date, bank-account ownership, opening date, and payment-method-specific account.
7. Numeric precision, weighted-average rounding, zero-stock behavior, and all error/rollback paths.
8. The profit view's treatment of original and reversal rows, and the app's reporting aggregation to avoid double counting.
9. The live `bank_accounts` schema uses `created_by` as the account ownership field. A read-only review confirmed that all 13 existing bank transactions reference accounts owned by their respective users. The reversal function in this draft verifies account ownership before creating a withdrawal. This static confirmation does not replace separate-database testing.

## Deployment caution

The Stage 1 migration was installed in production on 30 December 2026 after explicit authorization and successful pre-deployment review. The matching frontend changes have not yet been deployed to production. Complete the application deployment and live application verification before relying on the new application workflows. Direct table grants and RLS policies are deliberately not tightened by this Stage 1 migration.

The existing banking trigger/function, existing RLS policies, and existing table grants are not modified by this migration.

### Verified live security remediation — 24 December 2026

The following security remediation was completed and verified against the live database:

- Row-level security (RLS) is enabled on all eight application tables: `bank_accounts`, `bank_transactions`, `bank_transfers`, `expenses`, `sale_cost_snapshots`, `sales`, `stock_items`, and `stock_movements`.
- Each of these tables has an owner-scoped `ALL` policy. RLS FORCE remains disabled.
- `TRUNCATE` privileges were revoked from both `anon` and `authenticated` on all eight tables.
- PUBLIC EXECUTE was removed from `create_bank_transfer`, `sync_expense_bank_transaction`, and `sync_sale_bank_transaction`.
- `create_bank_transfer` and `sync_expense_bank_transaction` were hardened with `search_path = pg_catalog, auth, pg_temp`.
- `sync_sale_bank_transaction` remains SECURITY INVOKER.
- Existing banking transaction behavior and the existing `bank_transactions` permissions were preserved.

The remaining direct privileges for `authenticated` were verified as follows:

| Table | Remaining privileges |
|---|---|
| `bank_accounts` | INSERT, SELECT |
| `bank_transactions` | DELETE, INSERT, SELECT, UPDATE |
| `bank_transfers` | None |
| `expenses` | INSERT, SELECT |
| `sale_cost_snapshots` | INSERT, SELECT |
| `sales` | INSERT, SELECT |
| `stock_items` | SELECT only |
| `stock_movements` | SELECT only |

Live database verification on 25 December 2026 confirmed that `authenticated` has SELECT only on `stock_items` and `stock_movements`; direct INSERT, UPDATE, and DELETE privileges are not granted on these two tables. The historical reason for the difference from earlier permission records has not been established. This documentation records the verified live state and does not authorize changing database privileges.

The remaining direct write privileges, including those on `sale_cost_snapshots`, must be reviewed as part of the Stage 1 RPC migration transition. Preserve the current live restrictions unless a separate security review and explicit approval authorize a change.

Broad `service_role` and `supabase_admin` privileges/default privileges were not changed; their platform dependencies require a separate review.

These remediation steps were performed separately from the Stage 1 migration. The migration itself does not change existing table grants or RLS policies.

## Rollback

The rollback is intentionally fail-closed and is for review only; it must not be executed without separate approval and prior testing against the exact live schema in a separate database.

Before cleanup, it checks that the expected application tables, Stage 1 columns, constraints, indexes, view, and functions exist. It refuses rollback if Stage 1 sale-cost or reversal data, Stage 1 stock-movement data, or stock items created through the new workflow are detected.

It also checks that each stock item has a matching baseline and that baseline ownership, cutover date, quantity, and unit cost match the recorded original cutover state. The rollback requires `baseline_unit_cost` to match the current `stock_items.buying_price`; any mismatch stops the rollback. Receipts and sale reversals can change `buying_price` as weighted-average cost is recalculated, although those operations also create costed movement or sale records caught by earlier rollback guards. Missing or inconsistent baseline ownership, date, quantity, or unit cost stops the rollback.

The rollback does not delete sales, stock movements, sale cost snapshots, bank transactions, or stock items. It removes only the Stage 1 schema objects and added columns after its preflight checks pass. Its `DROP` statements intentionally do not use `CASCADE`; unexpected dependencies should stop the transaction. All cleanup statements are inside one transaction, so a failure should roll back the attempted cleanup.

If Stage 1 business data exists, use a forward-fix or disable plan that preserves the data; do not force the rollback. This static review does not replace PostgreSQL testing, and database dependencies and permissions must be checked in the separate test environment.

## Review status

- TEST Supabase migration: **installed successfully**. Production Supabase migration: **installed successfully on 30 December 2026**. Production verification passed. The migration was also successfully executed in a disposable local PostgreSQL database. The rollback script has not been executed.
- Production application deployment: **pending; database migrations are installed**
- Application source changes: **local frontend changes completed and build-tested; local TEST application integration checks completed; production application deployment pending**
- Bank-account ownership and banking consistency: **live schema confirmed; Stage 1 production verification confirmed all 14 bank transactions and all 11 sales remain present; all 11 sales retain matching bank deposits; local safeguards and separate-database tests completed**
- Separate-database testing: **Stage 1 migration and product-sale, banking synchronization, retry, and reversal tests completed in a disposable local PostgreSQL database; local TEST application integration checks completed; production application integration verification remains pending**
- Live security remediation: **completed 24 December 2026; deferred direct-write privilege review remains**

- Production approval: **granted; Stage 1 installation completed**
