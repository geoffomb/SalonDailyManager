# Stage 2 frontend integration notes — review only

**No application source file is changed by this package.**

The current `src/Stock.tsx` edit handler:
- validates the item name and minimum quantity;
- queries active items and checks duplicates in JavaScript;
- directly updates `public.stock_items`;
- reloads stock after success.

TEST grants `authenticated` SELECT-only direct access to `stock_items`, so the direct UPDATE is expected to be denied.

## Required frontend changes (proposal only)

1. Keep the existing edit form and success/cancel/reload behavior.
2. Change the minimum quantity input from `step="0.001"` to `step="0.01"`.
3. Validate that the entered minimum quantity is nonnegative, has at most two decimal places, and does not exceed `9999999999.99`.
4. Remove the client-side duplicate-name query/check. The RPC performs the duplicate check using PostgreSQL's `lower(btrim(...))`, and the unique index is the final concurrency-safe authority. This avoids relying on JavaScript `toLocaleLowerCase()` semantics.
5. Replace the direct `.from('stock_items').update(...)` call with:

```tsx
const { error: updateError } = await supabase.rpc(
  'update_stock_item_details',
  {
    p_stock_item_id: editingItemId,
    p_item_name: name,
    p_category: editCategory.trim() || null,
    p_minimum_quantity: minimum,
  }
);

if (updateError) {
  throw new Error(`Unable to update stock item: ${updateError.message}`);
}
```

The existing `cancelEditing()`, success message, and `await loadStock()` can remain after a successful RPC call.

## Suggested minimum quantity validation

Use the original input string so decimal places are checked before conversion:

```tsx
const minimumText = editMinimumQuantity.trim();
const minimum = Number(minimumText);

if (
  !/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(minimumText) ||
  !Number.isFinite(minimum) ||
  minimum < 0 ||
  minimum > 9999999999.99
) {
  setError('Minimum quantity must be between 0 and 9999999999.99 with no more than 2 decimal places.');
  return;
}
```

This is a proposal to review, not an instruction to edit the source now. Confirm the app's existing input behavior before adopting the regular expression.

## Important deployment coordination

The frontend RPC call must not be deployed before the function exists in the target database. Conversely, rollback must not remove the function while an application version still depends on it.
