import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, BookOpen, ShoppingBag, Scissors, Receipt, Landmark } from 'lucide-react';
import { supabase } from './lib/supabase';
import './DailyRecords.css';

type Sale = {
  id: string;
  transaction_date: string;
  sale_type: string;
  item_name: string;
  quantity: number;
  unit_price: number;
  total_amount: number;
  payment_method: string;
  notes: string | null;
};

type Expense = {
  id: string;
  transaction_date: string;
  description: string;
  category: string | null;
  amount: number | string;
  payment_method: string;
  notes: string | null;
};

type Account = {
  id: string;
  account_name: string;
  bank_name: string | null;
};

type BankTransaction = {
  id: string;
  bank_account_id: string;
  transaction_date: string;
  transaction_type: 'deposit' | 'withdrawal';
  amount: number | string;
  reference: string | null;
  description: string | null;
};

type Props = {
  selectedDate: string;
};

const money = (value: number) =>
  `KES ${Number(value).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export default function DailyRecords({ selectedDate }: Props) {
  const [sales, setSales] = useState<Sale[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [transactions, setTransactions] = useState<BankTransaction[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadRecords = useCallback(async () => {
    setLoading(true);
    setError('');

    const [salesResult, expensesResult, accountsResult] = await Promise.all([
      supabase
        .from('sales')
        .select('id, transaction_date, sale_type, item_name, quantity, unit_price, total_amount, payment_method, notes')
        .eq('transaction_date', selectedDate)
        .order('created_at', { ascending: false }),
      supabase
        .from('expenses')
        .select('id, transaction_date, description, category, amount, payment_method, notes')
        .eq('transaction_date', selectedDate)
        .order('created_at', { ascending: false }),
      supabase
        .from('bank_accounts')
        .select('id, account_name, bank_name')
        .lte('opening_date', selectedDate),
    ]);

    if (salesResult.error || expensesResult.error || accountsResult.error) {
      setError(
        salesResult.error?.message ||
        expensesResult.error?.message ||
        accountsResult.error?.message ||
        'Unable to load daily records.'
      );
      setLoading(false);
      return;
    }

    const accountRows = (accountsResult.data || []) as Account[];
    setSales((salesResult.data || []) as Sale[]);
    setExpenses((expensesResult.data || []) as Expense[]);
    setAccounts(accountRows);

    let bankRows: BankTransaction[] = [];

    if (accountRows.length > 0) {
      const { data, error: bankError } = await supabase
        .from('bank_transactions')
        .select('id, bank_account_id, transaction_date, transaction_type, amount, reference, description')
        .in('bank_account_id', accountRows.map((account) => account.id))
        .eq('transaction_date', selectedDate)
        .order('transaction_date', { ascending: false });

      if (bankError) {
        setError(bankError.message);
        setLoading(false);
        return;
      }

      bankRows = (data || []) as BankTransaction[];
    }

    setTransactions(bankRows);
    setLoading(false);
  }, [selectedDate]);

  useEffect(() => {
    loadRecords();
  }, [loadRecords]);

  const productSales = sales.filter((sale) => sale.sale_type === 'product');
  const serviceSales = sales.filter((sale) => sale.sale_type === 'service');
  const totalProductSales = productSales.reduce((sum, sale) => sum + Number(sale.total_amount), 0);
  const totalServiceSales = serviceSales.reduce((sum, sale) => sum + Number(sale.total_amount), 0);
  const totalSales = totalProductSales + totalServiceSales;
  const totalExpenses = expenses.reduce((sum, expense) => sum + Number(expense.amount), 0);
  const deposits = transactions
    .filter((item) => item.transaction_type === 'deposit')
    .reduce((sum, item) => sum + Number(item.amount), 0);
  const withdrawals = transactions
    .filter((item) => item.transaction_type === 'withdrawal')
    .reduce((sum, item) => sum + Number(item.amount), 0);

  const accountName = (id: string) =>
    accounts.find((account) => account.id === id)?.account_name || 'Account';

  function paymentLabel(value: string) {
    if (value === 'mpesa') return 'M-Pesa';
    if (value === 'bank') return 'Bank';
    if (value === 'cash') return 'Cash';
    return value;
  }

  return (
    <div className="daily-records-page">
      <div className="daily-records-heading">
        <div>
          <span className="eyebrow">RECORD KEEPING</span>
          <h2>Daily Records</h2>
          <p>All recorded business activity for {selectedDate}.</p>
        </div>
        <button className="daily-refresh" onClick={loadRecords} disabled={loading}>
          <RefreshCw size={16} />
          Refresh
        </button>
      </div>

      {error && <div className="daily-error">{error}</div>}

      <div className="daily-summary-grid">
        <div className="daily-summary-card">
          <ShoppingBag size={20} />
          <span>Product & Material Sales</span>
          <strong>{money(totalProductSales)}</strong>
          <small>{productSales.length} entries</small>
        </div>
        <div className="daily-summary-card">
          <Scissors size={20} />
          <span>Service Sales</span>
          <strong>{money(totalServiceSales)}</strong>
          <small>{serviceSales.length} entries</small>
        </div>
        <div className="daily-summary-card">
          <Receipt size={20} />
          <span>Total Expenses</span>
          <strong>{money(totalExpenses)}</strong>
          <small>{expenses.length} entries</small>
        </div>
        <div className="daily-summary-card">
          <BookOpen size={20} />
          <span>Net After Expenses</span>
          <strong>{money(totalSales - totalExpenses)}</strong>
          <small>Sales less expenses</small>
        </div>
      </div>

      {loading ? (
        <div className="daily-empty">Loading daily records...</div>
      ) : (
        <>
          <section className="daily-record-card">
            <div className="daily-section-heading">
              <h3><ShoppingBag size={18} /> Product & Material Sales</h3>
              <strong>{money(totalProductSales)}</strong>
            </div>
            {productSales.length === 0 ? (
              <p className="daily-empty">No product sales recorded for this date.</p>
            ) : (
              <div className="daily-table-wrap">
                <table className="daily-table">
                  <thead><tr><th>Product</th><th>Qty</th><th>Unit Price</th><th>Payment</th><th>Total</th></tr></thead>
                  <tbody>
                    {productSales.map((sale) => (
                      <tr key={sale.id}>
                        <td>{sale.item_name}</td>
                        <td>{sale.quantity}</td>
                        <td>{money(Number(sale.unit_price))}</td>
                        <td>{paymentLabel(sale.payment_method)}</td>
                        <td>{money(Number(sale.total_amount))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="daily-record-card">
            <div className="daily-section-heading">
              <h3><Scissors size={18} /> Service Sales</h3>
              <strong>{money(totalServiceSales)}</strong>
            </div>
            {serviceSales.length === 0 ? (
              <p className="daily-empty">No service sales recorded for this date.</p>
            ) : (
              <div className="daily-table-wrap">
                <table className="daily-table">
                  <thead><tr><th>Service</th><th>Qty</th><th>Unit Price</th><th>Payment</th><th>Total</th></tr></thead>
                  <tbody>
                    {serviceSales.map((sale) => (
                      <tr key={sale.id}>
                        <td>{sale.item_name}</td>
                        <td>{sale.quantity}</td>
                        <td>{money(Number(sale.unit_price))}</td>
                        <td>{paymentLabel(sale.payment_method)}</td>
                        <td>{money(Number(sale.total_amount))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="daily-record-card">
            <div className="daily-section-heading">
              <h3><Receipt size={18} /> Expenses</h3>
              <strong>{money(totalExpenses)}</strong>
            </div>
            {expenses.length === 0 ? (
              <p className="daily-empty">No expenses recorded for this date.</p>
            ) : (
              <div className="daily-table-wrap">
                <table className="daily-table">
                  <thead><tr><th>Description</th><th>Category</th><th>Payment</th><th>Amount</th></tr></thead>
                  <tbody>
                    {expenses.map((expense) => (
                      <tr key={expense.id}>
                        <td>{expense.description}</td>
                        <td>{expense.category || '—'}</td>
                        <td>{paymentLabel(expense.payment_method)}</td>
                        <td>{money(Number(expense.amount))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="daily-record-card">
            <div className="daily-section-heading">
              <h3><Landmark size={18} /> Banking Activity</h3>
              <div className="daily-bank-totals">
                <span>Deposits: {money(deposits)}</span>
                <span>Withdrawals: {money(withdrawals)}</span>
              </div>
            </div>
            {transactions.length === 0 ? (
              <p className="daily-empty">No banking transactions recorded for this date.</p>
            ) : (
              <div className="daily-table-wrap">
                <table className="daily-table">
                  <thead><tr><th>Account</th><th>Type</th><th>Description</th><th>Reference</th><th>Amount</th></tr></thead>
                  <tbody>
                    {transactions.map((item) => (
                      <tr key={item.id}>
                        <td>{accountName(item.bank_account_id)}</td>
                        <td className={item.transaction_type === 'deposit' ? 'daily-positive' : 'daily-negative'}>
                          {item.transaction_type === 'deposit' ? 'Deposit' : 'Withdrawal'}
                        </td>
                        <td>{item.description || '—'}</td>
                        <td>{item.reference || '—'}</td>
                        <td>{money(Number(item.amount))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <p className="daily-records-note">
            Banking activity is displayed separately and is not added to sales totals.
          </p>
        </>
      )}
    </div>
  );
}
