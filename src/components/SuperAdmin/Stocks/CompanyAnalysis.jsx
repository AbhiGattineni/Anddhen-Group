import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import PropTypes from 'prop-types';
import {
  listCompanySnapshots,
  saveSnapshot,
  saveCompany,
  suggestSign,
} from 'src/services/stocks/stocks';
import { recommend, levelFor } from 'src/services/stocks/recommend';
import Recommendation from './Recommendation';
import { callFunction } from 'src/services/connector/functions';
import { useLivePrices, priceForCompany } from 'src/services/stocks/livePrices';
import LtpBar from './LtpBar';
import BulkWatchlist from './BulkWatchlist';
import { subscribeTrades } from 'src/services/stocks/tradeJournal';
import { subscribeWatchlist, addToWatchlist } from 'src/services/stocks/watchlist';
import { useAuth } from 'src/hooks/useAuth';
import {
  CompanyTimeline,
  buildJournalStocks,
  journalSymbol,
  companyMatchesStock,
} from './JournalStocks';

const SIGN_CYCLE = { '': '+', '+': '-', '-': '' };

function Sign({ value, onCycle }) {
  const cls = value === '+' ? 'pos' : value === '-' ? 'neg' : '';
  return (
    <button type="button" className={`stk-sign ${cls}`} onClick={onCycle} title="Toggle +/-">
      {value || '±'}
    </button>
  );
}
Sign.propTypes = { value: PropTypes.string, onCycle: PropTypes.func };

