
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Package, Plus, RefreshCw, AlertTriangle } from 'lucide-react';
import { supabase } from './lib/supabase';
import './Stock.css';

type StockItem = {
  id: string;
  item_name: string;
  category: string | null;
  unit: string;
  opening_quantity: number | string;
  minimum_quantity: number | string;
  buying_price: number | string | null;
  is_active: boolean;
};

type StockMovement = {
  id: string;
  stock_item_id: string;
  movement_date: string;
  movement_type: 'received' | 'sold' | 'adjustment_in' | 'adjustment_out';
  quantity: number | string;
  notes: string | null;
};

type StockBaseline = {
  stock_item_id: string;
  baseline_date: string;
  baseline_quantity: number | string;
  baseline_unit_cost: number | string;
};

type StockBalance = StockItem & {
  current_quantity: number;
  baseline_date: string;
};

type Props = {
  selectedDate: string;
};

const movementTypes = [
  { value: 'received', label: 'Stock Received' },
  { value: 'adjustment_in', label: 'Adjustment In' },
  { value: 'adjustment_out', label: 'Adjustment Out' },
] as const;

function quantity(value: number) {
  return Number(value).toLocaleString('en-KE', {
    maximumFractionDigits: 3,
  });
}

function money(value: number) {
  return `KES ${Number(value).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function Stock({ selectedDate }: Props) {
  const pendingAddKey = useRef<{ signature: string; key: string } | null>(null);
  const pendingMovementKey = useRef<{ signature: string; key: string } | null>(null);
  const [items, setItems] = useState<StockBalance[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [itemName, setItemName] = useState('');
  const [category, setCategory] = useState('');
  const [unit, setUnit] = useState('piece');
  const [openingQuantity, setOpeningQuantity] = useState('0');
  const [minimumQuantity, setMinimumQuantity] = useState('0');
  const [buyingPrice, setBuyingPrice] = useState('');
  const [editingItemId, setEditingItemId] = useState('');
  const [editItemName, setEditItemName] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editMinimumQuantity, setEditMinimumQuantity] = useState('0');
  const [selectedItemId, setSelectedItemId] = useState('');
  const [movementType, setMovementType] =
    useState<StockMovement['movement_type']>('received');
  const [movementQuantity, setMovementQuantity] = useState('');
  const [movementUnitCost, setMovementUnitCost] = useState('');
  const [notes, setNotes] = useState('');
  const [fetching, setFetching] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function loadStock() {
    setFetching(true);
    setError('');

    const { data: itemData, error: itemError } = await supabase
      .from('stock_items')
      .select('id, item_name, category, unit, opening_quantity, minimum_quantity, buying_price, is_active')
      .eq('is_active', true)
      .order('item_name', { ascending: true });

    if (itemError) {
      setItems([]);
      setMovements([]);
      setError(`Unable to load stock items: ${itemError.message}`);
      setFetching(false);
      return;
    }

    const itemRows = (itemData ?? []) as StockItem[];
    const itemIds = itemRows.map((item) => item.id);

    if (itemIds.length === 0) {
      setItems([]);
      setMovements([]);
      setSelectedItemId('');
      setFetching(false);
      return;
    }

    const { data: baselineData, error: baselineError } = await supabase
      .from('stock_cost_baselines')
      .select('stock_item_id, baseline_date, baseline_quantity, baseline_unit_cost')
      .in('stock_item_id', itemIds);

    if (baselineError) {
      setItems([]);
      setMovements([]);
      setError(`Unable to load stock cost baselines: ${baselineError.message}. The Stage 1 migration and baseline read permission must be applied before using this stock screen.`);
      setFetching(false);
      return;
    }

    const baselineRows = (baselineData ?? []) as StockBaseline[];
    const baselinesByItem = new Map(
      baselineRows.map((baseline) => [baseline.stock_item_id, baseline])
    );

    const missingBaseline = itemRows.find(
      (item) => !baselinesByItem.has(item.id)
    );

    if (missingBaseline) {
      setItems([]);
      setMovements([]);
      setError(`Stock baseline is missing for ${missingBaseline.item_name}. Please resolve the baseline before using stock balances.`);
      setFetching(false);
      return;
    }

    const earlierThanBaseline = itemRows.find((item) => {
      const baseline = baselinesByItem.get(item.id);
      return baseline && selectedDate < baseline.baseline_date;
    });

    if (earlierThanBaseline) {
      const baseline = baselinesByItem.get(earlierThanBaseline.id);
      setItems([]);
      setMovements([]);
      setError(`The stock baseline for ${earlierThanBaseline.item_name} starts on ${baseline?.baseline_date}. Select that date or a later date to view valid stock balances.`);
      setFetching(false);
      return;
    }

    const { data: movementData, error: movementError } = await supabase
      .from('stock_movements')
      .select('id, stock_item_id, movement_date, movement_type, quantity, notes')
      .in('stock_item_id', itemIds)
      .lte('movement_date', selectedDate)
      .order('movement_date', { ascending: false });

    if (movementError) {
      setItems([]);
      setMovements([]);
      setError(`Unable to load stock movements: ${movementError.message}`);
      setFetching(false);
      return;
    }

    const movementRows = (movementData ?? []) as StockMovement[];
    const validMovements = movementRows.filter((movement) => {
      const baseline = baselinesByItem.get(movement.stock_item_id);
      return baseline && movement.movement_date >= baseline.baseline_date;
    });

    const balances = itemRows.map((item) => {
      const baseline = baselinesByItem.get(item.id)!;
      const itemMovements = validMovements.filter(
        (movement) => movement.stock_item_id === item.id
      );

      const currentQuantity = itemMovements.reduce((balance, movement) => {
        const amount = Number(movement.quantity);
        if (
          movement.movement_type === 'received' ||
          movement.movement_type === 'adjustment_in'
        ) {
          return balance + amount;
        }
        return balance - amount;
      }, Number(baseline.baseline_quantity));

      return {
        ...item,
        current_quantity: currentQuantity,
        baseline_date: baseline.baseline_date,
      };
    });

    setItems(balances);
    setMovements(
      validMovements.filter((movement) => movement.movement_date === selectedDate)
    );

    if (!selectedItemId || !itemIds.includes(selectedItemId)) {
      setSelectedItemId(itemIds[0] ?? '');
    }

    setFetching(false);
  }

  useEffect(() => {
    loadStock();
    // Reload stock when the reporting date changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate]);

  async function handleAddItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');

    const name = itemName.trim();
    const quantityText = openingQuantity.trim();
    const minimumText = minimumQuantity.trim();
    const enteredQuantity = Number(openingQuantity);
    const minimum = Number(minimumQuantity);
    const enteredBuyingPrice = buyingPrice.trim() === '' ? null : Number(buyingPrice);
    const enteredUnit = unit.trim() || 'piece';

    if (!name) {
      setError('Please enter an item name.');
      return;
    }

    const quantityHasAtMostTwoDecimalPlaces =
      /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/;

    if (!quantityHasAtMostTwoDecimalPlaces.test(quantityText)) {
      setError('Stock quantity must use no more than 2 decimal places.');
      return;
    }

    if (
      !Number.isFinite(enteredQuantity) ||
      enteredQuantity <= 0 ||
      !Number.isFinite(minimum) ||
      minimum < 0 ||
      enteredBuyingPrice === null ||
      !Number.isFinite(enteredBuyingPrice) ||
      enteredBuyingPrice < 0
    ) {
      setError('Enter a quantity greater than zero, a valid minimum quantity, and a purchase cost per unit of zero or greater.');
      return;
    }

    setSaving(true);

    try {
      const { data: existingItems, error: lookupError } = await supabase
        .from('stock_items')
        .select('id, item_name, unit')
        .eq('is_active', true);

      if (lookupError) {
        throw new Error(`Unable to check existing stock: ${lookupError.message}`);
      }

      const matches = (existingItems ?? []).filter(
        (item) =>
          item.item_name.trim().toLocaleLowerCase() === name.toLocaleLowerCase()
      );

      if (matches.length > 1) {
        throw new Error(
          'More than one active record exists for this product. Please resolve the duplicates first.'
        );
      }

      const createSignature = JSON.stringify({
        action: 'create',
        name,
        category: category.trim() || null,
        unit: enteredUnit,
        minimum,
        quantity: enteredQuantity,
        unitCost: enteredBuyingPrice,
        date: selectedDate,
        notes: 'Initial stock received',
      });

      if (
        (matches.length === 0 || pendingAddKey.current?.signature === createSignature) &&
        !quantityHasAtMostTwoDecimalPlaces.test(minimumText)
      ) {
        setError('Minimum quantity must use no more than 2 decimal places.');
        return;
      }

      // If an earlier creation may have succeeded without its response
      // reaching the browser, retry that same creation with its original key.
      if (pendingAddKey.current?.signature === createSignature) {
        const { data: retriedItemId, error: retryError } = await supabase.rpc(
          'create_stock_item_with_initial_stock',
          {
            p_item_name: name,
            p_category: category.trim() || null,
            p_unit: enteredUnit,
            p_minimum_quantity: minimum,
            p_initial_quantity: enteredQuantity,
            p_initial_unit_cost: enteredBuyingPrice,
            p_idempotency_key: pendingAddKey.current.key,
            p_initial_date: selectedDate,
            p_notes: 'Initial stock received',
          }
        );

        if (retryError) {
          throw new Error(`Unable to retry stock item creation: ${retryError.message}`);
        }

        pendingAddKey.current = null;
        setSuccess('New stock item and its initial costed receipt were created successfully.');
        setSelectedItemId(retriedItemId);
        setItemName('');
        setCategory('');
        setUnit('piece');
        setOpeningQuantity('0');
        setMinimumQuantity('0');
        setBuyingPrice('');
        await loadStock();
        return;
      }

      if (matches.length === 1) {
        const existing = matches[0];

        if (
          existing.unit.trim().toLocaleLowerCase() !==
          enteredUnit.toLocaleLowerCase()
        ) {
          throw new Error(
            `This product is already recorded in ${existing.unit}. Please use the same unit.`
          );
        }

        const signature = JSON.stringify({
          action: 'receive',
          stockItemId: existing.id,
          quantity: enteredQuantity,
          unitCost: enteredBuyingPrice,
          date: selectedDate,
          notes: 'Additional stock received',
        });

        if (!pendingAddKey.current || pendingAddKey.current.signature !== signature) {
          pendingAddKey.current = {
            signature,
            key: crypto.randomUUID(),
          };
        }

        const { error: receiptError } = await supabase.rpc('receive_product_stock', {
          p_stock_item_id: existing.id,
          p_quantity: enteredQuantity,
          p_unit_cost: enteredBuyingPrice,
          p_idempotency_key: pendingAddKey.current.key,
          p_movement_date: selectedDate,
          p_notes: 'Additional stock received',
        });

        if (receiptError) {
          throw new Error(`Unable to record additional stock: ${receiptError.message}`);
        }

        pendingAddKey.current = null;
        setSuccess(
          `Added ${quantity(enteredQuantity)} ${existing.unit} to existing stock for ${existing.item_name}.`
        );
        setSelectedItemId(existing.id);
      } else {

        if (!pendingAddKey.current || pendingAddKey.current.signature !== createSignature) {
          pendingAddKey.current = {
            signature: createSignature,
            key: crypto.randomUUID(),
          };
        }

        const { data: newItemId, error: createError } = await supabase.rpc(
          'create_stock_item_with_initial_stock',
          {
            p_item_name: name,
            p_category: category.trim() || null,
            p_unit: enteredUnit,
            p_minimum_quantity: minimum,
            p_initial_quantity: enteredQuantity,
            p_initial_unit_cost: enteredBuyingPrice,
            p_idempotency_key: pendingAddKey.current.key,
            p_initial_date: selectedDate,
            p_notes: 'Initial stock received',
          }
        );

        if (createError) {
          throw new Error(`Unable to create stock item and initial receipt: ${createError.message}`);
        }

        pendingAddKey.current = null;
        setSuccess('New stock item and its initial costed receipt were created successfully.');
        setSelectedItemId(newItemId);
      }

      setItemName('');
      setCategory('');
      setUnit('piece');
      setOpeningQuantity('0');
      setMinimumQuantity('0');
      setBuyingPrice('');

      await loadStock();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'An unexpected error occurred.'
      );
    } finally {
      setSaving(false);
    }
  }

  function startEditing(item: StockBalance) {
    setEditingItemId(item.id);
    setEditItemName(item.item_name);
    setEditCategory(item.category ?? '');
    setEditMinimumQuantity(String(item.minimum_quantity));
    setError('');
    setSuccess('');
  }

  function cancelEditing() {
    setEditingItemId('');
    setEditItemName('');
    setEditCategory('');
    setEditMinimumQuantity('0');
  }

  async function handleUpdateItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');

    const name = editItemName.trim();
    const minimumText = editMinimumQuantity.trim();
    const minimum = Number(minimumText);

    if (!name) {
      setError('Please enter an item name.');
      return;
    }

    if (
      !/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(minimumText) ||
      !Number.isFinite(minimum) ||
      minimum < 0 ||
      minimum > 9999999999.99
    ) {
      setError('Minimum quantity must be between 0 and 9999999999.99 with no more than 2 decimal places.');
      return;
    }

    setSaving(true);

    try {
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

      cancelEditing();
      setSuccess('Stock item details updated successfully.');
      await loadStock();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'An unexpected error occurred.'
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleAddMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');

    const movementQuantityText = movementQuantity.trim();
    const amount = Number(movementQuantity);
    const enteredUnitCost =
      movementUnitCost.trim() === '' ? null : Number(movementUnitCost);
    const movementNotes = notes.trim() || null;

    if (!selectedItemId) {
      setError('Please create or select a stock item first.');
      return;
    }

    if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(movementQuantityText)) {
      setError('Movement quantity must use no more than 2 decimal places.');
      return;
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Movement quantity must be greater than zero.');
      return;
    }

    if (
      movementType === 'received' &&
      (enteredUnitCost === null ||
        !Number.isFinite(enteredUnitCost) ||
        enteredUnitCost < 0)
    ) {
      setError('Enter a valid purchase cost per unit of zero or greater for stock received.');
      return;
    }

    if (
      movementType !== 'received' &&
      movementType !== 'adjustment_in' &&
      movementType !== 'adjustment_out'
    ) {
      setError('This movement type is not available. Record product sales through Product Sales.');
      return;
    }

    const selectedItem = items.find((item) => item.id === selectedItemId);

    if (
      movementType === 'adjustment_out' &&
      selectedItem &&
      amount > selectedItem.current_quantity
    ) {
      setError('This quantity is greater than the available stock.');
      return;
    }

    const signature = JSON.stringify({
      type: movementType,
      stockItemId: selectedItemId,
      quantity: amount,
      unitCost: movementType === 'received' ? enteredUnitCost : null,
      date: selectedDate,
      notes: movementNotes,
    });

    if (
      !pendingMovementKey.current ||
      pendingMovementKey.current.signature !== signature
    ) {
      pendingMovementKey.current = {
        signature,
        key: crypto.randomUUID(),
      };
    }

    setSaving(true);

    try {
      let rpcName:
        | 'receive_product_stock'
        | 'adjust_product_stock_in'
        | 'adjust_product_stock_out';

      let rpcArgs: Record<string, string | number | null>;

      if (movementType === 'received') {
        rpcName = 'receive_product_stock';
        rpcArgs = {
          p_stock_item_id: selectedItemId,
          p_quantity: amount,
          p_unit_cost: enteredUnitCost,
          p_idempotency_key: pendingMovementKey.current.key,
          p_movement_date: selectedDate,
          p_notes: movementNotes,
        };
      } else if (movementType === 'adjustment_in') {
        rpcName = 'adjust_product_stock_in';
        rpcArgs = {
          p_stock_item_id: selectedItemId,
          p_quantity: amount,
          p_idempotency_key: pendingMovementKey.current.key,
          p_movement_date: selectedDate,
          p_notes: movementNotes,
        };
      } else {
        rpcName = 'adjust_product_stock_out';
        rpcArgs = {
          p_stock_item_id: selectedItemId,
          p_quantity: amount,
          p_idempotency_key: pendingMovementKey.current.key,
          p_movement_date: selectedDate,
          p_notes: movementNotes,
        };
      }

      const { error: movementError } = await supabase.rpc(rpcName, rpcArgs);

      if (movementError) {
        throw new Error(`Unable to record stock movement: ${movementError.message}`);
      }

      pendingMovementKey.current = null;

      const label = movementTypes.find(
        (type) => type.value === movementType
      )?.label;

      setSuccess(`${label} recorded successfully.`);
      setMovementQuantity('');
      setMovementUnitCost('');
      setNotes('');
      await loadStock();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'An unexpected error occurred.'
      );
    } finally {
      setSaving(false);
    }
  }

  const totalItems = items.length;
  const totalStockValue = items.reduce((total, item) => {
    if (item.buying_price === null) return total;
    return total + item.current_quantity * Number(item.buying_price);
  }, 0);
  const lowStockItems = items.filter(
    (item) => item.current_quantity <= Number(item.minimum_quantity)
  );
  const selectedItem = items.find((item) => item.id === selectedItemId);
  const itemNames = new Map(items.map((item) => [item.id, item.item_name]));

  const movementLabel = (type: StockMovement['movement_type']) =>
    movementTypes.find((movement) => movement.value === type)?.label ?? type;

  return (
    <div className="stock-page">
      <div className="stock-heading">
        <div>
          <span className="eyebrow">INVENTORY MANAGEMENT</span>
          <h2>Stock</h2>
          <p>Manage stock quantities, incoming items and usage.</p>
        </div>
        <div className="stock-icon"><Package size={24} /></div>
      </div>

      {error && <div className="stock-message stock-error">{error}</div>}
      {success && <div className="stock-message stock-success">{success}</div>}

      <div className="stock-summary-grid">
        <div className="stock-summary-card">
          <span>Active Stock Items</span>
          <strong>{fetching ? '—' : totalItems}</strong>
        </div>
        <div className="stock-summary-card">
          <span>Low Stock Items</span>
          <strong>{fetching ? '—' : lowStockItems.length}</strong>
        </div>
        <div className="stock-summary-card">
          <span>Movements on {selectedDate}</span>
          <strong>{fetching ? '—' : movements.length}</strong>
        </div>
        <div className="stock-summary-card">
          <span>Total Stock Value</span>
          <strong>{fetching ? '—' : money(totalStockValue)}</strong>
        </div>
      </div>

      {lowStockItems.length > 0 && !fetching && (
        <div className="stock-warning">
          <AlertTriangle size={19} />
          <div>
            <strong>Low stock alert</strong>
            <p>
              {lowStockItems.map((item) => item.item_name).join(', ')}
            </p>
          </div>
        </div>
      )}

      <div className="stock-card">
        <div className="stock-card-heading">
          <div>
            <h3>Add or Restock Item</h3>
            <p>Existing items receive additional stock; new items are created once.</p>
          </div>
          <Plus size={21} />
        </div>

        <form onSubmit={handleAddItem}>
          <div className="stock-form-grid">
            <div className="stock-field">
              <label>Item Name *</label>
              <input
                value={itemName}
                onChange={(event) => setItemName(event.target.value)}
                placeholder="e.g. Shampoo"
                required
              />
            </div>
            <div className="stock-field">
              <label>Category (Optional)</label>
              <input
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                placeholder="e.g. Hair Products"
              />
            </div>
            <div className="stock-field">
              <label>Unit *</label>
              <input
                value={unit}
                onChange={(event) => setUnit(event.target.value)}
                placeholder="piece, bottle, litre..."
                required
              />
            </div>
            <div className="stock-field">
              <label>Quantity to Add *</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={openingQuantity}
                onChange={(event) => setOpeningQuantity(event.target.value)}
                required
              />
            </div>
            <div className="stock-field">
              <label>Purchase Cost per Unit (KES) *</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={buyingPrice}
                onChange={(event) => setBuyingPrice(event.target.value)}
                placeholder="Enter purchase cost per unit"
                required
              />
            </div>
            <div className="stock-field">
              <label>Minimum Quantity *</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={minimumQuantity}
                onChange={(event) => setMinimumQuantity(event.target.value)}
                required
              />
            </div>
          </div>
          <button className="stock-save-button" type="submit" disabled={saving}>
            {saving ? 'Saving...' : 'Add Stock / Restock'}
          </button>
        </form>
      </div>

      <div className="stock-card">
        <div className="stock-card-heading">
          <div>
            <h3>Record Stock Movement</h3>
            <p>Record stock receipts and adjustments for {selectedDate}. Product sales are recorded through Product Sales.</p>
          </div>
          <Plus size={21} />
        </div>

        {items.length === 0 && !fetching ? (
          <p className="stock-empty">Add a stock item before recording movements.</p>
        ) : (
          <form onSubmit={handleAddMovement}>
            <div className="stock-form-grid">
              <div className="stock-field stock-full-width">
                <label>Stock Item *</label>
                <select
                  value={selectedItemId}
                  onChange={(event) => setSelectedItemId(event.target.value)}
                  required
                >
                  {items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.item_name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="stock-field">
                <label>Movement Type *</label>
                <select
                  value={movementType}
                  onChange={(event) =>
                    setMovementType(event.target.value as StockMovement['movement_type'])
                  }
                >
                  {movementTypes.map((type) => (
                    <option key={type.value} value={type.value}>
                      {type.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="stock-field">
                <label>Quantity *</label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={movementQuantity}
                  onChange={(event) => setMovementQuantity(event.target.value)}
                  placeholder="Enter quantity"
                  required
                />
              </div>
              {movementType === 'received' && (
                <div className="stock-field">
                  <label>Purchase Cost per Unit (KES) *</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={movementUnitCost}
                    onChange={(event) => setMovementUnitCost(event.target.value)}
                    placeholder="Enter purchase cost per unit"
                    required
                  />
                </div>
              )}
              <div className="stock-field stock-full-width">
                <label>Notes (Optional)</label>
                <input
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  placeholder="Add details about this movement"
                />
              </div>
            </div>

            {selectedItem && (
              <p className="stock-available">
                Available quantity: <strong>
                  {quantity(selectedItem.current_quantity)} {selectedItem.unit}
                </strong>
              </p>
            )}

            <button
              className="stock-save-button"
              type="submit"
              disabled={saving || fetching}
            >
              {saving ? 'Saving...' : 'Record Movement'}
            </button>
          </form>
        )}
      </div>

      <div className="stock-card">
        <div className="stock-card-heading">
          <div>
            <h3>Current Stock</h3>
            <p>Quantities calculated up to {selectedDate}.</p>
          </div>
          <button
            type="button"
            className="stock-refresh"
            onClick={loadStock}
            disabled={fetching}
            aria-label="Refresh stock"
          >
            <RefreshCw size={18} />
          </button>
        </div>

        {editingItemId && (
          <form className="stock-edit-form" onSubmit={handleUpdateItem}>
            <h4>Edit Stock Item</h4>
            <div className="stock-form-grid">
              <div className="stock-field">
                <label>Item Name *</label>
                <input
                  value={editItemName}
                  onChange={(event) => setEditItemName(event.target.value)}
                  required
                />
              </div>
              <div className="stock-field">
                <label>Category (Optional)</label>
                <input
                  value={editCategory}
                  onChange={(event) => setEditCategory(event.target.value)}
                />
              </div>
              <div className="stock-field">
                <label>Minimum Quantity *</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={editMinimumQuantity}
                  onChange={(event) => setEditMinimumQuantity(event.target.value)}
                  required
                />
              </div>
            </div>
            <p className="stock-edit-note">
              The item's unit, current quantity and stock movement history will not be changed.
            </p>
            <div className="stock-edit-actions">
              <button className="stock-save-button" type="submit" disabled={saving}>
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
              <button
                type="button"
                className="stock-cancel-button"
                onClick={cancelEditing}
                disabled={saving}
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {fetching ? (
          <p className="stock-empty">Loading stock...</p>
        ) : items.length === 0 ? (
          <p className="stock-empty">No active stock items have been added.</p>
        ) : (
          <div className="stock-table-wrapper">
            <table className="stock-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Category</th>
                  <th>Available</th>
                  <th>Average Unit Cost</th>
                  <th>Stock Value</th>
                  <th>Minimum</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => {
                  const isLow =
                    item.current_quantity <= Number(item.minimum_quantity);

                  return (
                    <tr key={item.id}>
                      <td><strong>{item.item_name}</strong></td>
                      <td>{item.category || '—'}</td>
                      <td>
                        {quantity(item.current_quantity)} {item.unit}
                      </td>
                      <td>
                        {item.buying_price === null
                          ? 'Not Set'
                          : money(Number(item.buying_price))}
                      </td>
                      <td>
                        {item.buying_price === null
                          ? '—'
                          : money(item.current_quantity * Number(item.buying_price))}
                      </td>
                      <td>
                        {quantity(Number(item.minimum_quantity))} {item.unit}
                      </td>
                      <td>
                        <span className={`stock-status ${isLow ? 'low' : 'normal'}`}>
                          {isLow ? 'Low Stock' : 'In Stock'}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="stock-edit-button"
                          onClick={() => startEditing(item)}
                          disabled={saving}
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="stock-card">
        <div className="stock-card-heading">
          <div>
            <h3>Movement History</h3>
            <p>Stock movements recorded on {selectedDate}.</p>
          </div>
        </div>

        {fetching ? (
          <p className="stock-empty">Loading movements...</p>
        ) : movements.length === 0 ? (
          <p className="stock-empty">No stock movements recorded for this date.</p>
        ) : (
          <div className="stock-table-wrapper">
            <table className="stock-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Movement</th>
                  <th>Quantity</th>
                  <th>Notes</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((movement) => (
                  <tr key={movement.id}>
                    <td><strong>{itemNames.get(movement.stock_item_id) || 'Stock item'}</strong></td>
                    <td>{movementLabel(movement.movement_type)}</td>
                    <td>{quantity(Number(movement.quantity))}</td>
                    <td>{movement.notes || '—'}</td>
                    <td>{movement.movement_date}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className="stock-footnote">
          Saved stock movements are displayed without edit or delete controls.
          Product sales recorded through Product Sales automatically update stock quantities.
        </p>
      </div>
    </div>
  );
}
