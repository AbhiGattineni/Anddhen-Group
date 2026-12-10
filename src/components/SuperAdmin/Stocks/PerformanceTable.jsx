import React, { useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { subscribeTrades, marketLabel } from 'src/services/stocks/tradeJournal';
import { subscribeWatchlist } from 'src/services/stocks/watchlist';
import { useLivePrices, priceForTrade, priceForCompany } from 'src/services/stocks/livePrices';
import { buildJournalStocks, journalSymbol, companyMatchesStock } from './JournalStocks';
import LtpBar from './LtpBar';
import { OTHER, SECTORS, sectorOf } from 'src/services/stocks/sectors';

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

export function buildRows({ trades, companies, watchlist, live }) {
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
      source: company ? 'Trade Journal + Company Analysis' : 'Trade Journal',
      tradeSector: its.map(t => t.sector).find(x => x && x !== OTHER) || null,
      // A company's own sector wins; else the trades' sector; else Other.
      sector:
        company && sectorOf(company.sector) !== OTHER
          ? company.sector
          : sectorOf(its.map(t => t.sector).find(x => x && x !== OTHER)),
      start,
      quote: priceForTrade(live, st) || priceForCompany(live, company),
    });
  });

  // Company Analysis companies with no Trade Journal trades.
  companies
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
        source: w ? 'Watchlist' : 'Company Analysis',
        start: w
          ? {
              at: w.addedAt,
              price: Number(w.price),
              currency: w.currency,
              how: `Watchlist · ${w.alias}`,
            }
          : null,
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
  { key: 'sector', label: 'Sector' },
  { key: 'source', label: 'Source' },
  { key: 'added', label: 'Date added' },
  { key: 'start', label: 'Start price', num: true },
  { key: 'ltp', label: 'LTP', num: true },
  { key: 'ltpAt', label: 'LTP date' },
  { key: 'change', label: 'Profit / loss', num: true },
  { key: 'pct', label: '%', num: true },
];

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

function downloadCsv(rows) {
  const head = [
    'S.No',
    'Ticker',
    'Company',
    'Market',
    'Sector',
    'Source',
    'First log entry',
    'Date added',
    'Currency',
    'Start price',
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
      r.sector,
      r.source,
      r.start?.how || '',
      isoDate(r.start?.at),
      r.currency,
      round(r.start?.price),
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
  a.download = `stocks-performance-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function PerformanceTable({ companies, onOpenCompany, canEdit }) {
  const live = useLivePrices();
  const [trades, setTrades] = useState(null);
  const [watchlist, setWatchlist] = useState({});
  const [q, setQ] = useState('');
  const [sectorF, setSectorF] = useState('');
  const [sourceF, setSourceF] = useState('');
  const [resultF, setResultF] = useState('');
  const [marketF, setMarketF] = useState('');
  const [sort, setSort] = useState({ key: 'pct', dir: 'desc' });

  useEffect(() => subscribeTrades(setTrades, () => setTrades([])), []);
  useEffect(() => subscribeWatchlist(setWatchlist, () => setWatchlist({})), []);

  const rows = useMemo(
    () => buildRows({ trades, companies, watchlist, live }),
    [trades, companies, watchlist, live]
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
      if (sourceF === 'journal' && !r.source.startsWith('Trade Journal')) return false;
      if (sourceF === 'watchlist' && r.source !== 'Watchlist') return false;
      if (sourceF === 'company' && r.source !== 'Company Analysis') return false;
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
  }, [rows, q, sort, sectorF, sourceF, resultF, marketF]);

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

  return (
    <div className="stk-card">
      <LtpBar live={live} canRefresh />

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
            onClick={() => downloadCsv(shown)}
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
        <select
          className="form-select form-select-sm"
          value={sourceF}
          onChange={e => setSourceF(e.target.value)}
          aria-label="Source"
        >
          <option value="">All sources</option>
          <option value="journal">Trade Journal</option>
          <option value="watchlist">Watchlist</option>
          <option value="company">Company only</option>
        </select>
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

      {trades === null ? (
        <div className="text-muted py-3">Loading…</div>
      ) : shown.length === 0 ? (
        <div className="text-muted py-3">
          {rows.length ? 'No stocks match these filters.' : 'No stocks yet.'}
        </div>
      ) : (
        <div className="table-responsive">
          <table className="table table-sm align-middle pf-table">
            <thead>
              <tr>
                <th className="pf-sno">S.No</th>
                {COLUMNS.map(c => (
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
                    if (e.key === 'Enter') onOpenCompany(openTarget(r));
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
                  <td className="small text-nowrap">{r.sector}</td>
                  <td className="small">
                    {r.source}
                    {r.start?.how && <div className="text-muted">{r.start.how}</div>}
                  </td>
                  <td className="small text-nowrap">{fmtDate(r.start?.at) || '—'}</td>
                  <td className="text-end tabular-nums text-nowrap">
                    {r.start ? `${r.currency} ${fmtNum(r.start.price)}` : '—'}
                  </td>
                  <td className="text-end tabular-nums text-nowrap">{fmtNum(r.ltp)}</td>
                  <td className="small text-nowrap text-muted">{fmtDate(r.ltpAt) || '—'}</td>
                  <td className={`text-end tabular-nums text-nowrap ltp-pnl ${cls(r.change)}`}>
                    {r.change == null ? '—' : `${sign(r.change)}${fmtNum(Math.abs(r.change))}`}
                  </td>
                  <td className={`text-end tabular-nums text-nowrap ltp-pnl ${cls(r.pct)}`}>
                    {r.pct == null ? '—' : `${sign(r.pct)}${Math.abs(r.pct).toFixed(2)}%`}
                  </td>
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
    </div>
  );
}

PerformanceTable.propTypes = {
  companies: PropTypes.array.isRequired,
  onOpenCompany: PropTypes.func.isRequired,
  canEdit: PropTypes.bool,
};
