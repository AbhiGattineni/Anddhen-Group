import React, { useState, useEffect, useCallback, useMemo } from 'react';
import PropTypes from 'prop-types';
import { Modal } from 'react-bootstrap';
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
import { useRatings, rateStock } from 'src/services/stocks/ratings';
import { RatingBreakdown } from './Rating';
import GrahamPanel from './GrahamPanel';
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
 * Company Analysis, as a pop-up opened from a Performance row: the company's
 * sector, latest price, watchlist entry and logs, with everyone's trades,
 * notes and logs in one timeline. `target` is { companyId }, { journalKey }
 * (a Trade Journal stock that isn't a tracked company yet) or { add: true }.
 */
const CompanyAnalysis = ({
  target,
  onHide,
  companies,
  parameters = [],
  onCompaniesChange,
  canEdit,
}) => {
  const { user } = useAuth();
  const live = useLivePrices();
  const { ratings, loading: ratingsLoading } = useRatings();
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
  // A Trade Journal stock that isn't a tracked company yet.
  const journalStock =
    !company && target?.journalKey
      ? journalStocks.find(st => st.key === target.journalKey) || null
      : null;
  const companyTrades = useMemo(() => {
    if (!company && !journalStock) return [];
    const keys = new Set(
      company
        ? journalStocks
            .filter(st => companyMatchesStock(company, st, journalSymbol(live, st)))
            .map(st => st.key)
        : [journalStock.key]
    );
    return (trades || []).filter(t =>
      keys.has(
        `${t.market}:${String(t.ticker || '')
          .trim()
          .toUpperCase()}`
      )
    );
  }, [company, journalStock, journalStocks, trades, live]);

  // ---- Watchlist
  const [watching, setWatching] = useState(false);
  const watchCompany = async co => {
    if (!user || !co) return;
    setWatching(true);
    try {
      const w = await addToWatchlist(user.uid, co.id);
      setMsg({
        type: 'success',
        text: `${co.name} added to the watchlist at ${money(w.price, w.currency)} per share.`,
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

  // Open on whatever was clicked.
  useEffect(() => {
    setMsg(null);
    setLogText('');
    setShowAdd(!!target?.add);
    if (target?.companyId) setCompanyId(target.companyId);
    else if (target?.journalKey) {
      const st = journalStocks.find(x => x.key === target.journalKey);
      const linked = st && linkedCompany(st);
      setCompanyId(linked ? linked.id : '');
    } else setCompanyId('');
    // Only when a new row is opened, not on every price tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  const shownCompany =
    company ||
    (journalStock
      ? { name: journalStock.name || journalStock.ticker, ticker: journalStock.ticker }
      : null);

  // Anddhen rating for the open stock: every parameter, value, target and points.
  const ratingSymbol = company
    ? live.companyKeys?.[company.id] ||
      journalStocks
        .map(st => linkedCompany(st) === company && journalSymbol(live, st))
        .find(Boolean) ||
      null
    : journalStock
      ? journalSymbol(live, journalStock)
      : null;
  const ratingSector = company
    ? company.sector
    : companyTrades.map(t => t.sector).find(x => x && x !== OTHER) || null;
  const rating =
    shownCompany && parameters.length
      ? rateStock(ratingSymbol ? ratings[ratingSymbol] : null, parameters, ratingSector)
      : null;

  // Yahoo symbol for Benjamin Graham valuation (works even before stockPrices refreshes).
  const grahamSymbol = useMemo(() => {
    if (ratingSymbol) {
      if (!ratingSymbol.includes('.') && !ratingSymbol.includes('-')) {
        if (journalStock?.market === 'IN') return `${ratingSymbol}.NS`;
        const ex = String(company?.exchange || '').toUpperCase();
        if (ex === 'NSE') return `${ratingSymbol}.NS`;
        if (ex === 'BSE') return `${ratingSymbol}.BO`;
      }
      return ratingSymbol;
    }
    if (company?.ticker) {
      const t = String(company.ticker).trim().toUpperCase();
      if (!t) return null;
      if (t.includes('.')) return t;
      const ex = String(company.exchange || '').toUpperCase();
      if (ex === 'NSE') return `${t}.NS`;
      if (ex === 'BSE') return `${t}.BO`;
      return t;
    }
    if (journalStock?.ticker) {
      const t = String(journalStock.ticker).trim().toUpperCase();
      if (!t) return null;
      if (t.includes('.') || t.includes('-')) return t;
      return journalStock.market === 'IN' ? `${t}.NS` : t;
    }
    return null;
  }, [ratingSymbol, company, journalStock]);

  const activeQuote =
    quote ||
    (ratingSymbol ? live.prices?.[ratingSymbol] || null : null) ||
    (grahamSymbol ? live.prices?.[grahamSymbol] || null : null);

  const title = target?.add && !company ? 'Add company' : shownCompany?.name || 'Company';

  return (
    <Modal show={!!target} onHide={onHide} size="lg" centered scrollable className="stk-modal">
      <Modal.Header closeButton>
        <Modal.Title as="div" className="ca-modal-title">
          <i className="bi bi-building me-2" />
          <span>{title}</span>
          {shownCompany?.ticker && !(target?.add && !company) && (
            <span className="text-muted fw-normal ms-2 small">{shownCompany.ticker}</span>
          )}
        </Modal.Title>
      </Modal.Header>
      <Modal.Body className="stk-wrap ca-modal-body">
        {company && (
          <div className="ca-field ca-sector mb-3">
            <label className="stk-label" htmlFor="ca-sector">
              Sector
            </label>
            {canEdit ? (
              <SectorSelect id="ca-sector" value={company.sector} onChange={changeSector} />
            ) : (
              <div id="ca-sector" className="fw-semibold">
                {sectorOf(company.sector)}
              </div>
            )}
          </div>
        )}
        {canEdit && showAdd && (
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
        {canEdit && journalStock && !company && (
          <div className="ca-panel d-flex flex-wrap gap-2 align-items-center justify-content-between">
            <span className="small text-muted">
              Only in logged trades so far. Track it as a company to set its sector and add logs.
            </span>
            <button
              type="button"
              className="btn btn-sm stk-btn"
              disabled={!user}
              onClick={() => handlePickJournalStock(journalStock)}
            >
              <i className="bi bi-plus-lg me-1" />
              Track company
            </button>
          </div>
        )}
        {msg && <div className={`alert alert-${msg.type} py-2 mb-3`}>{msg.text}</div>}
        {rating && <RatingBreakdown result={rating} loading={ratingsLoading} />}
        {shownCompany && !(target?.add && !company) && (
          <GrahamPanel
            symbol={grahamSymbol}
            quote={activeQuote}
            fallbackCurrency={journalStock?.currency || ''}
            canRefresh={!!user}
          />
        )}
        {company && (
          <div className="ca-logs">
            <h6 className="stk-card-title mb-1">Logs</h6>
            <p className="stk-card-sub mb-2">
              Notes, news and views about this company — posted under your alias.
            </p>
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
          </div>
        )}
        {shownCompany && (
          <>
            <LtpBar live={live} canRefresh />
            <CompanyTimeline
              company={shownCompany}
              trades={companyTrades}
              watch={watch}
              quote={quote}
              logs={company ? logs : []}
              myAliasId={myAliasId}
              onDeleteLog={removeLog}
            />
          </>
        )}
      </Modal.Body>
    </Modal>
  );
};

CompanyAnalysis.propTypes = {
  target: PropTypes.shape({
    companyId: PropTypes.string,
    journalKey: PropTypes.string,
    add: PropTypes.bool,
  }),
  onHide: PropTypes.func.isRequired,
  canEdit: PropTypes.bool,
  companies: PropTypes.array.isRequired,
  parameters: PropTypes.array,
  onCompaniesChange: PropTypes.func.isRequired,
};

export default CompanyAnalysis;
