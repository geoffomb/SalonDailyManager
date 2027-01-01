import { useState, useEffect } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './lib/supabase';
import Login from './Login';
import ProductSales from './ProductSales';
import ServiceSales from './ServiceSales';
import Expenses from './Expenses';
import Banking from './Banking';
import Stock from './Stock';
import StockProfit from './StockProfit';
import Reports from './Reports';
import DailyRecords from './DailyRecords';
import AccountStatements from './AccountStatements';
import {
  LayoutDashboard,
  ShoppingBag,
  Scissors,
  Receipt,
  Landmark,
  Package,
  FileText,
  Menu,
  X,
  CalendarDays,
  Wallet,
  TrendingUp,
  ArrowUpRight,
  LogOut,
} from 'lucide-react';

import './App.css';

const navigation = [
  { name: 'Dashboard', icon: LayoutDashboard },
  { name: 'Product Sales', icon: ShoppingBag },
  { name: 'Service Sales', icon: Scissors },
  { name: 'Expenses', icon: Receipt },
  { name: 'Banking', icon: Landmark },
  { name: 'Account Statements', icon: Wallet },
  { name: 'Stock', icon: Package },
  { name: 'Stock Cost & Profit', icon: TrendingUp },
  { name: 'Reports', icon: FileText },
  { name: 'Daily Records', icon: CalendarDays },
];

type DashboardTotals = {
  productSales: number;
  serviceSales: number;
  expenses: number;
  deposits: number;
  bankBalance: number;
};

