import React, { useEffect, useMemo, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { listSnapshots, saveCompany } from 'src/services/stocks/stocks';
import { recommend } from 'src/services/stocks/recommend';
import { subscribeTrades } from 'src/services/stocks/tradeJournal';
import { subscribeWatchlist } from 'src/services/stocks/watchlist';
import { useLivePrices } from 'src/services/stocks/livePrices';
import { callFunction } from 'src/services/connector/functions';
import { buildRows, buildMyRows, openTarget } from './PerformanceTable';
import { useMyPortfolio } from 'src/services/stocks/useMyPortfolio';
import { mapSector, OTHER, SECTORS } from 'src/services/stocks/sectors';

/**
 * Sectors: every stock grouped by sector, with per-sector analysis —
 * average return since it was added (same numbers as Performance), gainers
 * vs losers, best/worst stock, the average fundamentals recommendation and
 * typical values of the key parameters.
 */

const KEY_PARAMS = ['roe', 'peRatio', 'debtToEquity'];

const avg = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const median = xs => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const pctText = n =>
  n == null ? '—' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}%`;
const cls = n => (n > 0 ? 'up' : n < 0 ? 'down' : '');

function verdictFor(score) {
  if (score == null) return { key: 'nodata', label: 'No fundamentals' };
  if (score >= 0.45) return { key: 'strong', label: 'Strong' };
  if (score >= 0.15) return { key: 'positive', label: 'Positive' };
  if (score >= -0.15) return { key: 'neutral', label: 'Neutral' };
  if (score >= -0.45) return { key: 'weak', label: 'Weak' };
  return { key: 'avoid', label: 'Avoid' };
}

/**
 * Allocation: of all the money in the stocks shown, how much is in each sector
 * and each stock. All stocks: every stock as 1 share (start price → LTP).
 * My investments: my real quantities (qty × avg price → qty × LTP). Only the main currency
 * (the one most stocks use) is counted — currencies are never added together.
 */
// Money in a stock: my real amount (qty × avg) in My investments, else 1 share.
const costOf = st => (st.invested != null ? st.invested : st.start.price);

function withAllocation(list) {
  const n = {};
  list.forEach(s =>
    s.stocks.forEach(st => {
      if (st.start && st.currency) n[st.currency] = (n[st.currency] || 0) + 1;
    })
  );
  const ccy = Object.keys(n).sort((a, b) => n[b] - n[a])[0] || '';
  const inCcy = st => st.start && st.currency === ccy;
  const all = list.flatMap(s => s.stocks).filter(inCcy);
  const tot = {
    invested: all.reduce((a, st) => a + costOf(st), 0),
    value: all.filter(st => st.change != null).reduce((a, st) => a + costOf(st) + st.change, 0),
    count: all.length,
  };
  return list.map(s => {
    const mine = s.stocks.filter(inCcy);
    const priced = mine.filter(st => st.change != null);
    const invested = mine.reduce((a, st) => a + costOf(st), 0);
    const cost = priced.reduce((a, st) => a + costOf(st), 0);
    const value = priced.reduce((a, st) => a + costOf(st) + st.change, 0);
    return {
      ...s,
      stocks: s.stocks.map(st =>
        inCcy(st)
          ? {
              ...st,
              invested: costOf(st),
              ofSector: invested ? (costOf(st) / invested) * 100 : null,
              ofAll: tot.invested ? (costOf(st) / tot.invested) * 100 : null,
            }
          : { ...st, invested: null, ofSector: null, ofAll: null }
      ),
      alloc: {
        ccy,
        count: mine.length,
        totCount: tot.count,
        invested,
        totInvested: tot.invested,
        value,
        priced: priced.length,
        totValue: tot.value,
        ofInvested: tot.invested ? (invested / tot.invested) * 100 : null,
        ofValue: tot.value && priced.length ? (value / tot.value) * 100 : null,
        ret: cost ? ((value - cost) / cost) * 100 : null,
      },
    };
  });
}

const fmtAmt = (n, ccy) =>
  `${ccy === 'INR' ? '₹' : ccy === 'USD' ? '$' : `${ccy} `}${Number(n).toLocaleString(undefined, {
    maximumFractionDigits: 0,
  })}`;
const share = n => (n == null ? '—' : `${n.toFixed(1)}%`);

/** Latest and previous snapshot per company. */
function snapshotPairs(snapshots) {
  const by = {};
  snapshots.forEach(s => {
    (by[s.companyId] = by[s.companyId] || []).push(s);
  });
  const out = {};
  Object.entries(by).forEach(([id, list]) => {
    list.sort((a, b) => String(b.quarter).localeCompare(String(a.quarter)));
    out[id] = { latest: list[0], prev: list[1] || null };
  });
  return out;
}

const SectorDashboard = ({ companies, parameters, onCompaniesChange, onOpenCompany, canEdit }) => {
  const live = useLivePrices();
  const [snapshots, setSnapshots] = useState(null);
  const [trades, setTrades] = useState(null);
  const [watchlist, setWatchlist] = useState({});
  const [open, setOpen] = useState(null);
  const [classifying, setClassifying] = useState(false);
  const [msg, setMsg] = useState(null);
  // "all" = everyone's stocks as 1 share each; "mine" = my real investments.
  const [view, setView] = useState('all');
  const { user, me, holdings } = useMyPortfolio();
  // Filters
  const [q, setQ] = useState('');
  const [sectorF, setSectorF] = useState('');
  const [resultF, setResultF] = useState('');
  const [sortBy, setSortBy] = useState('return');
  const [hideOther, setHideOther] = useState(false);
  const autoRan = useRef(false);

  useEffect(() => {
    listSnapshots()
      .then(setSnapshots)
      .catch(() => setSnapshots([]));
  }, []);
  useEffect(() => subscribeTrades(setTrades, () => setTrades([])), []);
  useEffect(() => subscribeWatchlist(setWatchlist, () => setWatchlist({})), []);

  const companyById = useMemo(() => Object.fromEntries(companies.map(c => [c.id, c])), [companies]);
  const unclassified = companies.filter(c => !SECTORS.includes(c.sector) && c.ticker);

  // Look up sectors from Yahoo for companies that have none, and save them.
  const classify = async ({ silent } = {}) => {
    const todo = companies.filter(c => !SECTORS.includes(c.sector) && c.ticker);
    if (!todo.length) return;
    setClassifying(true);
    if (!silent) setMsg(null);
    try {
      let saved = 0;
      for (let i = 0; i < todo.length; i += 40) {
        const chunk = todo.slice(i, i + 40);
        const res = await callFunction('companyProfiles', {
          tickers: chunk.map(c => c.ticker),
        });
        const profiles = res.profiles || {};
        // Anything Yahoo can't place goes into Other (it can be changed later).
        saved += chunk.filter(c => profiles[c.ticker]?.sector).length;
        await Promise.all(
          chunk.map(c => {
            const p = profiles[c.ticker] || {};
            return saveCompany({
              ...c,
              sector: mapSector({ ...p, name: p.name || c.name }),
              industry: p.industry || c.industry || '',
            });
          })
        );
      }
      await onCompaniesChange();
      setMsg({
        type: saved ? 'success' : 'warning',
        text: saved
          ? `Classified ${saved} of ${todo.length} companies into sectors.`
          : 'Yahoo Finance had no sector for these companies — they are in Other. Click a stock to change it.',
      });
    } catch (e) {
      setMsg({ type: 'danger', text: `Could not look up sectors: ${e.message || e}` });
    } finally {
      setClassifying(false);
    }
  };

  // Once per visit, classify anything new automatically.
  useEffect(() => {
    // Only admins can save sectors, so only they run the look-up.
    if (canEdit && !autoRan.current && unclassified.length > 0) {
      autoRan.current = true;
      classify({ silent: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unclassified.length]);

  const sectors = useMemo(() => {
    if (trades === null || snapshots === null) return null;
    const pairs = snapshotPairs(snapshots);
    const needle = q.trim().toLowerCase();
    const base =
      view === 'mine'
        ? buildMyRows({ trades, me, holdings, companies, live })
        : buildRows({ trades, companies, watchlist, live });
    const rows = base.filter(r => {
      if (
        needle &&
        !r.ticker.toLowerCase().includes(needle) &&
        !r.name.toLowerCase().includes(needle)
      )
        return false;
      if (sectorF && r.sector !== sectorF) return false;
      if (hideOther && r.sector === OTHER) return false;
      if (resultF === 'up' && !(r.pct > 0)) return false;
      if (resultF === 'down' && !(r.pct < 0)) return false;
      return true;
    });
    const groups = {};
    rows.forEach(r => {
      const company = r.companyId ? companyById[r.companyId] : null;
      const { sector } = r;
      const pair = r.companyId ? pairs[r.companyId] : null;
      const rec = pair
        ? recommend(parameters, pair.latest.values || {}, pair.prev?.values || {})
        : null;
      (groups[sector] = groups[sector] || []).push({
        ...r,
        industry: company?.industry || '',
        score: rec?.score ?? null,
        verdict: verdictFor(rec?.score ?? null),
        values: pair?.latest.values || {},
      });
    });
    const list = Object.entries(groups)
      .map(([name, stocks]) => {
        const withPct = stocks.filter(s => s.pct != null);
        const scores = stocks.map(s => s.score).filter(s => s != null);
        const typical = {};
        KEY_PARAMS.forEach(k => {
          const vals = stocks
            .map(s => Number(s.values[k]?.value))
            .filter(v => v !== 0 && Number.isFinite(v));
          typical[k] = median(vals);
        });
        const sortedByPct = [...withPct].sort((a, b) => b.pct - a.pct);
        return {
          name,
          stocks: [...stocks].sort((a, b) => (b.pct ?? -1e9) - (a.pct ?? -1e9)),
          avgPct: avg(withPct.map(s => s.pct)),
          up: stocks.filter(s => s.pct > 0).length,
          down: stocks.filter(s => s.pct < 0).length,
          best: sortedByPct[0] || null,
          worst: sortedByPct.length > 1 ? sortedByPct[sortedByPct.length - 1] : null,
          score: avg(scores),
          scored: scores.length,
          typical,
        };
      })
      .sort((a, b) => {
        if (a.name === OTHER) return 1;
        if (b.name === OTHER) return -1;
        if (sortBy === 'name') return a.name.localeCompare(b.name);
        if (sortBy === 'stocks') return b.stocks.length - a.stocks.length;
        if (sortBy === 'score') return (b.score ?? -1e9) - (a.score ?? -1e9);
        return (b.avgPct ?? -1e9) - (a.avgPct ?? -1e9);
      });
    return withAllocation(list);
  }, [
    trades,
    snapshots,
    companies,
    companyById,
    watchlist,
    live,
    parameters,
    q,
    sectorF,
    resultF,
    sortBy,
    hideOther,
    view,
    me,
    holdings,
  ]);
  const filtersOn = !!(q || sectorF || resultF || hideOther || sortBy !== 'return');
  const clearFilters = () => {
    setQ('');
    setSectorF('');
    setResultF('');
    setSortBy('return');
    setHideOther(false);
  };
  const viewToggle = (
    <div className="pf-views">
      <div className="tj-seg" role="tablist" aria-label="Whose stocks">
        {[
          ['all', 'All stocks', 'bi-people'],
          ['mine', 'My investments', 'bi-person'],
        ].map(([id, label, icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={view === id}
            className={`tj-seg-btn${view === id ? ' on' : ''}`}
            onClick={() => {
              setView(id);
              setOpen(null);
            }}
          >
            <i className={`bi ${icon} me-1`} />
            {label}
          </button>
        ))}
      </div>
      <span className="small text-muted">
        {view === 'all'
          ? 'Everyone’s stocks and the watchlist, each counted as 1 share.'
          : me
            ? `Your own trades with your real quantities, as ${me.alias} (only you see this).`
            : 'Your own trades with your real quantities.'}
      </span>
    </div>
  );
  const filterBar = (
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
        <option value="up">Gainers only</option>
        <option value="down">Losers only</option>
      </select>
      <select
        className="form-select form-select-sm"
        value={sortBy}
        onChange={e => setSortBy(e.target.value)}
        aria-label="Sort sectors"
      >
        <option value="return">Sort: best return</option>
        <option value="stocks">Sort: most stocks</option>
        <option value="score">Sort: fundamentals</option>
        <option value="name">Sort: A–Z</option>
      </select>
      <label className="form-check form-check-inline small mb-0 text-nowrap">
        <input
          type="checkbox"
          className="form-check-input"
          checked={hideOther}
          onChange={e => setHideOther(e.target.checked)}
        />
        <span className="form-check-label">Hide Other</span>
      </label>
      {filtersOn && (
        <button type="button" className="btn btn-sm btn-link text-nowrap" onClick={clearFilters}>
          <i className="bi bi-x-circle me-1" />
          Clear
        </button>
      )}
    </div>
  );

  if (sectors === null) return <div className="stk-card text-muted">Loading sectors…</div>;
  if (sectors.length === 0) {
    const mineMsg = !user
      ? 'Log in to see your own sector split.'
      : me === undefined
        ? 'Loading…'
        : 'You haven’t logged any trades yet — add them in Performance → My investments.';
    return (
      <div className="stk-card">
        {viewToggle}
        {view === 'all' || filtersOn ? filterBar : null}
        <div className="text-muted">
          {filtersOn
            ? 'No stocks match these filters.'
            : view === 'mine'
              ? mineMsg
              : 'No stocks yet — log trades in Performance → My investments.'}
        </div>
      </div>
    );
  }

  const ranked = sectors.filter(s => s.name !== OTHER && s.avgPct != null);
  // Scale to the 90th-percentile move so one outlier can't squash every
  // other bar to zero width; bars past the scale are capped and marked.
  const absSorted = ranked.map(s => Math.abs(s.avgPct)).sort((a, b) => a - b);
  const maxAbs = Math.max(1, absSorted[Math.floor((absSorted.length - 1) * 0.9)] || 0);
  const barStyle = v => {
    const w = Math.min(50, (Math.abs(v) / maxAbs) * 50);
    const width = v === 0 ? '0px' : `max(3px, ${w}%)`;
    return v >= 0 ? { left: '50%', width } : { left: `calc(50% - ${width})`, width };
  };
  const totalStocks = sectors.reduce((a, s) => a + s.stocks.length, 0);
  const paramName = k => parameters.find(p => p.key === k)?.name || k;

  return (
    <div className="sec-wrap">
      <div className="stk-card">
        {viewToggle}
        {filterBar}
        <div className="sec-kpis">
          <div className="sec-kpi">
            <span>Sectors</span>
            <strong>{sectors.filter(s => s.name !== OTHER).length}</strong>
          </div>
          <div className="sec-kpi">
            <span>Stocks</span>
            <strong>{totalStocks}</strong>
          </div>
          <div className="sec-kpi">
            <span>Best sector</span>
            <strong className="ltp-pnl up">{ranked[0] ? ranked[0].name : '—'}</strong>
            {ranked[0] && <small>{pctText(ranked[0].avgPct)} avg</small>}
          </div>
          <div className="sec-kpi">
            <span>Weakest sector</span>
            <strong className="ltp-pnl down">
              {ranked.length > 1 ? ranked[ranked.length - 1].name : '—'}
            </strong>
            {ranked.length > 1 && <small>{pctText(ranked[ranked.length - 1].avgPct)} avg</small>}
          </div>
        </div>
        {canEdit && (unclassified.length > 0 || classifying) && (
          <div className="sec-classify">
            <span className="text-muted small">
              {classifying
                ? 'Looking up sectors on Yahoo Finance…'
                : `${unclassified.length} compan${unclassified.length === 1 ? 'y has' : 'ies have'} no sector yet.`}
            </span>
            <button
              type="button"
              className="btn btn-sm stk-btn-ghost"
              disabled={classifying}
              onClick={() => classify()}
            >
              <i className="bi bi-tags me-1" />
              {classifying ? 'Classifying…' : 'Classify sectors'}
            </button>
          </div>
        )}
        {msg && <div className={`alert alert-${msg.type} py-2 mt-3 mb-0`}>{msg.text}</div>}
      </div>

      {ranked.length > 0 && (
        <div className="stk-card">
          <div className="stk-card-head">
            <div>
              <h6 className="stk-card-title">Sector performance</h6>
              <p className="stk-card-sub">
                {view === 'mine'
                  ? 'Average return of your stocks in each sector, on your average buy price.'
                  : 'Average profit/loss per share since each stock’s first log entry.'}
              </p>
            </div>
          </div>
          <div className="sec-bars">
            {ranked.map(s => (
              <button
                type="button"
                key={s.name}
                className="sec-bar-row"
                onClick={() => setOpen(s.name)}
                title={`Show ${s.name}`}
              >
                <span className="sec-bar-name">
                  {s.alloc?.ofInvested != null && (
                    <span className="alloc-chip" title="Share of total investment">
                      {s.alloc.ofInvested.toFixed(1)}%
                    </span>
                  )}
                  {s.name}
                </span>
                <span className="sec-bar-track">
                  <span className="sec-bar-mid" />
                  <span
                    className={`sec-bar-fill ${cls(s.avgPct)}${
                      Math.abs(s.avgPct) > maxAbs ? ' over' : ''
                    }`}
                    style={barStyle(s.avgPct)}
                  />
                </span>
                <span className={`sec-bar-val ltp-pnl ${cls(s.avgPct)}`}>{pctText(s.avgPct)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="sec-grid">
        {sectors.map(s => {
          const v = verdictFor(s.score);
          const isOpen = open === s.name;
          return (
            <div
              className={`stk-card sec-card ${isOpen ? 'open' : ''}`}
              key={s.name}
              id={`sec-${s.name.replace(/\W+/g, '-')}`}
            >
              <div className="sec-card-head">
                <div>
                  <div className="sec-name">{s.name}</div>
                  <div className="text-muted small">
                    {s.stocks.length} stock{s.stocks.length === 1 ? '' : 's'} ·{' '}
                    <span className="ltp-pnl up">{s.up} up</span> ·{' '}
                    <span className="ltp-pnl down">{s.down} down</span>
                  </div>
                </div>
                <div className={`sec-avg ltp-pnl ${cls(s.avgPct)}`}>{pctText(s.avgPct)}</div>
              </div>

              <div className="sec-facts">
                <div>
                  <span>Fundamentals</span>
                  <strong className={`rec-text rec-${v.key}`}>{v.label}</strong>
                  {s.scored > 0 && (
                    <small>
                      {s.scored}/{s.stocks.length} scored
                    </small>
                  )}
                </div>
                <div>
                  <span>Best</span>
                  <strong>{s.best ? s.best.ticker : '—'}</strong>
                  {s.best && (
                    <small className={`ltp-pnl ${cls(s.best.pct)}`}>{pctText(s.best.pct)}</small>
                  )}
                </div>
                <div>
                  <span>Worst</span>
                  <strong>{s.worst ? s.worst.ticker : '—'}</strong>
                  {s.worst && (
                    <small className={`ltp-pnl ${cls(s.worst.pct)}`}>{pctText(s.worst.pct)}</small>
                  )}
                </div>
              </div>

              {KEY_PARAMS.some(k => s.typical[k] != null) && (
                <div className="sec-typical">
                  {KEY_PARAMS.filter(k => s.typical[k] != null).map(k => (
                    <span key={k}>
                      Median {paramName(k)}: <strong>{s.typical[k].toFixed(2)}</strong>
                    </span>
                  ))}
                </div>
              )}

              <button
                type="button"
                className="sec-toggle"
                onClick={() => setOpen(isOpen ? null : s.name)}
              >
                {isOpen ? 'Hide stocks' : 'Show stocks'}
                <i className={`bi bi-chevron-${isOpen ? 'up' : 'down'} ms-1`} />
              </button>

              {isOpen && s.alloc.count > 0 && (
                <div className="sec-alloc">
                  <div className="sec-alloc-head">
                    <span>Allocation</span>
                    <small>
                      {view === 'mine'
                        ? `out of all your investments · ${s.alloc.ccy} · your quantities`
                        : `out of all investments shown · ${s.alloc.ccy} · 1 share each`}
                    </small>
                  </div>
                  <div className="sec-alloc-bar" aria-hidden="true">
                    <span style={{ width: `${s.alloc.ofInvested || 0}%` }} />
                  </div>
                  <div className="sec-alloc-facts">
                    <div>
                      <span>Share of invested</span>
                      <strong>{share(s.alloc.ofInvested)}</strong>
                      <small>
                        {fmtAmt(s.alloc.invested, s.alloc.ccy)} of{' '}
                        {fmtAmt(s.alloc.totInvested, s.alloc.ccy)}
                      </small>
                    </div>
                    <div>
                      <span>Share of current value</span>
                      <strong>{share(s.alloc.ofValue)}</strong>
                      <small>
                        {s.alloc.priced
                          ? `${fmtAmt(s.alloc.value, s.alloc.ccy)} of ${fmtAmt(
                              s.alloc.totValue,
                              s.alloc.ccy
                            )}`
                          : 'No prices yet'}
                      </small>
                    </div>
                    <div>
                      <span>Stocks</span>
                      <strong>
                        {s.alloc.count} of {s.alloc.totCount}
                      </strong>
                      <small>
                        {share(s.alloc.totCount ? (s.alloc.count / s.alloc.totCount) * 100 : null)}{' '}
                        of all stocks
                      </small>
                    </div>
                    <div>
                      <span>Sector return</span>
                      <strong className={`ltp-pnl ${cls(s.alloc.ret)}`}>
                        {pctText(s.alloc.ret)}
                      </strong>
                      <small>on {s.alloc.priced} priced</small>
                    </div>
                  </div>
                </div>
              )}
              {isOpen && (
                <div className="table-responsive">
                  <table className="table table-sm stk-table align-middle mb-0">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Stock</th>
                        <th className="text-end">Invested</th>
                        <th className="text-end">% of sector</th>
                        <th className="text-end">% of all</th>
                        <th className="text-end">P/L %</th>
                        <th>Fundamentals</th>
                      </tr>
                    </thead>
                    <tbody>
                      {s.stocks.map((st, i) => (
                        <tr
                          key={st.id}
                          className="pf-row"
                          title="Open company analysis"
                          onClick={() => onOpenCompany(openTarget(st))}
                        >
                          <td className="text-muted small">{i + 1}</td>
                          <td>
                            <div className="fw-semibold">
                              {st.ofAll != null && (
                                <span className="alloc-chip" title="Share of total investment">
                                  {st.ofAll.toFixed(1)}%
                                </span>
                              )}
                              {st.ticker}
                            </div>
                            <div className="small text-muted">
                              {st.name}
                              {st.industry ? ` · ${st.industry}` : ''}
                            </div>
                          </td>
                          <td className="text-end text-nowrap tabular-nums">
                            {st.invested == null ? '—' : fmtAmt(st.invested, s.alloc.ccy)}
                          </td>
                          <td className="text-end text-nowrap tabular-nums">
                            {share(st.ofSector)}
                          </td>
                          <td className="text-end text-nowrap tabular-nums">{share(st.ofAll)}</td>
                          <td className={`text-end text-nowrap ltp-pnl ${cls(st.pct)}`}>
                            {pctText(st.pct)}
                          </td>
                          <td>
                            <span className={`rec-text rec-${st.verdict.key} small`}>
                              {st.verdict.label}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p className="stk-note mb-0">
        Sectors come from the companies and logged trades (Yahoo Finance when not set); unsure ones
        are in Other. “Fundamentals” is the average Company Analysis recommendation of the
        sector&apos;s stocks — rule-based on your Parameters, not investment advice.
      </p>
    </div>
  );
};

SectorDashboard.propTypes = {
  companies: PropTypes.array.isRequired,
  parameters: PropTypes.array.isRequired,
  onCompaniesChange: PropTypes.func.isRequired,
  onOpenCompany: PropTypes.func.isRequired,
  canEdit: PropTypes.bool,
};

export default SectorDashboard;
