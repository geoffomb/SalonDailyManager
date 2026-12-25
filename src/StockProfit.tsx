import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, TrendingUp, ShoppingBag, Wallet, AlertCircle } from 'lucide-react';
import { supabase } from './lib/supabase';
import './StockProfit.css';

type Props = {
  selectedDate: string;
};

type CostedProductSaleRow = {
  sale_id: string;
  transaction_date: string;
  item_name: string;
  quantity: number | string;
  net_sales: number | string;
  net_cost: number | string;
  net_profit: number | string;
};

type HistoricalProductSaleRow = {
  id: string;
  transaction_date: string;
  item_name: string;
  quantity: number | string;
  total_amount: number | string;
};

type ServiceSaleRow = {
  id: string;
  total_amount: number | string;
};

type ProductSummary = {
  name: string;
  quantity: number;
  sales: number;
  recordedCost: number;
  profit: number;
  missingCostSales: number;
  missingTransactions: number;
};

type Preset = 'Today' | 'This Week' | 'This Month' | 'Custom Range';

const money = (value: number) =>
  new Intl.NumberFormat('en-KE', {
    style: 'currency',
    currency: 'KES',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);

function localDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getRange(preset: Preset, anchor: string) {
  const date = new Date(`${anchor}T12:00:00`);
  let start = new Date(date);
  const end = localDate(date);

  if (preset === 'This Week') {
    const day = date.getDay();
    start.setDate(date.getDate() - (day === 0 ? 6 : day - 1));
  } else if (preset === 'This Month') {
    start = new Date(date.getFullYear(), date.getMonth(), 1);
  }

  return {
    start: preset === 'Today' ? anchor : localDate(start),
    end,
  };
}

async function fetchAllCostedProductSales(startDate: string, endDate: string) {
  const allRows: CostedProductSaleRow[] = [];
  const pageSize = 1000;

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('product_sale_profit')
      .select('sale_id, transaction_date, item_name, quantity, net_sales, net_cost, net_profit')
      .gte('transaction_date', startDate)
      .lte('transaction_date', endDate)
      .order('transaction_date', { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) throw new Error(error.message);

    const rows = (data || []) as CostedProductSaleRow[];
    allRows.push(...rows);

    if (rows.length < pageSize) break;
  }

  return allRows;
}

async function fetchAllHistoricalProductSales(startDate: string, endDate: string) {
  const allRows: HistoricalProductSaleRow[] = [];
  const pageSize = 1000;

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('sales')
      .select('id, transaction_date, item_name, quantity, total_amount')
      .eq('sale_type', 'product')
      .or('unit_cost.is.null,total_cost.is.null')
      .is('reversed_sale_id', null)
      .gte('transaction_date', startDate)
      .lte('transaction_date', endDate)
      .order('created_at', { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) throw new Error(error.message);

    const rows = (data || []) as HistoricalProductSaleRow[];
    allRows.push(...rows);

    if (rows.length < pageSize) break;
  }

  return allRows;
}

async function fetchAllServiceSales(startDate: string, endDate: string) {
  const allRows: ServiceSaleRow[] = [];
  const pageSize = 1000;

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('sales')
      .select('id, total_amount')
      .eq('sale_type', 'service')
      .gte('transaction_date', startDate)
      .lte('transaction_date', endDate)
      .order('created_at', { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) throw new Error(error.message);

    const rows = (data || []) as ServiceSaleRow[];
    allRows.push(...rows);

    if (rows.length < pageSize) break;
  }

  return allRows;
}

export default function StockProfit({ selectedDate }: Props) {
  const [preset, setPreset] = useState<Preset>('Today');
  const [startDate, setStartDate] = useState(selectedDate);
  const [endDate, setEndDate] = useState(selectedDate);
  const [products, setProducts] = useState<ProductSummary[]>([]);
  const [totalSales, setTotalSales] = useState(0);
  const [totalCost, setTotalCost] = useState(0);
  const [totalProfit, setTotalProfit] = useState(0);
  const [serviceProfit, setServiceProfit] = useState(0);
  const [recordedSales, setRecordedSales] = useState(0);
  const [unrecordedSales, setUnrecordedSales] = useState(0);
  const [missingTransactions, setMissingTransactions] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (preset !== 'Custom Range') {
      const range = getRange(preset, selectedDate);
      setStartDate(range.start);
      setEndDate(range.end);
    }
  }, [selectedDate, preset]);

  const loadReport = useCallback(async () => {
    setError('');
    setRefreshing(true);

    try {
      if (!startDate || !endDate || startDate > endDate) {
        throw new Error('Please select a valid date range.');
      }

      const [costedSales, historicalSales, serviceSales] = await Promise.all([
        fetchAllCostedProductSales(startDate, endDate),
        fetchAllHistoricalProductSales(startDate, endDate),
        fetchAllServiceSales(startDate, endDate),
      ]);

      const summaryMap = new Map<string, ProductSummary>();
      let salesTotal = 0;
      let costTotal = 0;
      let profitTotal = 0;
      let recordedSalesTotal = 0;
      let unrecordedSalesTotal = 0;
      let missingCount = 0;

      for (const sale of costedSales) {
        const name = sale.item_name || 'Unnamed Product';
        const quantity = Number(sale.quantity) || 0;
        const amount = Number(sale.net_sales) || 0;
        const cost = Number(sale.net_cost) || 0;
        const profit = Number(sale.net_profit) || 0;

        salesTotal += amount;
        costTotal += cost;
        profitTotal += profit;
        recordedSalesTotal += amount;

        let summary = summaryMap.get(name);
        if (!summary) {
          summary = {
            name,
            quantity: 0,
            sales: 0,
            recordedCost: 0,
            profit: 0,
            missingCostSales: 0,
            missingTransactions: 0,
          };
          summaryMap.set(name, summary);
        }

        summary.quantity += quantity;
        summary.sales += amount;
        summary.recordedCost += cost;
        summary.profit += profit;
      }

      for (const sale of historicalSales) {
        const name = sale.item_name || 'Unnamed Product';
        const quantity = Number(sale.quantity) || 0;
        const amount = Number(sale.total_amount) || 0;

        salesTotal += amount;
        unrecordedSalesTotal += amount;
        missingCount += 1;

        let summary = summaryMap.get(name);
        if (!summary) {
          summary = {
            name,
            quantity: 0,
            sales: 0,
            recordedCost: 0,
            profit: 0,
            missingCostSales: 0,
            missingTransactions: 0,
          };
          summaryMap.set(name, summary);
        }

        summary.quantity += quantity;
        summary.sales += amount;
        summary.missingCostSales += amount;
        summary.missingTransactions += 1;
      }

      setProducts(
        Array.from(summaryMap.values()).sort((a, b) => b.sales - a.sales)
      );
      setTotalSales(salesTotal);
      setTotalCost(costTotal);
      setTotalProfit(profitTotal);
      setServiceProfit(
        serviceSales.reduce(
          (sum, sale) => sum + (Number(sale.total_amount) || 0),
          0
        )
      );
      setRecordedSales(recordedSalesTotal);
      setUnrecordedSales(unrecordedSalesTotal);
      setMissingTransactions(missingCount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load the report.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [startDate, endDate]);

  useEffect(() => {
    loadReport();
  }, [loadReport]);

  const profitMargin = recordedSales > 0
    ? (totalProfit / recordedSales) * 100
    : 0;

  const combinedRecordedProfit = totalProfit + serviceProfit;

  function choosePreset(nextPreset: Preset) {
    setPreset(nextPreset);

    if (nextPreset !== 'Custom Range') {
      const range = getRange(nextPreset, selectedDate);
      setStartDate(range.start);
      setEndDate(range.end);
    }
  }

  return (
    <div className="stock-profit-page">
      <div className="stock-profit-heading">
        <div>
          <span className="stock-profit-eyebrow">BUSINESS PROFIT &amp; PRODUCT PERFORMANCE</span>
          <h1>Business Profit &amp; Stock Cost</h1>
          <p>View product costs alongside service and combined recorded profit.</p>
        </div>

        <button
          type="button"
          className="stock-profit-refresh"
          onClick={loadReport}
          disabled={refreshing}
        >
          <RefreshCw size={16} className={refreshing ? 'stock-profit-spinning' : ''} />
          <span>Refresh</span>
        </button>
      </div>

      <section className="stock-profit-filter-card">
        <div className="stock-profit-presets">
          {(['Today', 'This Week', 'This Month', 'Custom Range'] as Preset[]).map((item) => (
            <button
              type="button"
              key={item}
              className={preset === item ? 'active' : ''}
              onClick={() => choosePreset(item)}
            >
              {item}
            </button>
          ))}
        </div>

        <div className="stock-profit-date-fields">
          <label>
            From
            <input
              type="date"
              value={startDate}
              onChange={(event) => {
                setPreset('Custom Range');
                setStartDate(event.target.value);
              }}
            />
          </label>

          <label>
            To
            <input
              type="date"
              value={endDate}
              min={startDate}
              onChange={(event) => {
                setPreset('Custom Range');
                setEndDate(event.target.value);
              }}
            />
          </label>
        </div>
      </section>

      {error && (
        <div className="stock-profit-error">
          <AlertCircle size={18} />
          <span>{error}</span>
        </div>
      )}

      {unrecordedSales > 0 && (
        <div className="stock-profit-warning">
          <AlertCircle size={18} />
          <div>
            <strong>Some product costs are not recorded.</strong>
            <p>
              {money(unrecordedSales)} in product sales across {missingTransactions}
              {' '}transaction(s) have no saved product cost. Their profit is
              not included in the profit calculation.
            </p>
          </div>
        </div>
      )}

      <section className="stock-profit-metrics">
        <article className="stock-profit-metric">
          <div className="stock-profit-metric-label">
            <ShoppingBag size={17} />
            <span>Total Product Sales</span>
          </div>
          <strong>{money(totalSales)}</strong>
          <small>All product sales in this period</small>
        </article>

        <article className="stock-profit-metric">
          <div className="stock-profit-metric-label">
            <Wallet size={17} />
            <span>Cost of Goods Sold</span>
          </div>
          <strong>{money(totalCost)}</strong>
          <small>From recorded buying costs</small>
        </article>

        <article className="stock-profit-metric stock-profit-highlight">
          <div className="stock-profit-metric-label">
            <TrendingUp size={17} />
            <span>Recorded Product Profit</span>
          </div>
          <strong>{money(totalProfit)}</strong>
          <small>Profit from sales with recorded costs</small>
        </article>

        <article className="stock-profit-metric">
          <div className="stock-profit-metric-label">
            <Wallet size={17} />
            <span>Service Profit</span>
          </div>
          <strong>{money(serviceProfit)}</strong>
          <small>100% of recorded service sales</small>
        </article>
        <article className="stock-profit-metric">
          <div className="stock-profit-metric-label">
            <TrendingUp size={17} />
            <span>Combined Recorded Business Profit</span>
          </div>
          <strong>{money(combinedRecordedProfit)}</strong>
          <small>Recorded product profit plus service profit</small>
        </article>
        <article className="stock-profit-metric">
          <div className="stock-profit-metric-label">
            <TrendingUp size={17} />
            <span>Profit Margin</span>
          </div>
          <strong>{profitMargin.toFixed(2)}%</strong>
          <small>Based on sales with recorded costs</small>
        </article>
      </section>

      <section className="stock-profit-table-card">
        <div className="stock-profit-table-heading">
          <div>
            <h2>Product Profit Breakdown</h2>
            <p>Products are grouped by the name recorded at the time of sale.</p>
          </div>
          <span>{products.length} product(s)</span>
        </div>

        {loading ? (
          <div className="stock-profit-empty">Loading product profit report...</div>
        ) : products.length === 0 ? (
          <div className="stock-profit-empty">
            No product sales were found for this date range.
          </div>
        ) : (
          <div className="stock-profit-table-wrap">
            <table className="stock-profit-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Quantity Sold</th>
                  <th>Total Sales</th>
                  <th>Recorded Cost</th>
                  <th>Recorded Profit</th>
                  <th>Cost Status</th>
                </tr>
              </thead>
              <tbody>
                {products.map((product) => (
                  <tr key={product.name}>
                    <td data-label="Product"><strong>{product.name}</strong></td>
                    <td data-label="Quantity Sold">{product.quantity}</td>
                    <td data-label="Total Sales">{money(product.sales)}</td>
                    <td data-label="Recorded Cost">{money(product.recordedCost)}</td>
                    <td data-label="Recorded Profit">{money(product.profit)}</td>
                    <td data-label="Cost Status">
                      {product.missingTransactions > 0 ? (
                        <span className="stock-profit-status-missing">
                          Cost Not Recorded
                        </span>
                      ) : (
                        <span className="stock-profit-status-recorded">
                          Recorded
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="stock-profit-note">
        Product profit uses the cost saved with each sale, including sale reversals.
        Changing a stock item's buying price later will not change past profit.
        Historical product sales without saved costs are shown as Cost Not Recorded and
        are excluded from the profit and margin calculations.
      </p>
    </div>
  );
}
