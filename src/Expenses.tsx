
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Receipt, Plus, RefreshCw } from 'lucide-react';
import { supabase } from './lib/supabase';
import './Expenses.css';

type Expense = {
  id: string;
  transaction_date: string;
  description: string;
  category: string | null;
  amount: number | string;
  payment_method: string;
  notes: string | null;
};

type Props = {
  selectedDate: string;
};

const categories = [
  'Rent',
  'Salaries',
  'Electricity',
  'Water',
  'Supplies',
  'Transport',
  'Maintenance',
  'Internet',
  'Other',
];

export default function Expenses({ selectedDate }: Props) {
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [amount, setAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const money = (value: number) =>
    `KES ${Number(value).toLocaleString('en-KE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  const loadExpenses = useCallback(async () => {
    setFetching(true);
    setError('');

    const { data, error } = await supabase
      .from('expenses')
      .select(
        'id, transaction_date, description, category, amount, payment_method, notes'
      )
      .eq('transaction_date', selectedDate)
      .order('created_at', { ascending: false });

    if (error) {
      setError(error.message);
    } else {
      setExpenses((data || []) as Expense[]);
    }

    setFetching(false);
  }, [selectedDate]);

  useEffect(() => {
    loadExpenses();
  }, [loadExpenses]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');

    const expenseAmount = Number(amount);

    if (!description.trim()) {
      setError('Please enter an expense description.');
      return;
    }

    if (!category) {
      setError('Please select an expense category.');
      return;
    }

    if (!Number.isFinite(expenseAmount) || expenseAmount <= 0) {
      setError('Expense amount must be greater than zero.');
      return;
    }

    setLoading(true);

    try {
      const { error } = await supabase.from('expenses').insert({
        transaction_date: selectedDate,
        description: description.trim(),
        category,
        amount: Number(expenseAmount.toFixed(2)),
        payment_method: paymentMethod,
        notes: notes.trim() || null,
      });

      if (error) {
        setError(error.message);
      } else {
        setSuccess('Expense saved successfully.');
        setDescription('');
        setCategory('');
        setAmount('');
        setPaymentMethod('cash');
        setNotes('');
        await loadExpenses();
      }
    } catch {
      setError('Unable to save the expense. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  const dailyTotal = expenses.reduce(
    (sum, expense) => sum + Number(expense.amount),
    0
  );

  return (
    <div className="expenses-page">

      <div className="expenses-heading">
        <div>
          <span className="eyebrow">DAILY RECORDS</span>
          <h2>Expenses</h2>
          <p>Record and manage your salon business expenses.</p>
        </div>

        <div className="expenses-icon">
          <Receipt size={23} />
        </div>
      </div>

      <div className="expenses-total">
        <div>
          <span>TOTAL EXPENSES FOR SELECTED DATE</span>
          <h2>{money(dailyTotal)}</h2>
          <p>{expenses.length} recorded transactions</p>
        </div>
        <Receipt size={27} />
      </div>

      <div className="expenses-card">

        <div className="expenses-card-heading">
          <div>
            <h3>Record an Expense</h3>
            <p>Enter the details of a genuine business expense.</p>
          </div>
          <Plus size={21} />
        </div>

        <form onSubmit={handleSubmit}>
          <div className="expenses-form-grid">

            <div className="expenses-field full-width">
              <label>Expense Description *</label>
              <input
                type="text"
                placeholder="e.g. Monthly salon rent"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                required
              />
            </div>

            <div className="expenses-field">
              <label>Expense Category *</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                required
              >
                <option value="">Select category</option>
                {categories.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>

            <div className="expenses-field">
              <label>Amount (KES) *</label>
              <input
                type="number"
                min="0.01"
                step="0.01"
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
            </div>

            <div className="expenses-field">
              <label>Payment Method *</label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
              >
                <option value="cash">Cash</option>
                <option value="mpesa">M-Pesa</option>
                <option value="bank">Bank</option>
                <option value="card">Card</option>
                <option value="other">Other</option>
              </select>
            </div>

            <div className="expenses-field">
              <label>Expense Date</label>
              <input type="date" value={selectedDate} disabled />
            </div>

            <div className="expenses-field full-width">
              <label>Notes (Optional)</label>
              <textarea
                rows={3}
                placeholder="Additional information..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>

          </div>

          {error && (
            <div className="expenses-message expenses-error">
              {error}
            </div>
          )}

          {success && (
            <div className="expenses-message expenses-success">
              {success}
            </div>
          )}

          <button
            type="submit"
            className="expenses-save-button"
            disabled={loading}
          >
            {loading ? 'Saving Expense...' : 'Save Expense'}
          </button>
        </form>
      </div>

      <div className="expenses-card">

        <div className="expenses-card-heading">
          <div>
            <h3>Expense History</h3>
            <p>Transactions for {selectedDate}.</p>
          </div>

          <button
            type="button"
            className="expenses-refresh"
            onClick={loadExpenses}
            disabled={fetching}
            aria-label="Refresh expenses"
          >
            <RefreshCw size={18} />
          </button>
        </div>

        {fetching ? (
          <div className="expenses-empty">Loading records...</div>
        ) : expenses.length === 0 ? (
          <div className="expenses-empty">
            <Receipt size={28} />
            <h4>No expenses recorded</h4>
            <p>Genuine business expenses will appear here.</p>
          </div>
        ) : (
          <div className="expenses-table-wrapper">
            <table className="expenses-table">
              <thead>
                <tr>
                  <th>Description</th>
                  <th>Category</th>
                  <th>Amount</th>
                  <th>Payment</th>
                </tr>
              </thead>

              <tbody>
                {expenses.map((expense) => (
                  <tr key={expense.id}>
                    <td>
                      <strong>{expense.description}</strong>
                      {expense.notes && <small>{expense.notes}</small>}
                    </td>
                    <td>{expense.category || 'Uncategorised'}</td>
                    <td>
                      <strong>{money(Number(expense.amount))}</strong>
                    </td>
                    <td>{expense.payment_method.toUpperCase()}</td>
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
