
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Scissors, Plus, RefreshCw } from 'lucide-react';
import { supabase } from './lib/supabase';
import './ServiceSales.css';

type ServiceSale = {
  id: string;
  transaction_date: string;
  item_name: string;
  quantity: number;
  unit_price: number;
  total_amount: number;
  payment_method: string;
  notes: string | null;
};

type BankAccount = {
  id: string;
  account_name: string;
  bank_name: string | null;
};

type Props = {
  selectedDate: string;
};

export default function ServiceSales({ selectedDate }: Props) {
  const [sales, setSales] = useState<ServiceSale[]>([]);
  const [serviceName, setServiceName] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [bankAccountId, setBankAccountId] = useState('');
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const total = Number(quantity || 0) * Number(unitPrice || 0);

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
        'id, transaction_date, item_name, quantity, unit_price, total_amount, payment_method, notes'
      )
      .eq('transaction_date', selectedDate)
      .eq('sale_type', 'service')
      .order('created_at', { ascending: false });

    if (error) {
      setError(error.message);
    } else {
      setSales((data || []) as ServiceSale[]);
    }

    setFetching(false);
  }, [selectedDate]);

  useEffect(() => {
    loadSales();
  }, [loadSales]);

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

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');

    if (!serviceName.trim()) {
      setError('Please enter the service name.');
      return;
    }

    if (
      !Number.isFinite(Number(quantity)) ||
      Number(quantity) <= 0 ||
      !Number.isFinite(Number(unitPrice)) ||
      Number(unitPrice) <= 0
    ) {
      setError('Quantity and price must be greater than zero.');
      return;
    }

    if (paymentMethod === 'bank' && !bankAccountId) {
      setError('Please select the bank account receiving this payment.');
      return;
    }

    setLoading(true);

    const { error } = await supabase.from('sales').insert({
      transaction_date: selectedDate,
      sale_type: 'service',
      item_name: serviceName.trim(),
      quantity: Number(quantity),
      unit_price: Number(unitPrice),
      total_amount: Number(total.toFixed(2)),
      payment_method: paymentMethod,
      bank_account_id: paymentMethod === 'bank' ? bankAccountId : null,
      banking_sync_enabled: true,
      notes: notes.trim() || null,
    });

    if (error) {
      setError(error.message);
    } else {
      setSuccess('Service sale saved successfully.');
      setServiceName('');
      setQuantity('1');
      setUnitPrice('');
      setPaymentMethod('cash');
      setBankAccountId('');
      setNotes('');
      await loadSales();
    }

    setLoading(false);
  }

  const dailyTotal = sales.reduce(
    (sum, sale) => sum + Number(sale.total_amount),
    0
  );

  return (
    <div className="service-sales-page">

      <div className="service-sales-heading">
        <div>
          <span className="eyebrow">DAILY RECORDS</span>
          <h2>Service Sales</h2>
          <p>Record salon services performed and payments received.</p>
        </div>

        <div className="service-sales-icon">
          <Scissors size={23} />
        </div>
      </div>

      <div className="service-sales-total">
        <div>
          <span>TOTAL SERVICE SALES FOR SELECTED DATE</span>
          <h2>{money(dailyTotal)}</h2>
          <p>{sales.length} recorded transactions</p>
        </div>
        <Scissors size={27} />
      </div>

      <div className="service-sales-card">

        <div className="service-card-heading">
          <div>
            <h3>Record a Service</h3>
            <p>Enter the details of each completed service.</p>
          </div>
          <Plus size={21} />
        </div>

        <form onSubmit={handleSubmit}>
          <div className="service-form-grid">

            <div className="service-field full-width">
              <label>Service Name *</label>
              <input
                type="text"
                placeholder="e.g. Braiding, Hair Treatment, Wig Installation"
                value={serviceName}
                onChange={(e) => setServiceName(e.target.value)}
                required
              />
            </div>

            <div className="service-field">
              <label>Number of Services *</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                required
              />
            </div>

            <div className="service-field">
              <label>Price Per Service (KES) *</label>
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

            <div className="service-field">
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
              <div className="service-field">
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

            <div className="service-field">
              <label>Service Date</label>
              <input type="date" value={selectedDate} disabled />
            </div>

            <div className="service-field full-width">
              <label>Notes (Optional)</label>
              <textarea
                rows={3}
                placeholder="Additional information..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

          </div>

          <div className="service-calculation">
            <span>Calculated Service Total</span>
            <strong>{money(total)}</strong>
          </div>

          {error && (
            <div className="service-message service-error">
              {error}
            </div>
          )}

          {success && (
            <div className="service-message service-success">
              {success}
            </div>
          )}

          <button
            type="submit"
            className="service-save-button"
            disabled={loading}
          >
            {loading ? 'Saving Service...' : 'Save Service Sale'}
          </button>
        </form>
      </div>

      <div className="service-sales-card">

        <div className="service-card-heading">
          <div>
            <h3>Service Sales History</h3>
            <p>Transactions for {selectedDate}.</p>
          </div>

          <button
            type="button"
            className="service-refresh"
            onClick={loadSales}
            disabled={fetching}
            aria-label="Refresh service sales"
          >
            <RefreshCw size={18} />
          </button>
        </div>

        {fetching ? (
          <div className="service-empty">Loading records...</div>
        ) : sales.length === 0 ? (
          <div className="service-empty">
            <Scissors size={28} />
            <h4>No service sales recorded</h4>
            <p>Genuine service transactions will appear here.</p>
          </div>
        ) : (
          <div className="service-table-wrapper">
            <table className="service-table">
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Quantity</th>
                  <th>Price</th>
                  <th>Total</th>
                  <th>Payment</th>
                </tr>
              </thead>

              <tbody>
                {sales.map((sale) => (
                  <tr key={sale.id}>
                    <td>
                      <strong>{sale.item_name}</strong>
                      {sale.notes && <small>{sale.notes}</small>}
                    </td>
                    <td>{sale.quantity}</td>
                    <td>{money(sale.unit_price)}</td>
                    <td><strong>{money(sale.total_amount)}</strong></td>
                    <td>{sale.payment_method.toUpperCase()}</td>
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
