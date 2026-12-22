import React, { useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import {
  subscribeTrades,
  marketLabel,
  ensureMyAlias,
  createTrade,
  updateTrade,
  deleteTrade,
} from 'src/services/stocks/tradeJournal';
import TradeForm from './TradeForm';
import BulkTrades from './BulkTrades';
import { useMyPortfolio } from 'src/services/stocks/useMyPortfolio';
import { subscribeWatchlist } from 'src/services/stocks/watchlist';
import { useLivePrices, priceForTrade, priceForCompany } from 'src/services/stocks/livePrices';
import { buildJournalStocks, journalSymbol, companyMatchesStock } from './JournalStocks';
import { OTHER, SECTORS, sectorOf } from 'src/services/stocks/sectors';
import { useRatings, rateStock } from 'src/services/stocks/ratings';
import { RatingBadge } from './Rating';

/**
 * Performance: one row per stock on the Stocks card (Trade Journal stocks and
 * Company Analysis companies, merged). The start is the first entry in the
 * stock's log — its earliest trade or its watchlist entry, whichever came
 * first — compared with the latest traded price (LTP). Downloadable as CSV.
 */

const dayMs = day => (day ? new Date(`${day}T12:00:00`).getTime() : 0);
const fmtDate = ms =>
  ms
    ? new Date(ms).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '';
const isoDate = ms => (ms ? new Date(ms).toISOString().slice(0, 10) : '');
const fmtNum = n =>
  n == null
    ? '—'
    : n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function buildRows({ trades, companies, watchlist, live, journalOnly = false }) {
  const rows = [];
  const usedCompanies = new Set();

  // Trade Journal stocks (linked to a Company Analysis company when one matches).
  buildJournalStocks(trades).forEach(st => {
    const symbol = journalSymbol(live, st);
    const company = companies.find(c => companyMatchesStock(c, st, symbol));
    if (company) usedCompanies.add(company.id);
    const its = (trades || []).filter(
      t =>
        `${t.market}:${String(t.ticker || '')
          .trim()
          .toUpperCase()}` === st.key
    );
    const first = its.reduce(
      (a, t) => (!a || dayMs(t.tradeDate) < dayMs(a.tradeDate) ? t : a),
      null
    );
    let start = first
      ? {
          at: dayMs(first.tradeDate),
          price: Number(first.price),
          currency: first.currency,
          how: `${first.side === 'buy' ? 'Buy' : 'Sell'} · ${first.alias || 'trader'}`,
        }
      : null;
    const w = company && watchlist[company.id];
    if (w && (!start || w.addedAt < start.at)) {
      start = {
        at: w.addedAt,
        price: Number(w.price),
        currency: w.currency,
        how: `Watchlist · ${w.alias}`,
      };
    }
    rows.push({
      id: st.key,
      companyId: company?.id || null,
      ticker: st.ticker,
      name: st.name || company?.name || '',
      market: marketLabel(st.market),
      source: company ? 'Trades + Company' : 'Trades',
      tradeSector: its.map(t => t.sector).find(x => x && x !== OTHER) || null,
      // A company's own sector wins; else the trades' sector; else Other.
      sector:
        company && sectorOf(company.sector) !== OTHER
          ? company.sector
          : sectorOf(its.map(t => t.sector).find(x => x && x !== OTHER)),
      start,
      // Yahoo symbol, for the Anddhen rating.
      symbol: symbol || (company && live.companyKeys?.[company.id]) || null,
      quote: priceForTrade(live, st) || priceForCompany(live, company),
    });
  });

  // Company Analysis companies with no Trade Journal trades (not for a
  // journal-only view such as "My investments").
  (journalOnly ? [] : companies)
    .filter(c => !usedCompanies.has(c.id))
    .forEach(c => {
      const w = watchlist[c.id];
      rows.push({
        id: `c:${c.id}`,
        companyId: c.id,
        ticker: String(c.ticker || '').toUpperCase() || '—',
        name: c.name || '',
        market: c.exchange || '',
        sector: sectorOf(c.sector),
        source: w ? 'Watchlist' : 'Company',
        start: w
          ? {
              at: w.addedAt,
              price: Number(w.price),
              currency: w.currency,
              how: `Watchlist · ${w.alias}`,
            }
          : null,
        symbol: live.companyKeys?.[c.id] || null,
        quote: priceForCompany(live, c),
      });
    });

  return rows.map(r => {
    const q = r.quote;
    const sameCcy =
      q && r.start && (!q.currency || !r.start.currency || q.currency === r.start.currency);
    const change = sameCcy ? q.price - r.start.price : null;
    const pct = sameCcy && r.start.price ? (change / r.start.price) * 100 : null;
    return {
      ...r,
      currency: r.start?.currency || q?.currency || '',
      ltp: q ? q.price : null,
      ltpAt: q ? q.marketTime || live.fetchedAt || null : null,
      change,
      pct,
    };
  });
}

/** What to open in Company Analysis for a row. */
export const openTarget = r => (r.companyId ? { companyId: r.companyId } : { journalKey: r.id });

const COLUMNS = [
  { key: 'ticker', label: 'Stock' },
  { key: 'rating', label: 'Rating', num: true },
  { key: 'sector', label: 'Sector' },
  { key: 'source', label: 'Source' },
  { key: 'added', label: 'Date added' },
  { key: 'start', label: 'Start price', num: true },
  { key: 'ltp', label: 'LTP', num: true },
  { key: 'ltpAt', label: 'LTP date' },
  { key: 'change', label: 'Profit / loss', num: true },
  { key: 'pct', label: '%', num: true },
];

// My investments: real quantities (private to me), so money columns.
const COLUMNS_MINE = [
  { key: 'ticker', label: 'Stock' },
  { key: 'rating', label: 'Rating', num: true },
  { key: 'sector', label: 'Sector' },
  { key: 'added', label: 'First bought' },
  { key: 'qty', label: 'Qty', num: true },
  { key: 'avg', label: 'Avg price', num: true },
  { key: 'invested', label: 'Invested', num: true },
  { key: 'ltp', label: 'LTP', num: true },
  { key: 'value', label: 'Current value', num: true },
  { key: 'change', label: 'Profit / loss', num: true },
  { key: 'pct', label: '%', num: true },
];

/**
 * Turn a per-share row into my real position: quantity = buys − sells (from my
 * private holdings), average price weighted by quantity, invested = qty × avg,
 * value = qty × LTP.
 */
export function withPosition(row, myTrades, holdings) {
  let buyQty = 0;
  let buyCost = 0;
  let sellQty = 0;
  myTrades.forEach(t => {
    const q = holdings[t.id] || 1;
    if (t.side === 'sell') sellQty += q;
    else {
      buyQty += q;
      buyCost += q * Number(t.price);
    }
  });
  const qty = Math.max(0, buyQty - sellQty);
  const avg = buyQty ? buyCost / buyQty : (row.start?.price ?? null);
  const invested = avg != null ? qty * avg : null;
  const priced = row.change != null && row.ltp != null;
  const value = priced ? qty * row.ltp : null;
  const change = priced && invested != null ? value - invested : null;
  return {
    ...row,
    qty,
    avg,
    invested,
    value,
    change,
    pct: change != null && invested ? (change / invested) * 100 : null,
  };
}

/** My investments: my own trades only, with real positions from my holdings. */
export function buildMyRows({ trades, me, holdings, companies, live }) {
  if (!me || !trades) return [];
  const mine = trades.filter(t => t.aliasId === me.aliasId);
  const keyOf = t =>
    `${t.market}:${String(t.ticker || '')
      .trim()
      .toUpperCase()}`;
  return buildRows({ trades: mine, companies, watchlist: {}, live, journalOnly: true }).map(row =>
    withPosition(
      row,
      mine.filter(t => keyOf(t) === row.id),
      holdings
    )
  );
}

const sortValue = (r, key) => {
  switch (key) {
    case 'added':
      return r.start?.at ?? null;
    case 'start':
      return r.start?.price ?? null;
    case 'ticker':
    case 'sector':
    case 'source':
      return String(r[key] || '').toLowerCase();
    default:
      return r[key] ?? null;
  }
};

function csvCell(v) {
  if (v == null) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(rows, label = 'all') {
  const mine = label === 'mine';
  const head = [
    'S.No',
    'Ticker',
    'Company',
    'Market',
    'Anddhen rating',
    'Sector',
    'Source',
    'First log entry',
    'Date added',
    'Currency',
    'Start price',
    ...(mine ? ['Quantity', 'Avg price', 'Invested', 'Current value'] : []),
    'LTP',
    'LTP date',
    'Profit/Loss',
    'Profit/Loss %',
  ];
  const round = n => (n == null ? '' : Math.round(n * 100) / 100);
  const lines = rows.map((r, i) =>
    [
      i + 1,
      r.ticker,
      r.name,
      r.market,
      r.rating ?? '',
      r.sector,
      r.source,
      r.start?.how || '',
      isoDate(r.start?.at),
      r.currency,
      round(r.start?.price),
      ...(mine ? [r.qty, round(r.avg), round(r.invested), round(r.value)] : []),
      round(r.ltp),
      isoDate(r.ltpAt),
      round(r.change),
      round(r.pct),
    ]
      .map(csvCell)
      .join(',')
  );
  // BOM so Excel reads the file as UTF-8 (₹ and other symbols in names).
  const BOM = String.fromCharCode(0xfeff);
  const blob = new Blob([`${BOM}${[head.join(','), ...lines].join('\r\n')}`], {
    type: 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `stocks-performance-${label}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function PerformanceTable({ companies, parameters, onOpenCompany, canEdit }) {
  const live = useLivePrices();
  const { ratings } = useRatings();
  // Alias and private quantities of the signed-in user.
  const { user, me, setMe, holdings } = useMyPortfolio();
  // "all" = everyone's trades + the watchlist; "mine" = only my own trades.
  const [view, setView] = useState('all');
  const [trades, setTrades] = useState(null);
  // My investments: log, bulk-import, edit and delete my own trades here.
  const [form, setForm] = useState({ show: false, trade: null });
  const [showBulk, setShowBulk] = useState(false);
  const [actionMsg, setActionMsg] = useState(null);
  const myTrades = useMemo(
    () => (me && trades ? trades.filter(t => t.aliasId === me.aliasId) : []),
    [me, trades]
  );
  const myTradesFor = r =>
    myTrades
      .filter(
        t =>
          `${t.market}:${String(t.ticker || '')
            .trim()
            .toUpperCase()}` === r.id
      )
      .sort((a, b) => String(a.tradeDate).localeCompare(String(b.tradeDate)));
  const saveTrade = async f => {
    if (form.trade) {
      await updateTrade(form.trade.id, f, user.uid);
      return;
    }
    const alias = me || (await ensureMyAlias(user.uid));
    setMe(alias);
    await createTrade(user.uid, alias, f);
  };
  const removeStock = async r => {
    const mine = myTradesFor(r);
    if (!mine.length) return;
    const what = mine.length === 1 ? `your ${mine[0].side}` : `your ${mine.length} trades`;
    if (!window.confirm(`Delete ${what} of ${r.ticker}? This can't be undone.`)) return;
    try {
      await Promise.all(mine.map(t => deleteTrade(t.id)));
      setActionMsg({ type: 'success', text: `Deleted ${r.ticker} from your investments.` });
    } catch (e) {
      setActionMsg({
        type: 'danger',
        text: 'Could not delete — you can only delete your own trades.',
      });
    }
  };
  const [watchlist, setWatchlist] = useState({});
  const [q, setQ] = useState('');
  const [sectorF, setSectorF] = useState('');
  const [sourceF, setSourceF] = useState('');
  const [resultF, setResultF] = useState('');
  const [marketF, setMarketF] = useState('');
  const [sort, setSort] = useState({ key: 'pct', dir: 'desc' });

  useEffect(() => subscribeTrades(setTrades, () => setTrades([])), []);
  useEffect(() => subscribeWatchlist(setWatchlist, () => setWatchlist({})), []);

  const baseRows = useMemo(() => {
    if (view === 'mine') {
      return buildMyRows({ trades, me, holdings, companies, live });
    }
    return buildRows({ trades, companies, watchlist, live });
  }, [view, me, trades, companies, watchlist, live, holdings]);
  // Anddhen rating (0–10) from the stock's fundamentals and the Parameters' rules.
  const rows = useMemo(
    () =>
      baseRows.map(r => {
        const info = r.symbol
          ? rateStock(ratings[r.symbol], parameters, r.sector)
          : { score: null, reason: 'No ticker symbol resolved for this stock.' };
        return { ...r, rating: info.score, ratingReason: info.reason };
      }),
    [baseRows, ratings, parameters]
  );

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = rows.filter(r => {
      if (
        needle &&
        !r.ticker.toLowerCase().includes(needle) &&
        !r.name.toLowerCase().includes(needle)
      )
        return false;
      if (sectorF && r.sector !== sectorF) return false;
      if (marketF && r.market !== marketF) return false;
      if (view === 'all' && sourceF === 'journal' && !r.source.startsWith('Trades')) return false;
      if (view === 'all' && sourceF === 'watchlist' && r.source !== 'Watchlist') return false;
      if (view === 'all' && sourceF === 'company' && r.source !== 'Company') return false;
      if (resultF === 'up' && !(r.change > 0)) return false;
      if (resultF === 'down' && !(r.change < 0)) return false;
      if (resultF === 'flat' && r.change !== 0) return false;
      if (resultF === 'noprice' && r.ltp != null) return false;
      return true;
    });
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const va = sortValue(a, sort.key);
      const vb = sortValue(b, sort.key);
      if (va == null && vb == null) return 0;
      if (va == null) return 1; // blanks last
      if (vb == null) return -1;
      return va < vb ? -dir : va > vb ? dir : 0;
    });
  }, [rows, q, sort, sectorF, sourceF, resultF, marketF, view]);

  // Summary. All stocks: each stock as 1 share at its start price.
  // My investments: my real quantities (row.invested / row.value).
  const summary = useMemo(() => {
    const byCcy = {};
    shown.forEach(r => {
      if (!r.start || !r.currency) return;
      const b = byCcy[r.currency] || { n: 0, invested: 0, cost: 0, value: 0, priced: 0 };
      const cost = r.invested != null ? r.invested : r.start.price;
      b.n += 1;
      b.invested += cost;
      if (r.change != null) {
        b.priced += 1;
        b.cost += cost;
        b.value += cost + r.change;
      }
      byCcy[r.currency] = b;
    });
    return Object.entries(byCcy)
      .sort((a, b) => b[1].n - a[1].n)
      .map(([ccy, b]) => ({ ccy, ...b, ret: b.cost ? ((b.value - b.cost) / b.cost) * 100 : null }));
  }, [shown]);
  const gainers = shown.filter(r => r.change > 0).length;
  const losers = shown.filter(r => r.change < 0).length;
  const markets = useMemo(
    () => [...new Set(rows.map(r => r.market).filter(Boolean))].sort(),
    [rows]
  );
  const filtersOn = !!(q || sectorF || sourceF || resultF || marketF);
  const clearFilters = () => {
    setQ('');
    setSectorF('');
    setSourceF('');
    setResultF('');
    setMarketF('');
  };
  const toggleSort = key =>
    setSort(s => ({ key, dir: s.key === key && s.dir === 'desc' ? 'asc' : 'desc' }));
  const cls = n => (n > 0 ? 'up' : n < 0 ? 'down' : '');
  const sign = n => (n > 0 ? '+' : n < 0 ? '−' : '');

  const money0 = (n, ccy) =>
    `${ccy === 'INR' ? '₹' : ccy === 'USD' ? '$' : `${ccy} `}${Number(n).toLocaleString(undefined, {
      maximumFractionDigits: 0,
    })}`;
  const columns = view === 'mine' ? COLUMNS_MINE : COLUMNS;
  const amt = (n, r) => (n == null ? '—' : `${r.currency} ${fmtNum(n)}`);
  const cell = (r, key) => {
    switch (key) {
      case 'rating':
        return (
          <td className="text-end">
            <RatingBadge score={r.rating} reason={r.ratingReason} />
          </td>
        );
      case 'sector':
        return <td className="small text-nowrap">{r.sector}</td>;
      case 'source':
        return (
          <td className="small">
            {r.source}
            {r.start?.how && <div className="text-muted">{r.start.how}</div>}
          </td>
        );
      case 'added':
        return <td className="small text-nowrap">{fmtDate(r.start?.at) || '—'}</td>;
      case 'start':
        return (
          <td className="text-end tabular-nums text-nowrap">
            {r.start ? `${r.currency} ${fmtNum(r.start.price)}` : '—'}
          </td>
        );
      case 'qty':
        return (
          <td className="text-end tabular-nums text-nowrap fw-semibold">
            {r.qty == null ? '—' : r.qty.toLocaleString()}
          </td>
        );
      case 'avg':
        return <td className="text-end tabular-nums text-nowrap">{amt(r.avg, r)}</td>;
      case 'invested':
        return <td className="text-end tabular-nums text-nowrap">{amt(r.invested, r)}</td>;
      case 'value':
        return <td className="text-end tabular-nums text-nowrap">{amt(r.value, r)}</td>;
      case 'ltp':
        return <td className="text-end tabular-nums text-nowrap">{fmtNum(r.ltp)}</td>;
      case 'ltpAt':
        return <td className="small text-nowrap text-muted">{fmtDate(r.ltpAt) || '—'}</td>;
      case 'change':
        return (
          <td className={`text-end tabular-nums text-nowrap ltp-pnl ${cls(r.change)}`}>
            {r.change == null ? '—' : `${sign(r.change)}${fmtNum(Math.abs(r.change))}`}
          </td>
        );
      case 'pct':
        return (
          <td className={`text-end tabular-nums text-nowrap ltp-pnl ${cls(r.pct)}`}>
            {r.pct == null ? '—' : `${sign(r.pct)}${Math.abs(r.pct).toFixed(2)}%`}
          </td>
        );
      default:
        return <td />;
    }
  };
  const needLogin = view === 'mine' && !user;
  const noAlias = view === 'mine' && user && me === null;
  const loadingMine = view === 'mine' && user && me === undefined;

  return (
    <div className="stk-card">
      <div className="pf-views">
        <div className="tj-seg" role="tablist" aria-label="Whose stocks">
          {[
            ['all', 'All stocks', 'Everyone’s trades and the watchlist'],
            ['mine', 'My investments', 'Only the trades you logged'],
          ].map(([id, label, hint]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              title={hint}
              className={`tj-seg-btn${view === id ? ' on' : ''}`}
              onClick={() => {
                setView(id);
                setSourceF('');
              }}
            >
              <i className={`bi ${id === 'all' ? 'bi-people' : 'bi-person'} me-1`} />
              {label}
            </button>
          ))}
        </div>
        <span className="small text-muted">
          {view === 'all'
            ? 'Everyone’s logged trades plus the watchlist.'
            : me
              ? `Only your trades, as ${me.alias}.`
              : 'Only the trades you logged.'}
        </span>
      </div>

      {summary.length > 0 && (
        <div className="sec-kpis pf-kpis">
          {summary.slice(0, 2).map(b => (
            <React.Fragment key={b.ccy}>
              <div className="sec-kpi">
                <span>Invested{summary.length > 1 ? ` (${b.ccy})` : ''}</span>
                <strong>{money0(b.invested, b.ccy)}</strong>
                <small>
                  {b.n} stock{b.n === 1 ? '' : 's'}
                  {view === 'mine' ? ' · your quantities' : ' × 1 share'}
                </small>
              </div>
              <div className="sec-kpi">
                <span>Current value{summary.length > 1 ? ` (${b.ccy})` : ''}</span>
                <strong>{b.priced ? money0(b.value, b.ccy) : '—'}</strong>
                {b.priced < b.n && <small>{b.n - b.priced} without a price yet</small>}
              </div>
              <div className="sec-kpi">
                <span>Return{summary.length > 1 ? ` (${b.ccy})` : ''}</span>
                <strong className={`ltp-pnl ${cls(b.ret)}`}>
                  {b.ret == null ? '—' : `${sign(b.ret)}${Math.abs(b.ret).toFixed(2)}%`}
                </strong>
                {b.priced > 0 && (
                  <small className={`ltp-pnl ${cls(b.value - b.cost)}`}>
                    {sign(b.value - b.cost)}
                    {money0(Math.abs(b.value - b.cost), b.ccy)}
                  </small>
                )}
              </div>
            </React.Fragment>
          ))}
        </div>
      )}

      {view === 'mine' && user && (
        <div className="pf-mine-actions">
          <button
            type="button"
            className="btn btn-sm stk-btn"
            onClick={() => setForm({ show: true, trade: null })}
          >
            <i className="bi bi-plus-lg me-1" />
            Log a trade
          </button>
          <button
            type="button"
            className="btn btn-sm stk-btn-ghost"
            onClick={() => setShowBulk(v => !v)}
          >
            <i className="bi bi-upload me-1" />
            Bulk import
          </button>
          <span className="small text-muted">Click a stock to see its timeline and add logs.</span>
        </div>
      )}
      {view === 'mine' && user && showBulk && (
        <BulkTrades
          user={user}
          me={me || null}
          onAlias={setMe}
          myTrades={myTrades}
          onClose={() => setShowBulk(false)}
        />
      )}
      {actionMsg && (
        <div className={`alert alert-${actionMsg.type} py-2`}>
          {actionMsg.text}
          <button
            type="button"
            className="btn-close float-end"
            aria-label="Close"
            onClick={() => setActionMsg(null)}
          />
        </div>
      )}

      <div className="pf-head">
        <div>
          <strong>{shown.length}</strong>
          {shown.length !== rows.length ? ` of ${rows.length}` : ''} stocks
          <span className="ltp-pnl up ms-3">{gainers} up</span>
          <span className="ltp-pnl down ms-2">{losers} down</span>
        </div>
        <div className="d-flex gap-2">
          {canEdit && (
            <button
              type="button"
              className="btn btn-sm stk-btn-ghost text-nowrap"
              onClick={() => onOpenCompany({ add: true })}
            >
              <i className="bi bi-plus-lg me-1" />
              Add company
            </button>
          )}

          <button
            type="button"
            className="btn btn-sm btn-outline-success text-nowrap"
            disabled={!shown.length}
            onClick={() => downloadCsv(shown, view === 'mine' ? 'mine' : 'all')}
            title="Download as a CSV file (opens in Excel / Google Sheets)"
          >
            <i className="bi bi-file-earmark-spreadsheet me-1" />
            Download Excel (CSV)
          </button>
        </div>
      </div>

      <div className="stk-filters">
        <div className="tj-search">
          <i className="bi bi-search" />
          <input
            className="form-control form-control-sm"
            placeholder="Ticker or company"
            value={q}
            onChange={e => setQ(e.target.value)}
          />
        </div>
        <select
          className="form-select form-select-sm"
          value={sectorF}
          onChange={e => setSectorF(e.target.value)}
          aria-label="Sector"
        >
          <option value="">All sectors</option>
          {SECTORS.map(x => (
            <option key={x} value={x}>
              {x}
            </option>
          ))}
        </select>
        <select
          className="form-select form-select-sm"
          value={resultF}
          onChange={e => setResultF(e.target.value)}
          aria-label="Profit or loss"
        >
          <option value="">Gainers &amp; losers</option>
          <option value="up">Gainers</option>
          <option value="down">Losers</option>
          <option value="flat">No change</option>
          <option value="noprice">No price yet</option>
        </select>
        {view === 'all' && (
          <select
            className="form-select form-select-sm"
            value={sourceF}
            onChange={e => setSourceF(e.target.value)}
            aria-label="Source"
          >
            <option value="">All sources</option>
            <option value="journal">Trades</option>
            <option value="watchlist">Watchlist</option>
            <option value="company">Company only</option>
          </select>
        )}
        {markets.length > 1 && (
          <select
            className="form-select form-select-sm"
            value={marketF}
            onChange={e => setMarketF(e.target.value)}
            aria-label="Market"
          >
            <option value="">All markets</option>
            {markets.map(m => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        )}
        {filtersOn && (
          <button type="button" className="btn btn-sm btn-link text-nowrap" onClick={clearFilters}>
            <i className="bi bi-x-circle me-1" />
            Clear
          </button>
        )}
      </div>

      {needLogin ? (
        <div className="text-muted py-3">
          <i className="bi bi-lock me-1" />
          Log in to see the performance of your own investments.
        </div>
      ) : trades === null || loadingMine ? (
        <div className="text-muted py-3">Loading…</div>
      ) : noAlias ? (
        <div className="text-muted py-3">
          You haven&apos;t logged any trades yet. Use <strong>Log a trade</strong> or{' '}
          <strong>Bulk import</strong> above.
        </div>
      ) : shown.length === 0 ? (
        <div className="text-muted py-3">
          {rows.length
            ? 'No stocks match these filters.'
            : view === 'mine'
              ? 'You haven’t logged any trades yet. Use Log a trade or Bulk import above.'
              : 'No stocks yet.'}
        </div>
      ) : (
        <div className="table-responsive">
          <table className="table table-sm align-middle pf-table">
            <thead>
              <tr>
                <th className="pf-sno">S.No</th>
                {columns.map(c => (
                  <th
                    key={c.key}
                    className={c.num ? 'text-end' : ''}
                    aria-sort={
                      sort.key === c.key
                        ? sort.dir === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                    }
                  >
                    <button type="button" className="pf-sort" onClick={() => toggleSort(c.key)}>
                      {c.label}
                      {sort.key === c.key && (
                        <i
                          className={`bi bi-caret-${sort.dir === 'asc' ? 'up' : 'down'}-fill ms-1`}
                        />
                      )}
                    </button>
                  </th>
                ))}
                {view === 'mine' && <th className="text-end">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((r, i) => (
                <tr
                  key={r.id}
                  className="pf-row"
                  tabIndex={0}
                  title="Open company analysis"
                  onClick={() => onOpenCompany(openTarget(r))}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && e.target === e.currentTarget)
                      onOpenCompany(openTarget(r));
                  }}
                >
                  <td className="pf-sno text-muted tabular-nums">{i + 1}</td>
                  <td>
                    <div className="fw-semibold">{r.ticker}</div>
                    <div className="small text-muted pf-name">
                      {r.name}
                      {r.market ? ` · ${r.market}` : ''}
                    </div>
                  </td>
                  {columns.slice(1).map(c => (
                    <React.Fragment key={c.key}>{cell(r, c.key)}</React.Fragment>
                  ))}
                  {view === 'mine' && (
                    <td className="text-end text-nowrap">
                      <button
                        type="button"
                        className="btn btn-link btn-sm p-0 me-2"
                        onClick={e => {
                          e.stopPropagation();
                          const first = myTradesFor(r)[0];
                          if (first)
                            setForm({
                              show: true,
                              trade: { ...first, quantity: holdings[first.id] || 1 },
                            });
                        }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn btn-link btn-sm p-0 text-danger"
                        onClick={e => {
                          e.stopPropagation();
                          removeStock(r);
                        }}
                      >
                        Delete
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="stk-note mb-0">
            Click a stock to open its company analysis. Start price = the first entry in the
            stock&apos;s log (its earliest trade or its watchlist entry). Profit/loss is per share
            against the latest traded price.
          </p>
        </div>
      )}
      {user && (
        <TradeForm
          show={form.show}
          trade={form.trade}
          onClose={() => setForm({ show: false, trade: null })}
          onSave={saveTrade}
        />
      )}
    </div>
  );
}

PerformanceTable.propTypes = {
  companies: PropTypes.array.isRequired,
  parameters: PropTypes.array,
  onOpenCompany: PropTypes.func.isRequired,
  canEdit: PropTypes.bool,
};
