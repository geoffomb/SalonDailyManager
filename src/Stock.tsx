import { useEffect, useState, type FormEvent } from 'react';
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

type StockBalance = StockItem & {
  current_quantity: number;
};

type Props = {
  selectedDate: string;
};

const movementTypes = [
  { value: 'received', label: 'Stock Received' },
  { value: 'sold', label: 'Stock Sold' },
  { value: 'adjustment_in', label: 'Adjustment In' },
  { value: 'adjustment_out', label: 'Adjustment Out' },
] as const;

function quantity(value: number) {
  return Number(value).toLocaleString('en-KE', {
    maximumFractionDigits: 3,
  });
}

export default function Stock({ selectedDate }: Props) {
  const [items, setItems] = useState<StockBalance[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [itemName, setItemName] = useState('');
  const [category, setCategory] = useState('');
  const [unit, setUnit] = useState('piece');
  const [openingQuantity, setOpeningQuantity] = useState('0');
  const [minimumQuantity, setMinimumQuantity] = useState('0');
  const [selectedItemId, setSelectedItemId] = useState('');
  const [movementType, setMovementType] =
    useState<StockMovement['movement_type']>('received');
  const [movementQuantity, setMovementQuantity] = useState('');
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
      .select('id, item_name, category, unit, opening_quantity, minimum_quantity, is_active')
      .eq('is_active', true)
      .order('item_name', { ascending: true });

    if (itemError) {
      setError(`Unable to load stock items: ${itemError.message}`);
      setFetching(false);
      return;
    }

    const itemRows = (itemData ?? []) as StockItem[];
    const itemIds = itemRows.map((item) => item.id);
    let movementRows: StockMovement[] = [];

    if (itemIds.length > 0) {
      const { data: movementData, error: movementError } = await supabase
        .from('stock_movements')
        .select('id, stock_item_id, movement_date, movement_type, quantity, notes')
        .in('stock_item_id', itemIds)
        .lte('movement_date', selectedDate)
        .order('movement_date', { ascending: false });

      if (movementError) {
        setError(`Unable to load stock movements: ${movementError.message}`);
        setFetching(false);
        return;
      }

      movementRows = (movementData ?? []) as StockMovement[];
    }

    const balances = itemRows.map((item) => {
      const itemMovements = movementRows.filter(
        (movement) => movement.stock_item_id === item.id
      );

      const currentQuantity = itemMovements.reduce((balance, movement) => {
        const amount = Number(movement.quantity);

        if (movement.movement_type === 'received' ||
            movement.movement_type === 'adjustment_in') {
          return balance + amount;
        }

        return balance - amount;
      }, Number(item.opening_quantity));

      return { ...item, current_quantity: currentQuantity };
    });

    setItems(balances);
    setMovements(
      movementRows.filter((movement) => movement.movement_date === selectedDate)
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

    const opening = Number(openingQuantity);
    const minimum = Number(minimumQuantity);

    if (!itemName.trim()) {
      setError('Please enter an item name.');
      return;
    }

    if (!Number.isFinite(opening) || opening < 0 ||
        !Number.isFinite(minimum) || minimum < 0) {
      setError('Quantities must be zero or greater.');
      return;
    }

    setSaving(true);

    const { data, error: insertError } = await supabase
      .from('stock_items')
      .insert({
        item_name: itemName.trim(),
        category: category.trim() || null,
        unit: unit.trim() || 'piece',
        opening_quantity: opening,
        minimum_quantity: minimum,
      })
      .select('id')
      .single();

    if (insertError) {
      setError(`Unable to create stock item: ${insertError.message}`);
    } else {
      setSuccess('Stock item created successfully.');
      setItemName('');
      setCategory('');
      setUnit('piece');
      setOpeningQuantity('0');
      setMinimumQuantity('0');
      setSelectedItemId(data.id);
      await loadStock();
      setSelectedItemId(data.id);
    }

    setSaving(false);
  }

  async function handleAddMovement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');

    const amount = Number(movementQuantity);

    if (!selectedItemId) {
      setError('Please create or select a stock item first.');
      return;
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Movement quantity must be greater than zero.');
      return;
    }

    const selectedItem = items.find((item) => item.id === selectedItemId);

    if (
      selectedItem &&
      (movementType === 'sold' || movementType === 'adjustment_out') &&
      amount > selectedItem.current_quantity
    ) {
      setError('This quantity is greater than the available stock.');
      return;
    }

    setSaving(true);

    const { error: insertError } = await supabase
      .from('stock_movements')
      .insert({
        stock_item_id: selectedItemId,
        movement_date: selectedDate,
        movement_type: movementType,
        quantity: amount,
        notes: notes.trim() || null,
      });

    if (insertError) {
      setError(`Unable to record stock movement: ${insertError.message}`);
    } else {
      const label = movementTypes.find(
        (type) => type.value === movementType
      )?.label;

      setSuccess(`${label} recorded successfully.`);
      setMovementQuantity('');
      setNotes('');
      await loadStock();
    }

    setSaving(false);
  }

  const totalItems = items.length;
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
            <h3>Add Stock Item</h3>
            <p>Set the starting quantity and minimum stock level.</p>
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
              <label>Opening Quantity *</label>
              <input
                type="number"
                min="0"
                step="0.001"
                value={openingQuantity}
                onChange={(event) => setOpeningQuantity(event.target.value)}
                required
              />
            </div>
            <div className="stock-field">
              <label>Minimum Quantity *</label>
              <input
                type="number"
                min="0"
                step="0.001"
                value={minimumQuantity}
                onChange={(event) => setMinimumQuantity(event.target.value)}
                required
              />
            </div>
          </div>
          <button className="stock-save-button" type="submit" disabled={saving}>
            {saving ? 'Saving...' : 'Add Stock Item'}
          </button>
        </form>
      </div>

      <div className="stock-card">
        <div className="stock-card-heading">
          <div>
            <h3>Record Stock Movement</h3>
            <p>Record received, sold or adjusted quantities for {selectedDate}.</p>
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
                  min="0.001"
                  step="0.001"
                  value={movementQuantity}
                  onChange={(event) => setMovementQuantity(event.target.value)}
                  placeholder="Enter quantity"
                  required
                />
              </div>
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
                  <th>Minimum</th>
                  <th>Status</th>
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
                        {quantity(Number(item.minimum_quantity))} {item.unit}
                      </td>
                      <td>
                        <span className={`stock-status ${isLow ? 'low' : 'normal'}`}>
                          {isLow ? 'Low Stock' : 'In Stock'}
                        </span>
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
          Product sales are not automatically deducted from stock.
        </p>
      </div>
    </div>
  );
}
