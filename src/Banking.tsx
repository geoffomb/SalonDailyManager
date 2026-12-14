import { useEffect, useState, type FormEvent } from 'react';
import {
  Landmark,
  Plus,
  RefreshCw,
  ArrowDownCircle,
  ArrowUpCircle,
  ArrowLeftRight,
} from 'lucide-react';
import { supabase } from './lib/supabase';
import './Banking.css';

type BankAccount = {
  id: string;
  account_name: string;
  bank_name: string | null;
  opening_balance: number;
  opening_date: string;
  is_active: boolean;
};

type BankTransaction = {
  id: string;
  bank_account_id: string;
  transaction_date: string;
  transaction_type: 'deposit' | 'withdrawal';
  amount: number;
  reference: string | null;
  description: string | null;
};

type AccountBalance = BankAccount & {
  closing_balance: number;
};

type Props = {
  selectedDate: string;
};

function money(amount: number) {
  return `KES ${Number(amount).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function Banking({ selectedDate }: Props) {
  const [accounts, setAccounts] = useState<AccountBalance[]>([]);
  const [transactions, setTransactions] = useState<BankTransaction[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [accountName, setAccountName] = useState('');
  const [bankName, setBankName] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [openingDate, setOpeningDate] = useState(selectedDate);
  const [transactionType, setTransactionType] =
    useState<'deposit' | 'withdrawal'>('deposit');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [description, setDescription] = useState('');
  const [transferFromAccountId, setTransferFromAccountId] = useState('');
  const [transferToAccountId, setTransferToAccountId] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferFee, setTransferFee] = useState('0');
  const [transferDescription, setTransferDescription] = useState('');
  const [transferReference, setTransferReference] = useState('');
  const [fetching, setFetching] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function loadBanking() {
    setFetching(true);
    setError('');

    const { data: accountData, error: accountError } = await supabase
      .from('bank_accounts')
      .select('id, account_name, bank_name, opening_balance, opening_date, is_active')
      .lte('opening_date', selectedDate)
      .order('created_at', { ascending: true });

    if (accountError) {
      setError(`Unable to load bank accounts: ${accountError.message}`);
      setFetching(false);
      return;
    }

    const accountRows = (accountData ?? []) as BankAccount[];
    const accountIds = accountRows.map((account) => account.id);

    let transactionRows: BankTransaction[] = [];

    if (accountIds.length > 0) {
      const { data: transactionData, error: transactionError } =
        await supabase
          .from('bank_transactions')
          .select('id, bank_account_id, transaction_date, transaction_type, amount, reference, description')
          .in('bank_account_id', accountIds)
          .lte('transaction_date', selectedDate)
          .order('transaction_date', { ascending: false });

      if (transactionError) {
        setError(`Unable to load bank transactions: ${transactionError.message}`);
        setFetching(false);
        return;
      }

      transactionRows = (transactionData ?? []) as BankTransaction[];
    }

    const balances = accountRows.map((account) => {
      const accountTransactions = transactionRows.filter(
        (transaction) => transaction.bank_account_id === account.id
      );

      const closingBalance = accountTransactions.reduce(
        (balance, transaction) => {
          const transactionAmount = Number(transaction.amount);

          return transaction.transaction_type === 'deposit'
            ? balance + transactionAmount
            : balance - transactionAmount;
        },
        Number(account.opening_balance)
      );

      return {
        ...account,
        closing_balance: closingBalance,
      };
    });

    setAccounts(balances);
    setTransactions(
      transactionRows.filter(
        (transaction) => transaction.transaction_date === selectedDate
      )
    );

    if (
      !selectedAccountId ||
      !accountIds.includes(selectedAccountId)
    ) {
      setSelectedAccountId(accountIds[0] ?? '');
    }

    setFetching(false);
  }

  useEffect(() => {
    loadBanking();
    // Reload when the selected reporting date changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate]);

  async function handleAddAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');

    const balance = Number(openingBalance);

    if (!accountName.trim()) {
      setError('Please enter an account name.');
      return;
    }

    if (!Number.isFinite(balance) || balance < 0) {
      setError('Opening balance must be zero or greater.');
      return;
    }

    if (!openingDate || openingDate > selectedDate) {
      setError('The opening date cannot be later than the selected date.');
      return;
    }

    setSaving(true);

    const { data, error: insertError } = await supabase
      .from('bank_accounts')
      .insert({
        account_name: accountName.trim(),
        bank_name: bankName.trim() || null,
        opening_balance: balance,
        opening_date: openingDate,
      })
      .select('id')
      .single();

    if (insertError) {
      setError(`Unable to save account: ${insertError.message}`);
    } else {
      setSuccess('Bank account created successfully.');
      setAccountName('');
      setBankName('');
      setOpeningBalance('0');
      setOpeningDate(selectedDate);
      setSelectedAccountId(data.id);
      await loadBanking();
    }

    setSaving(false);
  }

  async function handleAddTransaction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');

    const transactionAmount = Number(amount);

    if (!selectedAccountId) {
      setError('Please create or select a bank account first.');
      return;
    }

    if (!Number.isFinite(transactionAmount) || transactionAmount <= 0) {
      setError('Transaction amount must be greater than zero.');
      return;
    }

    setSaving(true);

    const { error: insertError } = await supabase
      .from('bank_transactions')
      .insert({
        bank_account_id: selectedAccountId,
        transaction_date: selectedDate,
        transaction_type: transactionType,
        amount: transactionAmount,
        reference: reference.trim() || null,
        description: description.trim() || null,
      });

    if (insertError) {
      setError(`Unable to save transaction: ${insertError.message}`);
    } else {
      setSuccess(
        `${transactionType === 'deposit' ? 'Deposit' : 'Withdrawal'} recorded successfully.`
      );
      setAmount('');
      setReference('');
      setDescription('');
      await loadBanking();
    }

    setSaving(false);
  }

  async function handleAddTransfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setSuccess('');

    const transferValue = Number(transferAmount);
    const feeValue = Number(transferFee || 0);

    if (!transferFromAccountId || !transferToAccountId) {
      setError('Please select both sending and receiving accounts.');
      return;
    }

    if (transferFromAccountId === transferToAccountId) {
      setError('Sending and receiving accounts must be different.');
      return;
    }

    if (!Number.isFinite(transferValue) || transferValue <= 0) {
      setError('Transfer amount must be greater than zero.');
      return;
    }

    if (!Number.isFinite(feeValue) || feeValue < 0) {
      setError('Transfer fee cannot be negative.');
      return;
    }

    setSaving(true);

    const { error: transferError } = await supabase.rpc(
      'create_bank_transfer',
      {
        p_from_account_id: transferFromAccountId,
        p_to_account_id: transferToAccountId,
        p_transaction_date: selectedDate,
        p_amount: Number(transferValue.toFixed(2)),
        p_transfer_fee: Number(feeValue.toFixed(2)),
        p_description: transferDescription.trim() || null,
        p_reference: transferReference.trim() || null,
      }
    );

    if (transferError) {
      setError(`Unable to record transfer: ${transferError.message}`);
    } else {
      setSuccess('Transfer recorded successfully. The transfer fee has also been recorded as an expense, if entered.');
      setTransferAmount('');
      setTransferFee('0');
      setTransferDescription('');
      setTransferReference('');
      await loadBanking();
    }

    setSaving(false);
  }

  const selectedAccount = accounts.find(
    (account) => account.id === selectedAccountId
  );

  const totalBalance = accounts.reduce(
    (total, account) => total + account.closing_balance,
    0
  );

  const dailyDeposits = transactions
    .filter((transaction) => transaction.transaction_type === 'deposit')
    .reduce((total, transaction) => total + Number(transaction.amount), 0);

  const dailyWithdrawals = transactions
    .filter((transaction) => transaction.transaction_type === 'withdrawal')
    .reduce((total, transaction) => total + Number(transaction.amount), 0);

  const accountNames = new Map(
    accounts.map((account) => [account.id, account.account_name])
  );

  return (
    <div className="banking-page">
      <div className="banking-heading">
        <div>
          <span className="eyebrow">MONEY MANAGEMENT</span>
          <h2>Banking</h2>
          <p>Manage accounts and record money coming in and going out.</p>
        </div>
        <div className="banking-icon">
          <Landmark size={23} />
        </div>
      </div>

      {error && <div className="banking-message error-message">{error}</div>}
      {success && <div className="banking-message success-message">{success}</div>}

      <div className="banking-total">
        <div>
          <span>TOTAL CLOSING BALANCE ON {selectedDate}</span>
          <h2>{fetching ? 'Loading...' : money(totalBalance)}</h2>
          <p>{accounts.length} account(s) opened by this date</p>
        </div>
        <Landmark size={28} />
      </div>

      <div className="banking-summary-grid">
        <div className="banking-summary-card">
          <span>Deposits on selected date</span>
          <strong>{fetching ? '—' : money(dailyDeposits)}</strong>
        </div>
        <div className="banking-summary-card">
          <span>Withdrawals on selected date</span>
          <strong>{fetching ? '—' : money(dailyWithdrawals)}</strong>
        </div>
      </div>

      <div className="banking-card">
        <div className="banking-card-heading">
          <div>
            <h3>Create a Bank Account</h3>
            <p>Enter the account's starting balance and opening date.</p>
          </div>
          <Plus size={21} />
        </div>

        <form onSubmit={handleAddAccount}>
          <div className="banking-form-grid">
            <div className="banking-field">
              <label>Account Name *</label>
              <input
                value={accountName}
                onChange={(event) => setAccountName(event.target.value)}
                placeholder="e.g. Main Business Account"
                required
              />
            </div>

            <div className="banking-field">
              <label>Bank Name (Optional)</label>
              <input
                value={bankName}
                onChange={(event) => setBankName(event.target.value)}
                placeholder="e.g. KCB"
              />
            </div>

            <div className="banking-field">
              <label>Opening Balance (KES) *</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={openingBalance}
                onChange={(event) => setOpeningBalance(event.target.value)}
                required
              />
            </div>

            <div className="banking-field">
              <label>Opening Date *</label>
              <input
                type="date"
                max={selectedDate}
                value={openingDate}
                onChange={(event) => setOpeningDate(event.target.value)}
                required
              />
            </div>
          </div>

          <button className="banking-save-button" type="submit" disabled={saving}>
            {saving ? 'Saving...' : 'Create Account'}
          </button>
        </form>
      </div>

      <div className="banking-card">
        <div className="banking-card-heading">
          <div>
            <h3>Record a Deposit or Withdrawal</h3>
            <p>Transactions are recorded against the selected date.</p>
          </div>
          <Plus size={21} />
        </div>

        {accounts.length === 0 && !fetching ? (
          <p className="banking-empty">
            Create a bank account before recording transactions.
          </p>
        ) : (
          <form onSubmit={handleAddTransaction}>
            <div className="banking-form-grid">
              <div className="banking-field full-width">
                <label>Bank Account *</label>
                <select
                  value={selectedAccountId}
                  onChange={(event) => setSelectedAccountId(event.target.value)}
                  required
                >
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.account_name}
                      {account.bank_name ? ` — ${account.bank_name}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="banking-field">
                <label>Transaction Type *</label>
                <select
                  value={transactionType}
                  onChange={(event) =>
                    setTransactionType(event.target.value as 'deposit' | 'withdrawal')
                  }
                >
                  <option value="deposit">Deposit</option>
                  <option value="withdrawal">Withdrawal</option>
                </select>
              </div>

              <div className="banking-field">
                <label>Amount (KES) *</label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  placeholder="0.00"
                  required
                />
              </div>

              <div className="banking-field">
                <label>Reference (Optional)</label>
                <input
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                  placeholder="Transaction reference"
                />
              </div>

              <div className="banking-field">
                <label>Description (Optional)</label>
                <input
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Reason or details"
                />
              </div>
            </div>

            {selectedAccount && (
              <p className="banking-account-balance">
                Current closing balance: <strong>{money(selectedAccount.closing_balance)}</strong>
              </p>
            )}

            <button className="banking-save-button" type="submit" disabled={saving || fetching}>
              {saving ? 'Saving...' : `Record ${transactionType === 'deposit' ? 'Deposit' : 'Withdrawal'}`}
            </button>
          </form>
        )}
      </div>

      <div className="banking-card">
        <div className="banking-card-heading">
          <div>
            <h3>Transfer Between Accounts</h3>
            <p>Move money between Cash, M-Pesa and bank accounts.</p>
          </div>
          <ArrowLeftRight size={21} />
        </div>

        {accounts.length < 2 ? (
          <p className="banking-empty">
            You need at least two bank accounts opened by this date to make a transfer.
          </p>
        ) : (
          <form onSubmit={handleAddTransfer}>
            <div className="banking-form-grid">
              <div className="banking-field">
                <label>Sending Account *</label>
                <select
                  value={transferFromAccountId}
                  onChange={(event) => {
                    setTransferFromAccountId(event.target.value);
                    if (event.target.value === transferToAccountId) {
                      setTransferToAccountId('');
                    }
                  }}
                  required
                >
                  <option value="">Select sending account</option>
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.account_name}
                      {account.bank_name ? ` — ${account.bank_name}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="banking-field">
                <label>Receiving Account *</label>
                <select
                  value={transferToAccountId}
                  onChange={(event) => setTransferToAccountId(event.target.value)}
                  required
                >
                  <option value="">Select receiving account</option>
                  {accounts
                    .filter((account) => account.id !== transferFromAccountId)
                    .map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.account_name}
                        {account.bank_name ? ` — ${account.bank_name}` : ''}
                      </option>
                    ))}
                </select>
              </div>

              <div className="banking-field">
                <label>Transfer Amount (KES) *</label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={transferAmount}
                  onChange={(event) => setTransferAmount(event.target.value)}
                  placeholder="0.00"
                  required
                />
              </div>

              <div className="banking-field">
                <label>Transfer Fee (KES)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={transferFee}
                  onChange={(event) => setTransferFee(event.target.value)}
                  placeholder="0.00"
                />
              </div>

              <div className="banking-field">
                <label>Reference (Optional)</label>
                <input
                  value={transferReference}
                  onChange={(event) => setTransferReference(event.target.value)}
                  placeholder="Transfer reference"
                />
              </div>

              <div className="banking-field">
                <label>Description (Optional)</label>
                <input
                  value={transferDescription}
                  onChange={(event) => setTransferDescription(event.target.value)}
                  placeholder="Reason or details"
                />
              </div>
            </div>

            <p className="banking-footnote">
              The transfer fee is deducted from the sending account and automatically
              recorded under Expenses as Transfer Fees. The receiving account gets
              only the transfer amount.
            </p>

            <button
              className="banking-save-button"
              type="submit"
              disabled={saving || fetching}
            >
              {saving ? 'Saving Transfer...' : 'Record Transfer'}
            </button>
          </form>
        )}
      </div>

      <div className="banking-card">
        <div className="banking-card-heading">
          <div>
            <h3>Account Balances</h3>
            <p>Balances calculated up to {selectedDate}.</p>
          </div>
          <button
            type="button"
            className="banking-refresh"
            onClick={loadBanking}
            disabled={fetching}
            aria-label="Refresh banking records"
          >
            <RefreshCw size={18} />
          </button>
        </div>

        {fetching ? (
          <p className="banking-empty">Loading accounts...</p>
        ) : accounts.length === 0 ? (
          <p className="banking-empty">No bank accounts have been opened by this date.</p>
        ) : (
          <div className="banking-account-list">
            {accounts.map((account) => (
              <div className="banking-account-row" key={account.id}>
                <div>
                  <strong>{account.account_name}</strong>
                  <span>
                    {account.bank_name || 'Bank name not provided'} · Opened {account.opening_date}
                  </span>
                </div>
                <strong>{money(account.closing_balance)}</strong>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="banking-card">
        <div className="banking-card-heading">
          <div>
            <h3>Transaction History</h3>
            <p>Deposits and withdrawals recorded on {selectedDate}.</p>
          </div>
        </div>

        {fetching ? (
          <p className="banking-empty">Loading transactions...</p>
        ) : transactions.length === 0 ? (
          <p className="banking-empty">No transactions recorded for this date.</p>
        ) : (
          <div className="banking-table-wrapper">
            <table className="banking-table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Account</th>
                  <th>Amount</th>
                  <th>Reference / Description</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((transaction) => (
                  <tr key={transaction.id}>
                    <td>
                      <span className={`banking-type ${transaction.transaction_type}`}>
                        {transaction.transaction_type === 'deposit' ? (
                          <ArrowDownCircle size={15} />
                        ) : (
                          <ArrowUpCircle size={15} />
                        )}
                        {transaction.transaction_type}
                      </span>
                    </td>
                    <td>{accountNames.get(transaction.bank_account_id) || 'Account'}</td>
                    <td><strong>{money(Number(transaction.amount))}</strong></td>
                    <td>
                      {transaction.reference || transaction.description || '—'}
                      {transaction.reference && transaction.description && (
                        <small>{transaction.description}</small>
                      )}
                    </td>
                    <td>{transaction.transaction_date}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="banking-footnote">
          Saved banking transactions are displayed without edit or delete controls.
          Deposits and withdrawals are not counted as sales.
        </p>
      </div>
    </div>
  );
}
