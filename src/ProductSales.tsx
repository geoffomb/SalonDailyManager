
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ShoppingBag,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { supabase } from './lib/supabase';
import './ProductSales.css';

type ProductSale = {
  id: string;
  transaction_date: string;
  item_name: string;
  quantity: number;
  unit_price: number;
  total_amount: number;
  payment_method: string;
  notes: string | null;
  reversed_sale_id: string | null;
  reversal_reason: string | null;
};

type BankAccount = {
  id: string;
  account_name: string;
  bank_name: string | null;
};

type StockOption = {
  id: string;
  item_name: string;
  unit: string;
  buying_price: number | string | null;
};

type Props = {
  selectedDate: string;
};

export default function ProductSales({ selectedDate }: Props) {
  const [sales, setSales] = useState<ProductSale[]>([]);
  const [itemName, setItemName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [bankAccountId, setBankAccountId] = useState('');
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [stockItems, setStockItems] = useState<StockOption[]>([]);
  const [selectedStockItemId, setSelectedStockItemId] = useState('');

  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const pendingSaleKey = useRef<string | null>(null);
  const pendingReversalKeys = useRef<
    Record<string, { reason: string; key: string }>
  >({});

  const total =
    Number(quantity || 0) * Number(unitPrice || 0);

  const money = (amount: number) =>
    `KES ${Number(amount).toLocaleString('en-KE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  const loadSales = useCallback(async () => {
    setFetching(true);
    setError('');

    const { data, error } = await supabase
      .from('sales')
      .select(
        'id, transaction_date, item_name, quantity, unit_price, total_amount, payment_method, notes, reversed_sale_id, reversal_reason'
      )
      .eq('transaction_date', selectedDate)
      .eq('sale_type', 'product')
      .order('created_at', { ascending: false });

    if (error) {
      setError(error.message);
    } else {
      setSales((data || []) as ProductSale[]);
    }

    setFetching(false);
  }, [selectedDate]);

  useEffect(() => {
    loadSales();
  }, [loadSales]);

  useEffect(() => {
    async function loadStockItems() {
      const { data, error } = await supabase
        .from('stock_items')
        .select('id, item_name, unit, buying_price')
        .eq('is_active', true)
        .order('item_name');

      if (error) {
        setError(`Unable to load stock items: ${error.message}`);
        return;
      }

      setStockItems((data || []) as StockOption[]);
    }

    loadStockItems();
  }, []);

  useEffect(() => {
    async function loadBankAccounts() {
      const { data, error } = await supabase
        .from('bank_accounts')
        .select('id, account_name, bank_name')
        .eq('is_active', true)
        .lte('opening_date', selectedDate)
        .order('account_name');

      if (error) {
        setError(`Unable to load bank accounts: ${error.message}`);
        return;
      }

      setBankAccounts(
        ((data || []) as BankAccount[]).filter(
          (account) =>
            !['cash', 'mpesa', 'm-pesa'].includes(
              account.account_name.trim().toLowerCase()
            )
        )
      );
    }

    loadBankAccounts();
  }, [selectedDate]);

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();
    setError('');
    setSuccess('');

    if (!itemName.trim() || !selectedStockItemId) {
      setError('Please select a stock item before recording a sale.');
      return;
    }

    if (
      !Number.isFinite(Number(quantity)) ||
      Number(quantity) <= 0 ||
      !Number.isFinite(Number(unitPrice)) ||
      Number(unitPrice) <= 0
    ) {
      setError('Quantity and unit price must be greater than zero.');
      return;
    }

    if (paymentMethod === 'bank' && !bankAccountId) {
      setError('Please select the bank account receiving this payment.');
      return;
    }

    setLoading(true);

    try {
      const idempotencyKey =
        pendingSaleKey.current || crypto.randomUUID();

      pendingSaleKey.current = idempotencyKey;

      const { data: saleId, error: saleError } = await supabase.rpc(
        'record_product_sale',
        {
          p_stock_item_id: selectedStockItemId,
          p_quantity: Number(quantity),
          p_unit_price: Number(unitPrice),
          p_payment_method: paymentMethod,
          p_idempotency_key: idempotencyKey,
          p_transaction_date: selectedDate,
          p_notes: notes.trim() || null,
          p_banking_sync_enabled: true,
          p_bank_account_id:
            paymentMethod === 'bank' ? bankAccountId : null,
        }
      );

      if (saleError || !saleId) {
        setError(
          saleError?.message ||
          'Unable to confirm the product sale. Retry using the same details.'
        );
        return;
      }

      pendingSaleKey.current = null;

      setSuccess(
        'Product sale, stock deduction and cost snapshot recorded successfully.'
      );

      setItemName('');
      setSelectedStockItemId('');
      setQuantity('1');
      setUnitPrice('');
      setPaymentMethod('cash');
      setBankAccountId('');
      setNotes('');

      await loadSales();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'An unexpected error occurred while saving the sale. Retry using the same details.'
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleReverse(id: string) {
    const originalSale = sales.find((sale) => sale.id === id);

    if (!originalSale) {
      setError('The original sale could not be found.');
      return;
    }

    const reason = window.prompt(
      'Enter the reason for reversing this sale:'
    );

    if (reason === null) return;

    const trimmedReason = reason.trim();

    if (!trimmedReason) {
      setError('A reason is required for a reversal.');
      return;
    }

    const confirmed = window.confirm(
      'Reverse this sale? Stock will be restored and any linked bank transaction will be reversed. The original sale will remain in the audit history.'
    );

    if (!confirmed) return;

    setError('');
    setSuccess('');
    setLoading(true);

    try {
      let pending = pendingReversalKeys.current[id];

      if (!pending || pending.reason !== trimmedReason) {
        pending = {
          reason: trimmedReason,
          key: crypto.randomUUID(),
        };
        pendingReversalKeys.current[id] = pending;
      }

      const { data: reversalId, error: reversalError } =
        await supabase.rpc('reverse_product_sale', {
          p_original_sale_id: id,
          p_reason: trimmedReason,
          p_idempotency_key: pending.key,
        });

      if (reversalError || !reversalId) {
        setError(
          reversalError?.message ||
          'Unable to confirm the reversal. Retry with the same reason.'
        );
        return;
      }

      delete pendingReversalKeys.current[id];

      setSuccess(
        'Sale reversed successfully. Original sale retained in the audit history.'
      );

      await loadSales();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'An unexpected error occurred during reversal. Retry with the same reason.'
      );
    } finally {
      setLoading(false);
    }
  }

  const dailyTotal = sales.reduce(
    (sum, sale) => sum + Number(sale.total_amount),
    0
  );

  return (
    <div className="product-sales-page">

      <div className="product-sales-heading">
        <div>
          <span className="eyebrow">DAILY RECORDS</span>
          <h2>Product & Material Sales</h2>
          <p>Record products and materials sold by your salon.</p>
        </div>

        <div className="product-sales-icon">
          <ShoppingBag size={23} />
        </div>
      </div>

      <div className="product-sales-total">
        <div>
          <span>TOTAL SALES FOR SELECTED DATE</span>
          <h2>{money(dailyTotal)}</h2>
          <p>{sales.length} recorded transactions</p>
        </div>
        <ShoppingBag size={27} />
      </div>

      <div className="product-sales-card">

        <div className="product-sales-card-heading">
          <div>
            <h3>Record a Sale</h3>
            <p>Enter the details of each product sale.</p>
          </div>
          <Plus size={21} />
        </div>

        <form onSubmit={handleSubmit}>

          <div className="product-form-grid">

            <div className="product-field full-width">
              <label>Link to Stock Item *</label>
              <select
                value={selectedStockItemId}
                onChange={(e) => {
                  const stockId = e.target.value;
                  setSelectedStockItemId(stockId);
                  const selectedItem = stockItems.find(
                    (item) => item.id === stockId
                  );
                  if (selectedItem) {
                    setItemName(selectedItem.item_name);
                  }
                }}
              >
                <option value="">Select stock item</option>
                {stockItems.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.item_name} ({item.unit})
                  </option>
                ))}
              </select>
              <small>
                Select a stock item to record its buying cost and profit.
                Stock quantities will not be changed.
              </small>
            </div>

            <div className="product-field full-width">
              <label>Product or Material Name *</label>
              <input
                type="text"
                placeholder="e.g. Shampoo, Braids, Hair Oil"
                value={itemName}
                readOnly
                required
              />
            </div>

            <div className="product-field">
              <label>Quantity *</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                required
              />
            </div>

            <div className="product-field">
              <label>Selling Price Per Unit (KES) *</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                placeholder="0.00"
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                required
              />
            </div>

            <div className="product-field">
              <label>Payment Method *</label>
              <select
                value={paymentMethod}
                onChange={(e) => {
                  setPaymentMethod(e.target.value);
                  setBankAccountId('');
                }}
              >
                <option value="cash">Cash</option>
                <option value="mpesa">M-Pesa</option>
                <option value="bank">Bank</option>
                <option value="other">Other</option>
              </select>
            </div>

            {paymentMethod === 'bank' && (
              <div className="product-field">
                <label>Bank Account *</label>
                <select
                  value={bankAccountId}
                  onChange={(e) => setBankAccountId(e.target.value)}
                  required
                >
                  <option value="">Select bank account</option>
                  {bankAccounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.account_name}
                      {account.bank_name ? ` — ${account.bank_name}` : ''}
                    </option>
                  ))}
                </select>
                {bankAccounts.length === 0 && (
                  <small>No active bank accounts are available for this date.</small>
                )}
              </div>
            )}

            <div className="product-field">
              <label>Sale Date</label>
              <input
                type="date"
                value={selectedDate}
                disabled
              />
            </div>

            <div className="product-field full-width">
              <label>Notes (Optional)</label>
              <textarea
                rows={3}
                placeholder="Additional information..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

          </div>

          <div className="product-calculation">
            <span>Calculated Sale Total</span>
            <strong>{money(total)}</strong>
          </div>

          {error && (
            <div className="product-message error-message">
              {error}
            </div>
          )}

          {success && (
            <div className="product-message success-message">
              {success}
            </div>
          )}

          <button
            type="submit"
            className="product-save-button"
            disabled={loading}
          >
            {loading ? 'Saving Sale...' : 'Save Product Sale'}
          </button>

        </form>
      </div>

      <div className="product-sales-card history-card">

        <div className="product-sales-card-heading">
          <div>
            <h3>Sales History</h3>
            <p>Transactions recorded for {selectedDate}.</p>
          </div>

          <button
            type="button"
            className="refresh-sales"
            onClick={loadSales}
            disabled={fetching}
            aria-label="Refresh sales"
          >
            <RefreshCw size={18} />
          </button>
        </div>

        {fetching ? (
          <div className="sales-empty">Loading sales...</div>
        ) : sales.length === 0 ? (
          <div className="sales-empty">
            <ShoppingBag size={28} />
            <h4>No product sales recorded</h4>
            <p>Saved transactions will appear here.</p>
          </div>
        ) : (
          <div className="sales-table-wrapper">
            <table className="sales-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Quantity</th>
                  <th>Unit Price</th>
                  <th>Total</th>
                  <th>Payment</th>
                  <th>Action</th>
                </tr>
              </thead>

              <tbody>
                {sales.map((sale) => (
                  <tr key={sale.id}>
                    <td>
                      <strong>{sale.item_name}</strong>
                      {sale.notes && (
                        <small>{sale.notes}</small>
                      )}
                      {sale.reversal_reason && (
                        <small>Reversal reason: {sale.reversal_reason}</small>
                      )}
                    </td>
                    <td>{sale.quantity}</td>
                    <td>{money(sale.unit_price)}</td>
                    <td>
                      <strong>{money(sale.total_amount)}</strong>
                    </td>
                    <td>
                      {sale.payment_method.toUpperCase()}
                    </td>
                    <td>
                      {sale.reversed_sale_id ? (
                        <span>Reversal recorded</span>
                      ) : sales.some(
                        (candidate) => candidate.reversed_sale_id === sale.id
                      ) ? (
                        <span>Reversed</span>
                      ) : (
                        <button
                          type="button"
                          className="delete-sale"
                          onClick={() => handleReverse(sale.id)}
                          disabled={loading}
                          aria-label="Reverse sale"
                        >
                          Reverse
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

      </div>

    </div>
  );
}