function formatMoney(amount: number) {
  return amount.toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function App() {
  // Authentication
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  // Dashboard state
  const [activePage, setActivePage] = useState('Dashboard');
  const [mobileMenu, setMobileMenu] = useState(false);
  const [selectedDate, setSelectedDate] = useState(
    new Date().toLocaleDateString('en-CA')
  );
  const [serviceSaleSubmitting, setServiceSaleSubmitting] = useState(false);

  const [dashboardData, setDashboardData] =
    useState<DashboardTotals | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState<string | null>(null);

  // Check existing login session
  useEffect(() => {
    let mounted = true;

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (mounted) {
        setSession(session);
        setAuthLoading(false);
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
      setAuthLoading(false);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  // Load real dashboard figures for the selected date
  useEffect(() => {
    if (!session || !selectedDate) {
      setDashboardData(null);
      setDashboardLoading(false);
      return;
    }

    let cancelled = false;

    async function loadDashboard() {
      setDashboardLoading(true);
      setDashboardError(null);
      setDashboardData(null);

      try {
        const [
          productResult,
          serviceResult,
          expenseResult,
          accountResult,
        ] = await Promise.all([
          supabase
            .from('sales')
            .select('total_amount')
            .eq('transaction_date', selectedDate)
            .eq('sale_type', 'product'),

          supabase
            .from('sales')
            .select('total_amount')
            .eq('transaction_date', selectedDate)
            .eq('sale_type', 'service'),

          supabase
            .from('expenses')
            .select('amount')
            .eq('transaction_date', selectedDate),

          supabase
            .from('bank_accounts')
            .select('id, opening_balance, opening_date')
            .lte('opening_date', selectedDate),
        ]);

        if (productResult.error) throw productResult.error;
        if (serviceResult.error) throw serviceResult.error;
        if (expenseResult.error) throw expenseResult.error;
        if (accountResult.error) throw accountResult.error;

        const productSales = (productResult.data ?? []).reduce(
          (total, record) => total + Number(record.total_amount || 0),
          0
        );

        const serviceSales = (serviceResult.data ?? []).reduce(
          (total, record) => total + Number(record.total_amount || 0),
          0
        );

        const expenses = (expenseResult.data ?? []).reduce(
          (total, record) => total + Number(record.amount || 0),
          0
        );

        const accounts = accountResult.data ?? [];
        const accountIds = accounts.map((account) => account.id);

        let deposits = 0;
        let bankBalance = accounts.reduce(
          (total, account) => total + Number(account.opening_balance || 0),
          0
        );

        if (accountIds.length > 0) {
          const transactionResult = await supabase
            .from('bank_transactions')
            .select('bank_account_id, transaction_date, transaction_type, amount')
            .in('bank_account_id', accountIds)
            .lte('transaction_date', selectedDate);

          if (transactionResult.error) {
            throw transactionResult.error;
          }

          for (const transaction of transactionResult.data ?? []) {
            const amount = Number(transaction.amount || 0);

            if (transaction.transaction_type === 'deposit') {
              bankBalance += amount;

              if (transaction.transaction_date === selectedDate) {
                deposits += amount;
              }
            } else if (transaction.transaction_type === 'withdrawal') {
              bankBalance -= amount;
            }
          }
        }

        if (!cancelled) {
          setDashboardData({
            productSales,
            serviceSales,
            expenses,
            deposits,
            bankBalance,
          });
        }
      } catch (error) {
        console.error('Dashboard loading error:', error);

        if (!cancelled) {
          setDashboardError(
            'Unable to load dashboard figures. Please check your connection and try again.'
          );
        }
      } finally {
        if (!cancelled) {
          setDashboardLoading(false);
        }
      }
    }

    loadDashboard();

    return () => {
      cancelled = true;
    };
  }, [session, selectedDate]);

  // Display the date currently selected
  const selectedDateLabel = new Date(
    `${selectedDate}T00:00:00`
  ).toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const isDashboard = activePage === 'Dashboard';

  const totalSales = dashboardData
    ? dashboardData.productSales + dashboardData.serviceSales
    : null;

  const netAfterExpenses =
    totalSales !== null && dashboardData
      ? totalSales - dashboardData.expenses
      : null;

  // Summary cards
  const cards = [
    {
      title: 'Product & Material Sales',
      value: dashboardData
        ? formatMoney(dashboardData.productSales)
        : '—',
      icon: ShoppingBag,
      description: 'Product sales for selected date',
    },
    {
      title: 'Service Sales',
      value: dashboardData
        ? formatMoney(dashboardData.serviceSales)
        : '—',
      icon: Scissors,
      description: 'Service sales for selected date',
    },
    {
      title: 'Selected Date Expenses',
      value: dashboardData
        ? formatMoney(dashboardData.expenses)
        : '—',
      icon: Receipt,
      description: 'Business expenses',
    },
    {
      title: 'Banking Deposits',
      value: dashboardData
        ? formatMoney(dashboardData.deposits)
        : '—',
      icon: Landmark,
      description: 'Deposits recorded on this date',
    },
  ];

  // Loading screen
  if (authLoading) {
    return (
      <div className="login-page">
        Checking secure access...
      </div>
    );
  }

  // Show login if not authenticated
  if (!session) {
    return <Login />;
  }

  // Logout
  async function handleLogout() {
    const { error } = await supabase.auth.signOut();

    if (error) {
      alert('Unable to sign out. Please try again.');
    }
  }

  return (
    <div className="app-shell">

      {/* Mobile overlay */}
      {mobileMenu && (
        <div
          className="mobile-overlay"
          onClick={() => setMobileMenu(false)}
        />
      )}

      {/* Sidebar */}
      <aside className={`sidebar ${mobileMenu ? 'sidebar-open' : ''}`}>

        <div className="brand">
          <div className="brand-icon">S</div>

          <div>
            <h2>SALON DAILY</h2>
            <span>MANAGER</span>
          </div>

          <button
            className="close-menu"
            onClick={() => setMobileMenu(false)}
            aria-label="Close menu"
          >
            <X size={20} />
          </button>
        </div>

        <div className="nav-label">MAIN MENU</div>

        <nav>
          {navigation.map((item) => {
            const Icon = item.icon;

            return (
              <button
                key={item.name}
                className={`nav-item ${
                  activePage === item.name ? 'active' : ''
                }`}
                onClick={() => {
                  setActivePage(item.name);
                  setMobileMenu(false);
                }}
              >
                <Icon size={19} />

                <span>{item.name}</span>

                {activePage === item.name && (
                  <span className="active-indicator" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Sidebar footer */}
        <div className="sidebar-footer">
          <div className="footer-symbol">KES</div>

          <div>
            <strong>Kenyan Shilling</strong>
            <span>Business currency</span>
          </div>
        </div>

      </aside>

      {/* Main content */}
      <main className="main-content">

        {/* Top navigation */}
        <header className="topbar">

          <button
            className="menu-button"
            onClick={() => setMobileMenu(true)}
            aria-label="Open menu"
          >
            <Menu size={23} />
          </button>

          <div className="topbar-title">
            <span>YOUR BUSINESS RECORDS</span>
            <h3>Salon Daily Manager</h3>
          </div>

          <div className="date-display">
            <CalendarDays size={17} />
            <span>{selectedDateLabel}</span>
          </div>

          <button
            className="logout-button"
            onClick={handleLogout}
          >
            <LogOut size={16} />
            Sign out
          </button>

                  <div className="developer-top-credit" aria-label="Developed by Mogoko Ombuki">
            <img
              className="developer-logo"
              src="/mogoko-ombuki-tech-emblem.png"
              alt="Mogoko Ombuki"
            />
          </div>
        </header>

        {/* Page content */}
        <section className="page-content">

          <div className="welcome-row">

            <div>
              <span className="eyebrow">BUSINESS OVERVIEW</span>

              <h1>
                {isDashboard ? "Today's Overview" : activePage}
              </h1>

              <p>
                {isDashboard
                  ? 'Keep track of your salon business, one day at a time.'
                  : `Manage your salon ${activePage.toLowerCase()} records.`}
              </p>
            </div>

            <div className="date-picker">
              <CalendarDays size={17} />

              <input
                type="date"
                value={selectedDate}
                disabled={serviceSaleSubmitting}
                onChange={(event) =>
                  setSelectedDate(event.target.value)
                }
                aria-label="Select report date"
              />
            </div>

          </div>

          {/* Dashboard */}
          {isDashboard ? (
            <>

              {dashboardLoading && (
                <p role="status">Loading dashboard figures...</p>
              )}

              {dashboardError && (
                <p role="alert" className="dashboard-error">
                  {dashboardError}
                </p>
              )}

              {/* Summary cards */}
              <div className="summary-grid">

                {cards.map((card) => {
                  const Icon = card.icon;

                  return (
                    <div className="summary-card" key={card.title}>

                      <div className="card-top">
                        <div className="card-icon">
                          <Icon size={21} />
                        </div>

                        <ArrowUpRight
                          size={17}
                          className="muted-icon"
                        />
                      </div>

                      <p>{card.title}</p>

                      <h2>
                        KES {card.value}
                      </h2>

                      <span>{card.description}</span>

                    </div>
                  );
                })}

              </div>

              {/* Financial summary */}
              <div className="financial-grid">

                <div className="financial-card">

                  <div className="section-heading">
                    <div>
                      <span className="eyebrow">
                        DAILY PERFORMANCE
                      </span>
                      <h2>Sales Summary</h2>
                    </div>

                    <div className="round-icon">
                      <TrendingUp size={20} />
                    </div>
                  </div>

                  <div className="total-row">
                    <span>Total Sales</span>
                    <strong>
                      {totalSales !== null
                        ? `KES ${formatMoney(totalSales)}`
                        : '—'}
                    </strong>
                  </div>

                  <div className="total-row">
                    <span>Product & Material Sales</span>
                    <strong>
                      {dashboardData
                        ? `KES ${formatMoney(dashboardData.productSales)}`
                        : '—'}
                    </strong>
                  </div>

                  <div className="total-row">
                    <span>Service Sales</span>
                    <strong>
                      {dashboardData
                        ? `KES ${formatMoney(dashboardData.serviceSales)}`
                        : '—'}
                    </strong>
                  </div>

                  <div className="total-row">
                    <span>Total Expenses</span>
                    <strong>
                      {dashboardData
                        ? `KES ${formatMoney(dashboardData.expenses)}`
                        : '—'}
                    </strong>
                  </div>

                  <div className="total-row">
                    <span>Net After Expenses</span>
                    <strong>
                      {netAfterExpenses !== null
                        ? `KES ${formatMoney(netAfterExpenses)}`
                        : '—'}
                    </strong>
                  </div>

                </div>

                {/* Bank balance */}
                <div className="financial-card bank-card">

                  <div className="section-heading">
                    <div>
                      <span className="eyebrow">
                        FINANCIAL POSITION
                      </span>
                      <h2>Bank Balance</h2>
                    </div>

                    <div className="round-icon">
                      <Wallet size={20} />
                    </div>
                  </div>

                  <div className="bank-balance">
                    <span>Closing Balance</span>
                    <h2>
                      {dashboardData
                        ? `KES ${formatMoney(dashboardData.bankBalance)}`
                        : '—'}
                    </h2>
                  </div>

                  <div className="bank-note">
                    <Landmark size={17} />
                    <span>
                      Deposits on selected date: {
                        dashboardData
                          ? `KES ${formatMoney(dashboardData.deposits)}`
                          : '—'
                      }
                    </span>
                  </div>

                  <p className="bank-note">
                    Bank deposits are shown separately and are not counted as sales.
                  </p>

                </div>

              </div>

              {/* Daily activity */}
              <div className="activity-card">

                <div className="section-heading">
                  <div>
                    <span className="eyebrow">
                      RECORD KEEPING
                    </span>
                    <h2>Daily Records</h2>
                    <button className="view-records-button" onClick={() => setActivePage("Daily Records")}>
                      View Daily Records <ArrowUpRight size={16} />
                    </button>
                  </div>
                </div>

                <div className="empty-state">

                  <div className="empty-icon">
                    <FileText size={25} />
                  </div>

                  <h3>Daily entries</h3>

                  <p>
                    Manage your sales and expense entries in their
                    respective sections. Dashboard totals update
                    automatically for the selected date.
                  </p>

                </div>

              </div>

            </>
          ) : activePage === 'Product Sales' ? (
            <ProductSales selectedDate={selectedDate} />
          ) : activePage === 'Service Sales' ? (
            <ServiceSales
              selectedDate={selectedDate}
              onSubmittingChange={setServiceSaleSubmitting}
            />
          ) : activePage === 'Expenses' ? (
            <Expenses selectedDate={selectedDate} />
          ) : activePage === 'Banking' ? (
            <Banking selectedDate={selectedDate} />
          ) : activePage === 'Account Statements' ? (
            <AccountStatements />
          ) : activePage === 'Stock' ? (
            <Stock selectedDate={selectedDate} />
          ) : activePage === 'Stock Cost & Profit' ? (
            <StockProfit selectedDate={selectedDate} />
          ) : activePage === 'Reports' ? (
            <Reports selectedDate={selectedDate} />
          ) : activePage === 'Daily Records' ? (
            <DailyRecords selectedDate={selectedDate} />
          ) : (

            /* Other sections */
            <div className="activity-card section-placeholder">

              <div className="empty-state">

                <div className="empty-icon">
                  <FileText size={25} />
                </div>

                <h3>{activePage}</h3>

                <p>
                  This section is being prepared. We will add its
                  working records and forms next.
                </p>

              </div>

            </div>

          )}

          {/* Footer */}
          <footer className="page-footer">
            <span>Salon Daily Manager</span>
            <span>Simple records. Better decisions.</span>
            <span className="developer-footer-credit">MO · Developed by Mogoko Ombuki</span>
          </footer>

        </section>

      </main>

    </div>
  );
}

export default App;
