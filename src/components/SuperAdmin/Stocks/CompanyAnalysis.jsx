import React, { useState, useEffect, useCallback, useMemo } from 'react';
import PropTypes from 'prop-types';
import { saveCompany } from 'src/services/stocks/stocks';
import { callFunction } from 'src/services/connector/functions';
import { useLivePrices, priceForCompany } from 'src/services/stocks/livePrices';
import { subscribeTrades, getMyAlias } from 'src/services/stocks/tradeJournal';
import { subscribeWatchlist, addToWatchlist } from 'src/services/stocks/watchlist';
import {
  subscribeCompanyLogs,
  addCompanyLog,
  deleteCompanyLog,
} from 'src/services/stocks/companyLogs';
import { SECTORS, OTHER, sectorOf } from 'src/services/stocks/sectors';
import { useAuth } from 'src/hooks/useAuth';
import LtpBar from './LtpBar';
import {
  CompanyTimeline,
  buildJournalStocks,
  journalSymbol,
  companyMatchesStock,
} from './JournalStocks';

const BLANK = { name: '', ticker: '', exchange: 'NSE', sector: OTHER };
const money = (n, ccy) =>
  `${ccy || ''} ${Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`.trim();

export function SectorSelect({ value, onChange, size = 'sm', disabled, id }) {
  return (
    <select
      id={id}
      className={`form-select form-select-${size}`}
      value={sectorOf(value)}
      onChange={e => onChange(e.target.value)}
      disabled={disabled}
    >
      {SECTORS.map(s => (
        <option key={s} value={s}>
          {s}
        </option>
      ))}
    </select>
  );
}
SectorSelect.propTypes = {
  value: PropTypes.string,
  onChange: PropTypes.func.isRequired,
  size: PropTypes.string,
  disabled: PropTypes.bool,
  id: PropTypes.string,
};

/**
 * Company Analysis: pick a company from the dropdown, set its sector, and
 * keep a log about it. Everyone's trades, notes and logs for the company
 * show in one timeline.
 */
