
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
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
  onSubmittingChange: (submitting: boolean) => void;
};

export default function ServiceSales({ selectedDate, onSubmittingChange }: Props) {
  const [sales, setSales] = useState<ServiceSale[]>([]);
  const [salesDate, setSalesDate] = useState(selectedDate);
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
  const submissionInFlight = useRef(false);
  const salesLoadSequence = useRef(0);

  const total = Number(quantity || 0) * Number(unitPrice || 0);

  const money = (amount: number) =>
    `KES ${Number(amount).toLocaleString('en-KE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  const loadSales = useCallback(async () => {
    const requestSequence = ++salesLoadSequence.current;
    setFetching(true);
    setError('');

    try {
      const { data, error } = await supabase
        .from('sales')
        .select(
          'id, transaction_date, item_name, quantity, unit_price, total_amount, payment_method, notes'
        )
        .eq('transaction_date', selectedDate)
        .eq('sale_type', 'service')
        .order('created_at', { ascending: false });

      if (error) {
        if (requestSequence === salesLoadSequence.current) {
          setError(error.message);
        }
        return false;
      }

      if (requestSequence === salesLoadSequence.current) {
        setSales((data || []) as ServiceSale[]);
        setSalesDate(selectedDate);
      }
      return true;
    } catch (err) {
      if (requestSequence === salesLoadSequence.current) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load service sale history.'
        );
      }
      return false;
    } finally {
      if (requestSequence === salesLoadSequence.current) {
        setFetching(false);
      }
    }
  }, [selectedDate]);

  useEffect(() => {
    loadSales();
  }, [loadSales]);

  useEffect(() => {
    let isCurrent = true;

    async function loadBankAccounts() {
      try {
        const { data, error } = await supabase
          .from('bank_accounts')
          .select('id, account_name, bank_name')
          .eq('is_active', true)
          .lte('opening_date', selectedDate)
          .order('account_name');

        if (!isCurrent) return;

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
      } catch (err) {
        if (!isCurrent) return;
        setError(
          `Unable to load bank accounts: ${
            err instanceof Error ? err.message : 'An unexpected error occurred.'
          }`
        );
      }
    }

    void loadBankAccounts();

    return () => {
      isCurrent = false;
    };
  }, [selectedDate]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submissionInFlight.current) return;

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

    submissionInFlight.current = true;
    setLoading(true);
    onSubmittingChange(true);
    try {
      const itemName = serviceName.trim();
      const trimmedNotes = notes.trim() || null;
      const selectedBankAccount = paymentMethod === 'bank' ? bankAccountId : null;
      const { error: saleError } = await supabase.from('sales').insert({
        transaction_date: selectedDate,
        sale_type: 'service',
        item_name: itemName,
        quantity: Number(quantity),
        unit_price: Number(unitPrice),
        total_amount: Number(total.toFixed(2)),
        payment_method: paymentMethod,
        bank_account_id: selectedBankAccount,
        banking_sync_enabled: true,
        notes: trimmedNotes,
      });

      if (saleError) {
        setError(
          `Unable to confirm the service sale: ${saleError.message}`
        );
        return;
      }

      setSuccess('Service sale saved successfully.');
      setServiceName('');
      setQuantity('1');
      setUnitPrice('');
      setPaymentMethod('cash');
      setBankAccountId('');
      setNotes('');

      const historyRefreshed = await loadSales();
      if (!historyRefreshed) {
        setError(
          'The service sale was saved, but its history could not be refreshed. The form has been reset to prevent resubmitting the saved sale.'
        );
      }
    } catch (err) {
      setError(
        `The service sale may already have been saved, but confirmation was not received. Please refresh Service Sales history and check whether the sale exists before attempting another submission. ${
          err instanceof Error
            ? err.message
            : 'An unexpected error occurred.'
        }`
      );
    } finally {
      submissionInFlight.current = false;
      setLoading(false);
      onSubmittingChange(false);
    }
  }

  const displayedSales = salesDate === selectedDate ? sales : [];
  const dailyTotal = displayedSales.reduce(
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
          <p>{displayedSales.length} recorded transactions</p>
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
                disabled={loading}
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
                disabled={loading}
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
                disabled={loading}
                required
              />
            </div>

            <div className="service-field">
              <label>Payment Method *</label>
              <select
                value={paymentMethod}
                disabled={loading}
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
                  disabled={loading}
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
                disabled={loading}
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
            disabled={fetching || loading}
            aria-label="Refresh service sales"
          >
            <RefreshCw size={18} />
          </button>
        </div>

        {fetching ? (
          <div className="service-empty">Loading records...</div>
        ) : displayedSales.length === 0 ? (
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
                {displayedSales.map((sale) => (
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
