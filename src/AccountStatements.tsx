import { useEffect, useMemo, useState } from 'react';
import {
  RefreshCw,
  Printer,
  Wallet,
  Landmark,
  ArrowDownCircle,
  ArrowUpCircle,
  ArrowLeftRight,
} from 'lucide-react';
import { supabase } from './lib/supabase';
import './AccountStatements.css';

type BankAccount = {
  id: string;
  account_name: string;
  bank_name: string | null;
  opening_balance: number | string;
  opening_date: string;
  is_active: boolean;
};

type BankTransaction = {
  id: string;
  bank_account_id: string;
  transaction_date: string;
  transaction_type: 'deposit' | 'withdrawal';
  amount: number | string;
  reference: string | null;
  description: string | null;
  created_at: string;
  transfer_id: string | null;
  transfer_leg: string | null;
  expense_id: string | null;
};

type StatementRow = BankTransaction & {
  running_balance: number;
  excluded_from_restated_balance: boolean;
};

type AccountSummary = BankAccount & {
  current_balance: number;
};

function money(value: number) {
  return `KES ${value.toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function displayDate(value: string) {
  if (!value) return '—';
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('en-KE', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

async function fetchAllTransactions(accountIds: string[]) {
  const allRows: BankTransaction[] = [];
  const pageSize = 1000;

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('bank_transactions')
      .select(
        'id, bank_account_id, transaction_date, transaction_type, amount, reference, description, created_at, transfer_id, transfer_leg, expense_id'
      )
      .in('bank_account_id', accountIds)
      .order('transaction_date', { ascending: true })
      .order('created_at', { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) throw new Error(error.message);

    const rows = (data ?? []) as BankTransaction[];
    allRows.push(...rows);

    if (rows.length < pageSize) break;
  }

  return allRows;
}

export default function AccountStatements() {
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [transactions, setTransactions] = useState<StatementRow[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState('all');
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState('');

  async function loadStatements() {
    setFetching(true);
    setError('');

    try {
      const { data: accountData, error: accountError } = await supabase
        .from('bank_accounts')
        .select(
          'id, account_name, bank_name, opening_balance, opening_date, is_active'
        )
        .order('created_at', { ascending: true });

      if (accountError) throw new Error(accountError.message);

      const accountRows = (accountData ?? []) as BankAccount[];
      const accountIds = accountRows.map((account) => account.id);

      let transactionRows: BankTransaction[] = [];

      if (accountIds.length > 0) {
        transactionRows = await fetchAllTransactions(accountIds);
      }

      const runningBalances = new Map<string, number>();
      accountRows.forEach((account) => {
        runningBalances.set(account.id, Number(account.opening_balance) || 0);
      });

      // These four verified entries represent a transfer that did not occur.
      // Keep them visible, but exclude them from restated historical balances.
      const restatementExcludedIds = new Set([
        '6868305e-636b-43b6-8c80-31a357221acf',
        '1d85cea3-f9fe-4c56-a732-29e8f99c2062',
        '10fb427d-490c-4b46-b0ef-1ec0c5788774',
        '8e4a5ab0-60ea-4460-b0c8-7075b8dd84a8',
      ]);

      const statementRows: StatementRow[] = transactionRows.map(
        (transaction) => {
          const previous =
            runningBalances.get(transaction.bank_account_id) ?? 0;
          const amount = Number(transaction.amount) || 0;
          const excluded = restatementExcludedIds.has(transaction.id);
          const next = excluded
            ? previous
            : previous +
              (transaction.transaction_type === 'deposit' ? amount : -amount);

          runningBalances.set(transaction.bank_account_id, next);

          return {
            ...transaction,
            running_balance: next,
            excluded_from_restated_balance: excluded,
          };
        }
      );

      const summaries = accountRows.map((account) => ({
        ...account,
        current_balance:
          runningBalances.get(account.id) ?? Number(account.opening_balance),
      }));

      setAccounts(summaries);
      setTransactions(statementRows.reverse());
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : 'Unable to load account statements.'
      );
    } finally {
      setFetching(false);
    }
  }

  useEffect(() => {
    void loadStatements();
  }, []);

  const totalBalance = accounts.reduce(
    (total, account) => total + account.current_balance,
    0
  );

  const visibleTransactions = useMemo(
    () =>
      selectedAccountId === 'all'
        ? transactions
        : transactions.filter(
            (transaction) =>
              transaction.bank_account_id === selectedAccountId
          ),
    [transactions, selectedAccountId]
  );

  const accountNames = useMemo(
    () =>
      new Map(
        accounts.map((account) => [account.id, account.account_name])
      ),
    [accounts]
  );

  return (
    <div className="account-statements-page">
      <div className="account-statements-heading">
        <div>
          <span className="account-statements-eyebrow">
            EVA BEAUTY SALON
          </span>
          <h2>Account Statements</h2>
          <p>
            Complete cash and bank position, with the full recorded
            transaction history.
          </p>
        </div>

        <div className="account-statements-actions">
          <button
            className="account-statements-button"
            onClick={() => void loadStatements()}
            disabled={fetching}
            type="button"
          >
            <RefreshCw size={16} className={fetching ? 'statements-spinning' : ''} />
            Refresh
          </button>
          <button
            className="account-statements-button statements-print-button"
            onClick={() => window.print()}
            disabled={fetching || accounts.length === 0}
            type="button"
          >
            <Printer size={16} />
            Print / Save PDF
          </button>
        </div>
      </div>

      {error && <div className="statements-error">{error}</div>}

      {fetching ? (
        <div className="statements-message">Loading complete account history…</div>
      ) : (
        <>
          <section className="statements-summary-section">
            <div className="statements-total-card">
              <div className="statements-total-icon">
                <Wallet size={21} />
              </div>
              <div>
                <span>Combined cash and bank funds</span>
                <strong>{money(totalBalance)}</strong>
                <small>Sum of the balances of all listed accounts</small>
              </div>
            </div>

            <div className="statements-account-grid">
              {accounts.map((account) => (
                <div className="statements-account-card" key={account.id}>
                  <div className="statements-account-top">
                    {account.account_name.toLowerCase().includes('cash') ? (
                      <Wallet size={19} />
                    ) : (
                      <Landmark size={19} />
                    )}
                    <span>{account.is_active ? 'Active' : 'Inactive'}</span>
                  </div>
                  <h3>{account.account_name}</h3>
                  {account.bank_name && <p>{account.bank_name}</p>}
                  <strong>{money(account.current_balance)}</strong>
                  <small>
                    Opening balance {money(Number(account.opening_balance) || 0)}
                    {' · '}
                    from {displayDate(account.opening_date)}
                  </small>
                </div>
              ))}
            </div>
          </section>

          <section className="statements-history-section">
            <div className="statements-history-heading">
              <div>
                <h3>Complete transaction history</h3>
                <p>
                  All recorded transactions, newest first, with
                  running balances calculated separately for each account.
                </p>
              </div>

              <label className="statements-account-filter">
                Account
                <select
                  value={selectedAccountId}
                  onChange={(event) => setSelectedAccountId(event.target.value)}
                >
                  <option value="all">All accounts</option>
                  {accounts.map((account) => (
                    <option value={account.id} key={account.id}>
                      {account.account_name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {visibleTransactions.length === 0 ? (
              <div className="statements-message">
                No banking transactions have been recorded for this selection.
              </div>
            ) : (
              <div className="statements-table-wrap">
                <table className="statements-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Account</th>
                      <th>Transaction details</th>
                      <th>Reference</th>
                      <th className="statements-number">Money in</th>
                      <th className="statements-number">Money out</th>
                      <th className="statements-number">Running balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleTransactions.map((transaction) => {
                      const isDeposit =
                        transaction.transaction_type === 'deposit';
                      const amount = Number(transaction.amount) || 0;
                      const isTransfer = Boolean(transaction.transfer_id);
                      const isFee = transaction.transfer_leg === 'fee';

                      return (
                        <tr key={transaction.id}>
                          <td>{displayDate(transaction.transaction_date)}</td>
                          <td>
                            {accountNames.get(transaction.bank_account_id) ??
                              'Unknown account'}
                          </td>
                          <td>
                            <div className="statements-description">
                              {isTransfer ? (
                                <ArrowLeftRight size={15} />
                              ) : isDeposit ? (
                                <ArrowDownCircle size={15} />
                              ) : (
                                <ArrowUpCircle size={15} />
                              )}
                              <span>
                                {transaction.description ||
                                  (isDeposit ? 'Deposit' : 'Withdrawal')}
                                {isFee && (
                                  <small className="statements-fee-label">
                                    Transfer fee
                                  </small>
                                )}
                                {isTransfer && !isFee && (
                                  <small className="statements-transfer-label">
                                    Internal transfer
                                  </small>
                                )}
                                {transaction.excluded_from_restated_balance && (
                                  <small className="statements-restated-label">
                                    Excluded from restated balance
                                  </small>
                                )}
                              </span>
                            </div>
                          </td>
                          <td>{transaction.reference || '—'}</td>
                          <td className="statements-number statements-in">
                            {isDeposit ? money(amount) : '—'}
                          </td>
                          <td className="statements-number statements-out">
                            {!isDeposit ? money(amount) : '—'}
                          </td>
                          <td className="statements-number statements-running">
                            {money(transaction.running_balance)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <p className="statements-history-note">
              Historical running balances are restated to exclude the four
              entries for the transfer confirmed not to have occurred on
              16 December; all four entries remain visible above. Transfer
              sending and receiving entries are shown in their respective
              accounts. Transfer fees appear as actual withdrawals and are not
              added again from the expenses table.
            </p>
          </section>

          <div className="statements-print-footer">
            Eva Beauty Salon · Account statements · Amounts in Kenya Shillings (KES)
          </div>
        </>
      )}
    </div>
  );
}