const CompanyAnalysis = ({ companies, onCompaniesChange }) => {
  const { user } = useAuth();
  const live = useLivePrices();
  const [companyId, setCompanyId] = useState('');
  const [msg, setMsg] = useState(null);

  const company = companies.find(c => c.id === companyId) || null;
  const quote = priceForCompany(live, company);

  // Trade Journal (all users) and the shared watchlist.
  const [trades, setTrades] = useState(null);
  useEffect(() => subscribeTrades(setTrades, () => setTrades([])), []);
  const [watchlist, setWatchlist] = useState({});
  useEffect(() => subscribeWatchlist(setWatchlist, () => setWatchlist({})), []);
  const watch = company ? watchlist[company.id] || null : null;

  // Logs for the selected company.
  const [logs, setLogs] = useState([]);
  const [logText, setLogText] = useState('');
  const [posting, setPosting] = useState(false);
  const [myAliasId, setMyAliasId] = useState(null);
  useEffect(() => {
    if (!user) return;
    getMyAlias(user.uid)
      .then(a => setMyAliasId(a?.aliasId || null))
      .catch(() => {});
  }, [user]);
  useEffect(() => subscribeCompanyLogs(companyId, setLogs, () => setLogs([])), [companyId]);

  const journalStocks = useMemo(() => buildJournalStocks(trades), [trades]);
  const linkedCompany = useCallback(
    st => companies.find(c => companyMatchesStock(c, st, journalSymbol(live, st))),
    [companies, live]
  );
  const unlinkedStocks = journalStocks.filter(st => !linkedCompany(st));
  const companyTrades = useMemo(() => {
    if (!company) return [];
    const keys = new Set(
      journalStocks
        .filter(st => companyMatchesStock(company, st, journalSymbol(live, st)))
        .map(st => st.key)
    );
    return (trades || []).filter(t =>
      keys.has(
        `${t.market}:${String(t.ticker || '')
          .trim()
          .toUpperCase()}`
      )
    );
  }, [company, journalStocks, trades, live]);

  // ---- Watchlist
  const [watching, setWatching] = useState(false);
  const watchCompany = async target => {
    if (!user || !target) return;
    setWatching(true);
    try {
      const w = await addToWatchlist(user.uid, target.id);
      setMsg({
        type: 'success',
        text: `${target.name} added to the watchlist at ${money(w.price, w.currency)} per share.`,
      });
    } catch (e) {
      setMsg({
        type: e?.code === 'functions/already-exists' ? 'info' : 'danger',
        text: e?.message || 'Could not add to the watchlist.',
      });
    } finally {
      setWatching(false);
    }
  };

  // ---- Sector of the selected company
  const changeSector = async sector => {
    if (!company) return;
    try {
      await saveCompany({ ...company, sector });
      await onCompaniesChange();
    } catch (e) {
      setMsg({ type: 'danger', text: `Could not save the sector: ${e.message || e}` });
    }
  };

  // ---- Logs
  const postLog = async () => {
    if (!user || !company || !logText.trim()) return;
    setPosting(true);
    try {
      const me = await addCompanyLog(user.uid, company.id, logText);
      setMyAliasId(me.aliasId);
      setLogText('');
    } catch (e) {
      setMsg({ type: 'danger', text: `Could not add the log: ${e.message || e}` });
    } finally {
      setPosting(false);
    }
  };
  const removeLog = async log => {
    if (!window.confirm('Delete this log?')) return;
    try {
      await deleteCompanyLog(log.id);
    } catch (e) {
      setMsg({ type: 'danger', text: 'You can only delete your own logs.' });
    }
  };

  // ---- Add a company (with ticker search)
  const [showAdd, setShowAdd] = useState(false);
  const [newCompany, setNewCompany] = useState(BLANK);
  const [addWatch, setAddWatch] = useState(true);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    const q = search.trim();
    if (q.length < 2) {
      setResults([]);
      return undefined;
    }
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const res = await callFunction('searchSymbols', { query: q });
        setResults(res.results || []);
      } catch (e) {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 450);
    return () => clearTimeout(t);
  }, [search]);

  const handleAddCompany = async () => {
    if (!newCompany.name.trim()) return;
    const saved = await saveCompany({ ...newCompany, name: newCompany.name.trim() });
    setShowAdd(false);
    setNewCompany(BLANK);
    await onCompaniesChange();
    setCompanyId(saved.id);
    if (addWatch && saved.ticker) await watchCompany(saved);
  };

  // A stock from the Trade Journal: open it, adding it as a company if needed.
  const handlePickJournalStock = async stock => {
    const existing = linkedCompany(stock);
    if (existing) {
      setCompanyId(existing.id);
      return;
    }
    const symbol = journalSymbol(live, stock);
    const exchange =
      stock.market === 'IN' ? (symbol.endsWith('.BO') ? 'BSE' : 'NSE') : stock.market || '';
    const tradeSector = (trades || []).find(
      t => String(t.ticker || '').toUpperCase() === stock.ticker && t.sector
    )?.sector;
    try {
      const saved = await saveCompany({
        name: stock.name || stock.ticker,
        ticker: symbol,
        exchange,
        sector: sectorOf(tradeSector),
      });
      await onCompaniesChange();
      setCompanyId(saved.id);
    } catch (e) {
      setMsg({ type: 'danger', text: `Could not add ${stock.ticker}: ${e.message || e}` });
    }
  };

  const sorted = useMemo(
    () => [...companies].sort((a, b) => String(a.name).localeCompare(String(b.name))),
    [companies]
  );

  return (
    <div className="ca-wrap">
      <div className="stk-card">
        <div className="ca-toolbar">
          <div className="ca-field ca-company">
            <label className="stk-label" htmlFor="ca-company">
              Company
            </label>
            <select
              id="ca-company"
              className="form-select stk-company-select"
              value={companyId}
              onChange={e => {
                const v = e.target.value;
                setMsg(null);
                if (v.startsWith('journal:')) {
                  const st = journalStocks.find(x => `journal:${x.key}` === v);
                  if (st) handlePickJournalStock(st);
                } else {
                  setCompanyId(v);
                }
              }}
            >
              <option value="">Select a company…</option>
              {sorted.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.ticker ? ` (${c.ticker})` : ''} · {sectorOf(c.sector)}
                </option>
              ))}
              {unlinkedStocks.length > 0 && (
                <optgroup label="From the Trade Journal">
                  {unlinkedStocks.map(st => (
                    <option key={st.key} value={`journal:${st.key}`}>
                      {st.name ? `${st.name} (${st.ticker})` : st.ticker}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
          {company && (
            <div className="ca-field ca-sector">
              <label className="stk-label" htmlFor="ca-sector">
                Sector
              </label>
              <SectorSelect
                id="ca-sector"
                size="md"
                value={company.sector}
                onChange={changeSector}
              />
            </div>
          )}
          <div className="ca-actions">
            <button type="button" className="btn stk-btn-ghost" onClick={() => setShowAdd(s => !s)}>
              <i className="bi bi-plus-lg me-1" />
              Add company
            </button>
          </div>
        </div>

        {showAdd && (
          <div className="ca-panel">
            <div className="position-relative mb-2">
              <label className="form-label small">Search company or ticker (India &amp; US)</label>
              <input
                className="form-control form-control-sm"
                placeholder="e.g. Reliance, INFY, Apple, AAPL…"
                value={search}
                onChange={e => setSearch(e.target.value)}
                autoComplete="off"
              />
              {(searching || results.length > 0) && (
                <div className="stk-search-menu">
                  {searching && <div className="stk-search-item text-muted">Searching…</div>}
                  {!searching &&
                    results.map(r => (
                      <button
                        type="button"
                        key={`${r.symbol}-${r.exchange}`}
                        className="stk-search-item"
                        onClick={() => {
                          setNewCompany(nc => ({
                            ...nc,
                            name: r.name,
                            ticker: r.symbol,
                            exchange: r.exchange || nc.exchange,
                          }));
                          setSearch('');
                          setResults([]);
                        }}
                      >
                        <span className="fw-semibold">{r.symbol}</span>
                        <span className="text-muted"> · {r.name}</span>
                        {r.exchange && <span className="stk-ex-badge">{r.exchange}</span>}
                      </button>
                    ))}
                </div>
              )}
            </div>
            <div className="row g-2 align-items-end">
              <div className="col-md-4">
                <label className="form-label small">Name</label>
                <input
                  className="form-control form-control-sm"
                  value={newCompany.name}
                  onChange={e => setNewCompany({ ...newCompany, name: e.target.value })}
                />
              </div>
              <div className="col-md-2">
                <label className="form-label small">Ticker</label>
                <input
                  className="form-control form-control-sm"
                  value={newCompany.ticker}
                  onChange={e =>
                    setNewCompany({ ...newCompany, ticker: e.target.value.toUpperCase() })
                  }
                />
              </div>
              <div className="col-md-3">
                <label className="form-label small">Sector</label>
                <SectorSelect
                  value={newCompany.sector}
                  onChange={sector => setNewCompany({ ...newCompany, sector })}
                />
              </div>
              <div className="col-md-1">
                <label className="form-label small">Exchange</label>
                <input
                  className="form-control form-control-sm"
                  value={newCompany.exchange}
                  onChange={e => setNewCompany({ ...newCompany, exchange: e.target.value })}
                />
              </div>
              <div className="col-md-2">
                <button
                  type="button"
                  className="btn btn-sm stk-btn w-100"
                  onClick={handleAddCompany}
                >
                  Save
                </button>
              </div>
            </div>
            <div className="form-check mt-2 mb-0">
              <input
                id="stk-add-watch"
                type="checkbox"
                className="form-check-input"
                checked={addWatch}
                onChange={e => setAddWatch(e.target.checked)}
              />
              <label className="form-check-label small" htmlFor="stk-add-watch">
                Add to watchlist at today&apos;s price (1 share)
              </label>
            </div>
          </div>
        )}

        {company && (
          <div className="ca-quote">
            <div>
              <span className="text-muted small">Latest price</span>
              <strong>{quote ? money(quote.price, quote.currency) : '—'}</strong>
              {quote?.changePct != null && (
                <span className={`ltp-pnl ${quote.changePct >= 0 ? 'up' : 'down'}`}>
                  {quote.changePct >= 0 ? '+' : '−'}
                  {Math.abs(quote.changePct).toFixed(2)}% today
                </span>
              )}
            </div>
            {watch ? (
              <div className="small">
                <i className="bi bi-eye me-1" />
                Watchlist since <strong>{watch.addedDay}</strong> at{' '}
                <strong>{money(watch.price, watch.currency)}</strong>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-sm stk-btn-ghost"
                disabled={watching || !company.ticker || !user}
                onClick={() => watchCompany(company)}
              >
                <i className="bi bi-eye me-1" />
                {watching ? 'Adding…' : "Add to watchlist at today's price"}
              </button>
            )}
          </div>
        )}
        {msg && <div className={`alert alert-${msg.type} py-2 mt-3 mb-0`}>{msg.text}</div>}
      </div>

      {!company ? (
        <div className="stk-card stk-empty">
          <i className="bi bi-building" />
          <div>
            <strong>Pick a company</strong>
            <p>Choose one from the dropdown to see its logs and add your own.</p>
          </div>
        </div>
      ) : (
        <div className="stk-card">
          <div className="stk-card-head">
            <div>
              <h6 className="stk-card-title">Logs · {company.name}</h6>
              <p className="stk-card-sub">
                Notes, news and views about this company — posted under your alias.
              </p>
            </div>
          </div>
          {user ? (
            <div className="ca-log-form">
              <textarea
                className="form-control"
                rows={3}
                maxLength={2000}
                placeholder={`What's new with ${company.name}? Results, news, why you're watching it…`}
                value={logText}
                onChange={e => setLogText(e.target.value)}
              />
              <button
                type="button"
                className="btn stk-btn"
                disabled={posting || !logText.trim()}
                onClick={postLog}
              >
                <i className="bi bi-send me-1" />
                {posting ? 'Adding…' : 'Add log'}
              </button>
            </div>
          ) : (
            <p className="text-muted small">Log in to add logs.</p>
          )}
          <LtpBar live={live} canRefresh />
          <CompanyTimeline
            company={company}
            trades={companyTrades}
            watch={watch}
            quote={quote}
            logs={logs}
            myAliasId={myAliasId}
            onDeleteLog={removeLog}
          />
        </div>
      )}
    </div>
  );
};

CompanyAnalysis.propTypes = {
  companies: PropTypes.array.isRequired,
  onCompaniesChange: PropTypes.func.isRequired,
};

export default CompanyAnalysis;
