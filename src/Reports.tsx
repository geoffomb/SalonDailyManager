import { useEffect, useState } from 'react';
import {
  CalendarDays,
  RefreshCw,
  TrendingUp,
  ShoppingBag,
  Scissors,
  Receipt,
  Wallet,
  ArrowDownCircle,
  ArrowUpCircle,
} from 'lucide-react';
import { supabase } from './lib/supabase';
import './Reports.css';

type Props = {
  selectedDate: string;
};

type Preset = 'Today' | 'This Week' | 'This Month' | 'Custom Range';

type SalesRow = {
  transaction_date: string;
  total_amount: number | string;
};

type ExpenseRow = {
  transaction_date: string;
  amount: number | string;
};

type BankRow = {
  bank_account_id: string;
  transaction_date: string;
  transaction_type: 'deposit' | 'withdrawal';
  amount: number | string;
};

type BankAccountRow = {
  id: string;
  opening_balance: number | string;
  opening_date: string;
};

type ReportData = {
  openingBankBalance: number;
  closingBankBalance: number;
  productSales: number;
  serviceSales: number;
  expenses: number;
  deposits: number;
  withdrawals: number;
  productCount: number;
  serviceCount: number;
  expenseCount: number;
  depositCount: number;
  withdrawalCount: number;
};

type PageResult<T> = {
  data: T[] | null;
  error: { message: string } | null;
};

async function fetchAllPages<T>(
  fetchPage: (from: number, to: number) => Promise<PageResult<T>>
): Promise<T[]> {
  const allRows: T[] = [];
  const pageSize = 1000;

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await fetchPage(from, from + pageSize - 1);

    if (error) {
      throw new Error(error.message);
    }

    const rows = data || [];
    allRows.push(...rows);

    if (rows.length < pageSize) {
      break;
    }
  }

  return allRows;
}

function parseLocalDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function formatLocalDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getPresetRange(preset: Preset, anchor: string) {
  const date = parseLocalDate(anchor);
  const end = formatLocalDate(date);

  if (preset === 'Today') {
    return { start: end, end };
  }

  if (preset === 'This Week') {
    const day = date.getDay();
    const daysSinceMonday = (day + 6) % 7;
    const monday = new Date(date);
    monday.setDate(date.getDate() - daysSinceMonday);

    return { start: formatLocalDate(monday), end };
  }

  const firstOfMonth = new Date(date.getFullYear(), date.getMonth(), 1);

  return { start: formatLocalDate(firstOfMonth), end };
}

const emptyReport: ReportData = {
  openingBankBalance: 0,
  closingBankBalance: 0,
  productSales: 0,
  serviceSales: 0,
  expenses: 0,
  deposits: 0,
  withdrawals: 0,
  productCount: 0,
  serviceCount: 0,
  expenseCount: 0,
  depositCount: 0,
  withdrawalCount: 0,
};