const CompanyAnalysis = ({ parameters, companies, onCompaniesChange }) => {
  const [companyId, setCompanyId] = useState('');
  const [quarter, setQuarter] = useState('');
  const [values, setValues] = useState({}); // { key: { value, sign } }
  const [prevValues, setPrevValues] = useState({});
  const [prevQuarter, setPrevQuarter] = useState('');
  // Saved quarters for the selected company, newest first.
  const [history, setHistory] = useState([]);
  const autoSynced = useRef(new Set());
  const companiesRef = useRef(companies);
  companiesRef.current = companies;
  const [source, setSource] = useState('');
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);
  const [showAdd, setShowAdd] = useState(false);
  const [showBulk, setShowBulk] = useState(false);
  const [newCompany, setNewCompany] = useState({
    name: '',
    ticker: '',
    exchange: 'NSE',
    sector: '',
  });
  // Company/ticker typeahead (India + US) via the searchSymbols Cloud Function.
  const [search, setSearch] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState(null);

  const company = companies.find(c => c.id === companyId) || null;
  const live = useLivePrices();
  const quote = priceForCompany(live, company);

  // Every trade in the Trade Journal (all users) — drives the stock list,
  // the company picker and the selected company's timeline.
  const [trades, setTrades] = useState(null);
  useEffect(() => subscribeTrades(setTrades, () => setTrades([])), []);

  // Shared watchlist (companyId -> entry), and adding to it.
  const { user } = useAuth();
  const [watchlist, setWatchlist] = useState({});
  const [addWatch, setAddWatch] = useState(true);
  const [watching, setWatching] = useState(false);
  useEffect(() => subscribeWatchlist(setWatchlist, () => setWatchlist({})), []);
  const watch = company ? watchlist[company.id] || null : null;

  const watchCompany = async target => {
    if (!user || !target) return;
    setWatching(true);
    try {
      const w = await addToWatchlist(user.uid, target.id);
      setMsg({
        type: 'success',
        text: `${target.name} added to the watchlist at ${w.currency} ${Number(
          w.price
        ).toLocaleString(undefined, { maximumFractionDigits: 2 })} per share.`,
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

  // Debounced symbol search.
  useEffect(() => {
    const q = search.trim();
    if (q.length < 2) {
      setResults([]);
      return undefined;
    }
    setSearching(true);
    setSearchErr(null);
    const t = setTimeout(async () => {
      try {
        const res = await callFunction('searchSymbols', { query: q });
        setResults(res.results || []);
      } catch (e) {
        setResults([]);
        setSearchErr(
          'Search needs the searchSymbols Cloud Function deployed (no API key required). You can still add a company manually below.'
        );
      } finally {
        setSearching(false);
      }
    }, 450);
    return () => clearTimeout(t);
  }, [search]);

  const pickResult = r => {
    setNewCompany(nc => ({
      ...nc,
      name: r.name,
      ticker: r.symbol,
      exchange: r.exchange || nc.exchange,
    }));
    setSearch('');
    setResults([]);
  };

  // On company selection: load its saved quarters and open the latest one
  // (or the current quarter if nothing is saved yet).
  const loadHistory = useCallback(async id => {
    if (!id) {
      setHistory([]);
      return [];
    }
    setLoading(true);
    try {
      const list = await listCompanySnapshots(id);
      setHistory(list);
      return list;
    } catch (e) {
      setHistory([]);
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  // Pull the last reported quarters from Yahoo and save them, so the
  // health check and recommendation work without typing anything.
  // Quarters someone saved by hand are never overwritten.
  const syncFromYahoo = useCallback(
    async (target, saved, { silent } = {}) => {
      if (!target?.ticker || !parameters.length) return null;
      setFetching(true);
      if (!silent) setMsg(null);
      try {
        const res = await callFunction('stockMetrics', {
          ticker: target.ticker,
          parameters: parameters.map(p => ({ key: p.key, name: p.name, unit: p.unit })),
        });
        const manual = new Set(saved.filter(h => h.source === 'manual').map(h => h.quarter));
        let quarters = res.history || [];
        if (!quarters.length && Object.values(res.values || {}).some(v => v?.value != null)) {
          quarters = [{ quarter: currentQuarter(), values: res.values }];
        }
        const toSave = quarters.filter(h => !manual.has(h.quarter));
        await Promise.all(
          toSave.map(h =>
            saveSnapshot({
              companyId: target.id,
              companyName: target.name,
              sector: target.sector || res.sector || '',
              quarter: h.quarter,
              source: 'yahoo',
              values: h.values,
            })
          )
        );
        if (res.sector && !target.sector) {
          await saveCompany({ ...target, sector: res.sector });
          await onCompaniesChange();
        }
        if (!silent || !toSave.length) {
          setMsg({
            type: toSave.length ? 'info' : 'warning',
            text: toSave.length
              ? `Loaded ${toSave.length} reported quarter${toSave.length > 1 ? 's' : ''} from Yahoo Finance.`
              : res.note ||
                `Yahoo Finance has no results for ${target.ticker} yet — enter values by hand and save.`,
          });
        }
        return toSave.length;
      } catch (e) {
        setMsg({
          type: 'danger',
          text: `Could not fetch results for ${target.name}: ${e.message || e}`,
        });
        return null;
      } finally {
        setFetching(false);
      }
    },
    [parameters, onCompaniesChange]
  );

  useEffect(() => {
    let alive = true;
    loadHistory(companyId).then(async list => {
      if (!alive) return;
      setQuarter(list[0]?.quarter || (companyId ? currentQuarter() : ''));
      // Nothing (or one quarter) saved yet: fetch reported quarters once.
      const target = companiesRef.current.find(c => c.id === companyId);
      if (target?.ticker && list.length < 2 && !autoSynced.current.has(companyId)) {
        autoSynced.current.add(companyId);
        const n = await syncFromYahoo(target, list, { silent: true });
        if (n && alive) {
          const fresh = await loadHistory(companyId);
          if (alive) setQuarter(fresh[0]?.quarter || currentQuarter());
        }
      }
    });
    return () => {
      alive = false;
    };
  }, [companyId, loadHistory, syncFromYahoo]);

  // Values for the chosen quarter, and the previous quarter that has data.
  useEffect(() => {
    const snap = history.find(h => h.quarter === quarter);
    setValues(snap ? snap.values || {} : {});
    setSource(snap ? snap.source || '' : '');
    const prev = history.find(h => h.quarter < quarter);
    setPrevValues(prev ? prev.values || {} : {});
    setPrevQuarter(prev ? prev.quarter : '');
  }, [history, quarter]);

  const rec = useMemo(
    () => recommend(parameters, values, prevValues),
    [parameters, values, prevValues]
  );

  const setValue = (key, patch) =>
    setValues(v => ({ ...v, [key]: { value: '', sign: '', ...v[key], ...patch } }));

  const handleFetch = async () => {
    if (!company) return;
    const n = await syncFromYahoo(company, history);
    if (n) {
      const list = await loadHistory(company.id);
      setQuarter(list[0]?.quarter || quarter);
    }
  };

  const handleSave = async () => {
    if (!company || !quarter) {
      setMsg({ type: 'danger', text: 'Pick a company and enter a quarter first.' });
      return;
    }
    if (!/^\d{4}-Q[1-4]$/.test(quarter)) {
      setMsg({ type: 'danger', text: 'Quarter must look like 2025-Q1.' });
      return;
    }
    setSaving(true);
    setMsg(null);
    try {
      await saveSnapshot({
        companyId,
        companyName: company.name,
        sector: company.sector || '',
        quarter,
        source: source || 'manual',
        values,
      });
      setMsg({ type: 'success', text: `Saved ${company.name} — ${quarter}.` });
      await loadHistory(companyId);
    } catch (e) {
      setMsg({ type: 'danger', text: `Save failed: ${e.message || e}` });
    } finally {
      setSaving(false);
    }
  };

  const handleAddCompany = async () => {
    if (!newCompany.name.trim()) return;
    const saved = await saveCompany({ ...newCompany, name: newCompany.name.trim() });
    setShowAdd(false);
    setNewCompany({ name: '', ticker: '', exchange: 'NSE', sector: '' });
    await onCompaniesChange();
    setCompanyId(saved.id);
    if (addWatch && saved.ticker) await watchCompany(saved);
  };

  // A stock from the Trade Journal: open it, adding it as a company if needed.
  const handlePickJournalStock = async stock => {
    const symbol = journalSymbol(live, stock);
    const existing = linkedCompany(stock);
    if (existing) {
      setCompanyId(existing.id);
      return;
    }
    const exchange =
      stock.market === 'IN' ? (symbol.endsWith('.BO') ? 'BSE' : 'NSE') : stock.market || '';
    try {
      const saved = await saveCompany({
        name: stock.name || stock.ticker,
        ticker: symbol,
        exchange,
        sector: '',
      });
      await onCompaniesChange();
      setCompanyId(saved.id);
      setMsg({ type: 'info', text: `Added ${stock.name || stock.ticker} from the Trade Journal.` });
    } catch (e) {
      setMsg({ type: 'danger', text: `Could not add ${stock.ticker}: ${e.message || e}` });
    }
  };

  return (
    <div className="ca-wrap">
      <div className="stk-card">
        {/* Toolbar */}
        <div className="ca-toolbar">
          <div className="ca-field ca-company">
            <label className="stk-label">Company</label>
            <select
              className="form-select stk-company-select"
              value={companyId}
              onChange={e => {
                const v = e.target.value;
                if (v.startsWith('journal:')) {
                  const st = journalStocks.find(x => `journal:${x.key}` === v);
                  if (st) handlePickJournalStock(st);
                } else {
                  setCompanyId(v);
                }
              }}
            >
              <option value="">Select a company…</option>
              {companies.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.sector ? ` · ${c.sector}` : ''}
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
          <div className="ca-field ca-quarter">
            <label className="stk-label">Quarter</label>
            <input
              className="form-control"
              list="ca-quarters"
              placeholder="e.g. 2025-Q1"
              value={quarter}
              onChange={e => setQuarter(e.target.value.toUpperCase())}
              disabled={!company}
            />
            <datalist id="ca-quarters">
              {history.map(h => (
                <option key={h.quarter} value={h.quarter} />
              ))}
            </datalist>
          </div>
          <div className="ca-actions">
            <button type="button" className="btn stk-btn-ghost" onClick={() => setShowAdd(s => !s)}>
              <i className="bi bi-plus-lg me-1" />
              Add
            </button>
            <button
              type="button"
              className="btn stk-btn-ghost"
              onClick={() => setShowBulk(b => !b)}
              disabled={!user}
              title="Paste many company names and add them all to the watchlist"
            >
              <i className="bi bi-list-check me-1" />
              Bulk add
            </button>
            <button
              type="button"
              className="btn stk-btn-ghost"
              disabled={!company || !parameters.length || fetching}
              onClick={handleFetch}
            >
              <i className="bi bi-cloud-download me-1" />
              {fetching ? 'Fetching…' : 'Fetch'}
            </button>
            <button
              type="button"
              className="btn stk-btn"
              disabled={!company || !quarter || saving}
              onClick={handleSave}
            >
              <i className="bi bi-check2 me-1" />
              {saving ? 'Saving…' : 'Save quarter'}
            </button>
          </div>
        </div>
        {company && history.length > 0 && (
          <div className="ca-quarter-chips">
            <span className="text-muted small me-1">Saved quarters:</span>
            {history.map(h => (
              <button
                type="button"
                key={h.quarter}
                className={`ca-qchip ${h.quarter === quarter ? 'active' : ''}`}
                onClick={() => setQuarter(h.quarter)}
              >
                {h.quarter}
              </button>
            ))}
          </div>
        )}

        {showBulk && user && (
          <BulkWatchlist
            user={user}
            companies={companies}
            watchlist={watchlist}
            onCompaniesChange={onCompaniesChange}
            onClose={() => setShowBulk(false)}
          />
        )}

        {showAdd && (
          <div className="ca-panel">
            {/* Typeahead search across India (NSE/BSE) + US (NYSE/NASDAQ) listings */}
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
                        onClick={() => pickResult(r)}
                      >
                        <span className="fw-semibold">{r.symbol}</span>
                        <span className="text-muted"> · {r.name}</span>
                        {r.exchange && <span className="stk-ex-badge">{r.exchange}</span>}
                      </button>
                    ))}
                </div>
              )}
            </div>
            {searchErr && <div className="alert alert-warning py-1 small mb-2">{searchErr}</div>}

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
              <div className="col-md-2">
                <label className="form-label small">Exchange</label>
                <input
                  className="form-control form-control-sm"
                  value={newCompany.exchange}
                  onChange={e => setNewCompany({ ...newCompany, exchange: e.target.value })}
                />
              </div>
              <div className="col-md-2">
                <label className="form-label small">Sector</label>
                <input
                  className="form-control form-control-sm"
                  value={newCompany.sector}
                  onChange={e => setNewCompany({ ...newCompany, sector: e.target.value })}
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
                Add to watchlist — records today&apos;s price as the buy price of 1 share (needs a
                ticker)
              </label>
            </div>
          </div>
        )}

        {msg && <div className={`alert alert-${msg.type} py-2 mt-3 mb-0`}>{msg.text}</div>}
      </div>

      {!company ? (
        <div className="stk-card stk-empty">
          <i className="bi bi-building" />
          <div>
            <strong>Pick a company</strong>
            <p>
              Choose one above (or a Trade Journal stock) to see its parameters, a recommendation
              and everyone&apos;s logs.
            </p>
          </div>
        </div>
      ) : (
        <>
          <div className="ca-grid">
            <Recommendation
              result={rec}
              company={company}
              quarter={quarter}
              prevQuarter={prevQuarter}
            />
            <div className="stk-card ca-side">
              <div className="stk-card-head">
                <h6 className="stk-card-title">Price &amp; watchlist</h6>
              </div>
              <LtpBar live={live} canRefresh />
              <div className="ltp-company">
                {quote ? (
                  <>
                    <span className="text-muted">{company.name} LTP</span>
                    <strong>
                      {quote.currency}{' '}
                      {quote.price.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    </strong>
                    {quote.changePct != null && (
                      <span className={`ltp-pnl ${quote.changePct >= 0 ? 'up' : 'down'}`}>
                        {quote.changePct >= 0 ? '+' : '−'}
                        {Math.abs(quote.changePct).toFixed(2)}% today
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-muted">
                    No LTP for {company.name} yet
                    {company.ticker ? ' — press Refresh LTP' : ' — add its ticker to get prices'}.
                  </span>
                )}
              </div>
              <div className="wl-strip">
                {watch ? (
                  <span>
                    <i className="bi bi-eye me-1" />
                    On watchlist since <strong>{fmtWatchDay(watch.addedDay)}</strong> at{' '}
                    <strong>
                      {watch.currency}{' '}
                      {Number(watch.price).toLocaleString(undefined, { maximumFractionDigits: 2 })}
                    </strong>{' '}
                    <span className="text-muted">by {watch.alias}</span>
                  </span>
                ) : (
                  <>
                    <span className="text-muted">Not on the watchlist yet.</span>
                    <button
                      type="button"
                      className="btn btn-sm stk-btn-ghost"
                      disabled={watching || !company.ticker}
                      title={company.ticker ? '' : 'Add a ticker to track its price'}
                      onClick={() => watchCompany(company)}
                    >
                      <i className="bi bi-eye me-1" />
                      {watching ? 'Adding…' : "Add to watchlist at today's price"}
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="stk-card">
            <div className="stk-card-head">
              <div>
                <h6 className="stk-card-title">Parameter health check</h6>
                <p className="stk-card-sub">
                  Values for {quarter || 'the quarter'}
                  {prevQuarter ? `, compared with ${prevQuarter}` : ''}. Edits update the
                  recommendation instantly — save to keep them.
                </p>
              </div>
              {loading && <span className="text-muted small">Loading…</span>}
            </div>
            {parameters.length === 0 ? (
              <p className="text-muted mb-0">
                No parameters yet — add some in the “Parameters” tab.
              </p>
            ) : (
              <div className="table-responsive">
                <table className="table stk-table align-middle mb-0">
                  <thead>
                    <tr>
                      <th>Parameter</th>
                      <th style={{ width: 170 }}>Value</th>
                      <th className="d-none d-md-table-cell">Previous</th>
                      <th style={{ width: 110 }}>Signal</th>
                      <th style={{ width: 90 }}>Your sign</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rec.rows.map(({ param: p, score }) => {
                      const cur = values[p.key] || { value: '', sign: '' };
                      const prev = prevValues[p.key]?.value;
                      const suggested = suggestSign(p, cur.value, prev);
                      const level = levelFor(p);
                      const sig =
                        score == null ? '' : score > 0.15 ? 'pos' : score < -0.15 ? 'neg' : 'flat';
                      return (
                        <tr key={p.key}>
                          <td>
                            <span className="fw-semibold">{p.name}</span>
                            {p.unit ? <span className="text-muted"> ({p.unit})</span> : null}
                            <i className="stk-info" data-tip={p.description || p.name}>
                              i
                            </i>
                            <div className="stk-dir">
                              {p.higherIsBetter ? 'higher is better' : 'lower is better'}
                              {level != null &&
                                ` · healthy ${p.higherIsBetter ? '≥' : '≤'} ${level}`}
                            </div>
                          </td>
                          <td>
                            <input
                              type="number"
                              className="form-control form-control-sm stk-value-input"
                              value={cur.value ?? ''}
                              onChange={e => setValue(p.key, { value: e.target.value })}
                              placeholder="—"
                            />
                          </td>
                          <td className="d-none d-md-table-cell text-muted">
                            {prev === '' || prev == null ? '—' : Number(prev).toLocaleString()}
                          </td>
                          <td>
                            {sig ? (
                              <span className={`stk-signal ${sig}`}>
                                <i
                                  className={`bi ${
                                    sig === 'pos'
                                      ? 'bi-arrow-up-right'
                                      : sig === 'neg'
                                        ? 'bi-arrow-down-right'
                                        : 'bi-arrow-right'
                                  }`}
                                />
                                {sig === 'pos' ? 'Good' : sig === 'neg' ? 'Weak' : 'Mixed'}
                              </span>
                            ) : (
                              <span className="text-muted small">—</span>
                            )}
                          </td>
                          <td>
                            <Sign
                              value={cur.sign || ''}
                              onCycle={() => setValue(p.key, { sign: SIGN_CYCLE[cur.sign || ''] })}
                            />
                            {suggested && suggested !== (cur.sign || '') && (
                              <button
                                type="button"
                                className="btn btn-link btn-sm p-0 ms-1"
                                title="Apply suggested sign (from last quarter change)"
                                onClick={() => setValue(p.key, { sign: suggested })}
                              >
                                {suggested === '+' ? '↑?' : '↓?'}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {source && <p className="stk-note mb-0 mt-2">Source of current values: {source}</p>}
              </div>
            )}
          </div>

          {/* Everything anyone logged about this company in the Trade Journal */}
          <div className="stk-card">
            <CompanyTimeline company={company} trades={companyTrades} watch={watch} quote={quote} />
          </div>
        </>
      )}
    </div>
  );
};

const fmtWatchDay = day =>
  day
    ? new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '';

// Current calendar quarter label, e.g. "2026-Q4".
function currentQuarter() {
  const d = new Date();
  return `${d.getFullYear()}-Q${Math.floor(d.getMonth() / 3) + 1}`;
}

CompanyAnalysis.propTypes = {
  parameters: PropTypes.array.isRequired,
  companies: PropTypes.array.isRequired,
  onCompaniesChange: PropTypes.func.isRequired,
};

export default CompanyAnalysis;