export default function Reports({ selectedDate }: Props) {
  const [preset, setPreset] = useState<Preset>('Today');
  const [startDate, setStartDate] = useState(selectedDate);
  const [endDate, setEndDate] = useState(selectedDate);
  const [report, setReport] = useState<ReportData>(emptyReport);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState('');

  const money = (value: number) =>
    `KES ${value.toLocaleString('en-KE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  useEffect(() => {
    if (preset !== 'Custom Range') {
      const range = getPresetRange(preset, selectedDate);
      setStartDate(range.start);
      setEndDate(range.end);
    }
  }, [selectedDate, preset]);

  async function loadReport() {
    if (!startDate || !endDate || startDate > endDate) {
      setError('Please choose a valid date range. The end date must not be before the start date.');
      setFetching(false);
      return;
    }

    setFetching(true);
    setError('');

    try {
      const [products, services, expenses, bankAccounts, bankTransactions] = await Promise.all([
        fetchAllPages<SalesRow>(async (from, to) =>
          await supabase
            .from('sales')
            .select('transaction_date, total_amount')
            .eq('sale_type', 'product')
            .gte('transaction_date', startDate)
            .lte('transaction_date', endDate)
            .order('transaction_date', { ascending: true })
            .range(from, to)
        ),

        fetchAllPages<SalesRow>(async (from, to) =>
          await supabase
            .from('sales')
            .select('transaction_date, total_amount')
            .eq('sale_type', 'service')
            .gte('transaction_date', startDate)
            .lte('transaction_date', endDate)
            .order('transaction_date', { ascending: true })
            .range(from, to)
        ),

        fetchAllPages<ExpenseRow>(async (from, to) =>
          await supabase
            .from('expenses')
            .select('transaction_date, amount')
            .gte('transaction_date', startDate)
            .lte('transaction_date', endDate)
            .order('transaction_date', { ascending: true })
            .range(from, to)
        ),

        supabase
          .from('bank_accounts')
          .select('id, opening_balance, opening_date'),
        fetchAllPages<BankRow>(async (from, to) =>
          await supabase
            .from('bank_transactions')
            .select('bank_account_id, transaction_date, transaction_type, amount')
            .lte('transaction_date', endDate)
            .order('transaction_date', { ascending: true })
            .range(from, to)
        ),
      ]);

      if (bankAccounts.error) {
        throw new Error(bankAccounts.error.message);
      }

      const accounts = (bankAccounts.data || []) as BankAccountRow[];

      const openingBankBalance =
        accounts
          .filter((account) => account.opening_date <= startDate)
          .reduce(
            (total, account) => total + Number(account.opening_balance || 0),
            0
          ) +
        bankTransactions
          .filter((transaction) => transaction.transaction_date < startDate)
          .reduce(
            (total, transaction) =>
              total +
              (transaction.transaction_type === 'deposit'
                ? Number(transaction.amount || 0)
                : -Number(transaction.amount || 0)),
            0
          );

      const periodBankTransactions = bankTransactions.filter(
        (transaction) =>
          transaction.transaction_date >= startDate &&
          transaction.transaction_date <= endDate
      );

      const deposits = periodBankTransactions.filter(
        (transaction) => transaction.transaction_type === 'deposit'
      );
      const withdrawals = periodBankTransactions.filter(
        (transaction) => transaction.transaction_type === 'withdrawal'
      );

      const depositsTotal = deposits.reduce(
        (total, row) => total + Number(row.amount || 0),
        0
      );
      const withdrawalsTotal = withdrawals.reduce(
        (total, row) => total + Number(row.amount || 0),
        0
      );

      const openingBalancesAddedDuringPeriod = accounts
        .filter(
          (account) =>
            account.opening_date > startDate &&
            account.opening_date <= endDate
        )
        .reduce(
          (total, account) => total + Number(account.opening_balance || 0),
          0
        );

      setReport({
        openingBankBalance,
        closingBankBalance:
          openingBankBalance +
          openingBalancesAddedDuringPeriod +
          depositsTotal -
          withdrawalsTotal,
        productSales: products.reduce(
          (total, row) => total + Number(row.total_amount || 0),
          0
        ),
        serviceSales: services.reduce(
          (total, row) => total + Number(row.total_amount || 0),
          0
        ),
        expenses: expenses.reduce(
          (total, row) => total + Number(row.amount || 0),
          0
        ),
        deposits: deposits.reduce(
          (total, row) => total + Number(row.amount || 0),
          0
        ),
        withdrawals: withdrawals.reduce(
          (total, row) => total + Number(row.amount || 0),
          0
        ),
        productCount: products.length,
        serviceCount: services.length,
        expenseCount: expenses.length,
        depositCount: deposits.length,
        withdrawalCount: withdrawals.length,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load report data. Please try again.'
      );
      setReport(emptyReport);
    } finally {
      setFetching(false);
    }
  }

  useEffect(() => {
    void loadReport();
    // Reload when the selected report dates change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startDate, endDate]);

  const totalSales = report.productSales + report.serviceSales;
  const netAfterExpenses = totalSales - report.expenses;

  const cards = [
    {
      title: 'Product Sales',
      value: money(report.productSales),
      count: `${report.productCount} transactions`,
      icon: ShoppingBag,
      className: 'report-product',
    },
    {
      title: 'Service Sales',
      value: money(report.serviceSales),
      count: `${report.serviceCount} transactions`,
      icon: Scissors,
      className: 'report-service',
    },
    {
      title: 'Total Sales',
      value: money(totalSales),
      count: 'Products + services',
      icon: TrendingUp,
      className: 'report-total',
    },
    {
      title: 'Expenses',
      value: money(report.expenses),
      count: `${report.expenseCount} transactions`,
      icon: Receipt,
      className: 'report-expenses',
    },
  ];

  return (
    <div className="reports-page">
      <div className="reports-heading">
        <div>
          <span className="eyebrow">BUSINESS PERFORMANCE</span>
          <h2>Financial Reports</h2>
          <p>Review your sales, expenses and banking activity.</p>
        </div>

        <button
          type="button"
          className="reports-refresh"
          onClick={loadReport}
          disabled={fetching}
          aria-label="Refresh reports"
        >
          <RefreshCw size={18} className={fetching ? 'reports-spinning' : ''} />
          <span>Refresh</span>
        </button>
      </div>

      <section className="reports-filter-card">
        <div className="reports-filter-title">
          <CalendarDays size={19} />
          <h3>Report Period</h3>
        </div>

        <div className="reports-presets">
          {(['Today', 'This Week', 'This Month', 'Custom Range'] as Preset[]).map(
            (item) => (
              <button
                type="button"
                key={item}
                className={preset === item ? 'active' : ''}
                onClick={() => setPreset(item)}
              >
                {item}
              </button>
            )
          )}
        </div>

        <div className="reports-date-fields">
          <label>
            <span>Start date</span>
            <input
              type="date"
              value={startDate}
              max={endDate || undefined}
              onChange={(event) => {
                setPreset('Custom Range');
                setStartDate(event.target.value);
              }}
            />
          </label>

          <label>
            <span>End date</span>
            <input
              type="date"
              value={endDate}
              min={startDate || undefined}
              onChange={(event) => {
                setPreset('Custom Range');
                setEndDate(event.target.value);
              }}
            />
          </label>
        </div>

        <p className="reports-period-caption">
          Showing records from {startDate || '—'} to {endDate || '—'}
        </p>
      </section>

      {error && (
        <div className="reports-error" role="alert">
          {error}
        </div>
      )}

      {fetching ? (
        <div className="reports-loading">Loading report data...</div>
      ) : (
        <>
          <section className="reports-metrics">
            {cards.map((card) => {
              const Icon = card.icon;

              return (
                <article className="reports-metric-card" key={card.title}>
                  <div className={`reports-metric-icon ${card.className}`}>
                    <Icon size={20} />
                  </div>
                  <span className="reports-metric-title">{card.title}</span>
                  <strong>{card.value}</strong>
                  <small>{card.count}</small>
                </article>
              );
            })}
          </section>

          <section className="reports-metrics reports-bank-metrics">
            {[
              {
                title: 'Opening Bank Balance',
                value: money(report.openingBankBalance),
                count: 'At start of report period',
                icon: Wallet,
                className: 'report-service',
              },
              {
                title: 'Banking Deposits',
                value: money(report.deposits),
                count: `${report.depositCount} transactions`,
                icon: ArrowDownCircle,
                className: 'report-total',
              },
              {
                title: 'Banking Withdrawals',
                value: money(report.withdrawals),
                count: `${report.withdrawalCount} transactions`,
                icon: ArrowUpCircle,
                className: 'report-expenses',
              },
              {
                title: 'Closing Bank Balance',
                value: money(report.closingBankBalance),
                count: 'At end of report period',
                icon: TrendingUp,
                className: 'report-product',
              },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <article className="reports-metric-card" key={card.title}>
                  <div className={`reports-metric-icon ${card.className}`}>
                    <Icon size={20} />
                  </div>
                  <span className="reports-metric-title">{card.title}</span>
                  <strong>{card.value}</strong>
                  <small>{card.count}</small>
                </article>
              );
            })}
          </section>
          <section className="reports-net-card">
            <div>
              <span className="eyebrow">BOTTOM LINE</span>
              <h3>Net After Expenses</h3>
              <p>Total product and service sales minus expenses.</p>
            </div>
            <strong className={netAfterExpenses < 0 ? 'negative' : ''}>
              {money(netAfterExpenses)}
            </strong>
          </section>

          <section className="reports-banking-card">
            <div className="reports-section-heading">
              <div className="reports-banking-icon">
                <Wallet size={20} />
              </div>
              <div>
                <h3>Banking Activity</h3>
                <p>Deposits and withdrawals during this report period.</p>
              </div>
            </div>

            <div className="reports-banking-grid">
              <div className="reports-bank-item">
                <div className="reports-bank-label">
                  <ArrowDownCircle size={18} />
                  <span>Deposits</span>
                </div>
                <strong>{money(report.deposits)}</strong>
                <small>{report.depositCount} transactions</small>
              </div>

              <div className="reports-bank-item">
                <div className="reports-bank-label">
                  <ArrowUpCircle size={18} />
                  <span>Withdrawals</span>
                </div>
                <strong>{money(report.withdrawals)}</strong>
                <small>{report.withdrawalCount} transactions</small>
              </div>
            </div>

            <p className="reports-bank-note">
              Banking activity is shown separately and is not included in sales
              or net after expenses.
            </p>
          </section>
        </>
      )}
    </div>
  );
}
