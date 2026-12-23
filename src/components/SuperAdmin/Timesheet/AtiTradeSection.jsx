import React, { useEffect, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { cleanUrl } from 'src/services/stocks/tradeJournal';
import { searchCompaniesDbFirst } from 'src/services/stocks/companySearch';
import { SECTORS, OTHER, sectorOf } from 'src/services/stocks/sectors';

export const ATI_MARKETS = [
  { id: 'IN', label: 'India (NSE / BSE)', currency: 'INR' },
  { id: 'US', label: 'United States (NYSE / NASDAQ)', currency: 'USD' },
];

const MARKET_IDS = ['IN', 'US'];

export function createBlankAtiTrade(date = '') {
  return {
    side: 'buy',
    market: 'IN',
    ticker: '',
    companyName: '',
    price: '',
    quantity: '1',
    currency: 'INR',
    sector: OTHER,
    tradeDate: date || new Date().toISOString().slice(0, 10),
    description: '',
    sourceUrl: '',
    picked: false,
    fromDb: false,
  };
}

/** Validate an array of ATI trade drafts. Returns an error string or ''. */
export function validateAtiTrades(trades) {
  if (!Array.isArray(trades) || trades.length === 0) {
    return 'Add at least one ATI trade before submitting.';
  }
  for (let i = 0; i < trades.length; i += 1) {
    const t = trades[i];
    const label = trades.length > 1 ? `Trade #${i + 1}: ` : '';
    if (!String(t.ticker || '').trim() || !t.picked) {
      return `${label}Search and pick a stock from the dropdown list.`;
    }
    if (!(Number(t.price) > 0)) {
      return `${label}Enter a valid price per share.`;
    }
    if (!(Number(t.quantity) > 0)) {
      return `${label}Enter a valid quantity (greater than 0).`;
    }
    if (String(t.sourceUrl || '').trim() && !cleanUrl(t.sourceUrl)) {
      return `${label}Source link must be a valid http(s) URL.`;
    }
  }
  return '';
}

function CompanyPicker({ value, onChange, onPick, companies, label, placeholder, upper }) {
  const [results, setResults] = useState([]);
  const [source, setSource] = useState('db');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const typed = useRef(false);

  useEffect(() => {
    const q = value.trim();
    if (!typed.current || q.length < 1) {
      setResults([]);
      return undefined;
    }
    let alive = true;
    setLoading(true);
    const timer = setTimeout(() => {
      searchCompaniesDbFirst(q, { companies, markets: MARKET_IDS })
        .then(res => {
          if (!alive) return;
          setResults(res.results);
          setSource(res.source);
        })
        .catch(() => {
          if (alive) setResults([]);
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
    }, 220);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [value, companies]);

  const searchApiMore = () => {
    const q = value.trim();
    if (q.length < 2) return;
    setLoading(true);
    searchCompaniesDbFirst(q, { companies, markets: MARKET_IDS, forceApi: true })
      .then(res => {
        setResults(res.results);
        setSource(res.source);
      })
      .finally(() => setLoading(false));
  };

  const pick = item => {
    typed.current = false;
    setOpen(false);
    setResults([]);
    onPick(item);
  };

  const showMenu = open && value.trim().length > 0 && (loading || results.length > 0);
  return (
    <div className="ati-sym-wrap">
      <input
        type="text"
        className="form-control form-control-sm"
        value={value}
        onChange={e => {
          typed.current = true;
          setOpen(true);
          onChange(e.target.value);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={placeholder}
        style={upper ? { textTransform: 'uppercase' } : undefined}
        autoComplete="off"
        aria-label={label}
      />
      {showMenu && (
        <ul className="ati-sym-menu" role="listbox" aria-label={`${label} suggestions`}>
          {loading && results.length === 0 ? (
            <li className="ati-sym-empty">Searching DB &amp; market…</li>
          ) : (
            <>
              {results.map(r => (
                <li
                  key={`${r.market}:${r.symbol}`}
                  role="option"
                  aria-selected={false}
                  onMouseDown={e => {
                    e.preventDefault();
                    pick(r);
                  }}
                >
                  <span className="ati-sym-ticker">{r.ticker}</span>
                  <span className="ati-sym-name">{r.name}</span>
                  <span className="ati-sym-badges">
                    {r.fromDb && <span className="ati-db-badge">DB</span>}
                    <span className="ati-ex-badge">
                      {r.exchange || r.market} · {r.currency}
                    </span>
                  </span>
                </li>
              ))}
              {source === 'db' && value.trim().length >= 2 && (
                <li
                  className="ati-sym-more"
                  onMouseDown={e => {
                    e.preventDefault();
                    searchApiMore();
                  }}
                >
                  <i className="bi bi-search me-1" />
                  Not listed above? Search Yahoo Finance for &ldquo;{value.trim()}&rdquo;
                </li>
              )}
            </>
          )}
        </ul>
      )}
    </div>
  );
}

CompanyPicker.propTypes = {
  value: PropTypes.string.isRequired,
  onChange: PropTypes.func.isRequired,
  onPick: PropTypes.func.isRequired,
  companies: PropTypes.array,
  label: PropTypes.string.isRequired,
  placeholder: PropTypes.string,
  upper: PropTypes.bool,
};

/**
 * ATI trade logger embedded inside the Timesheet form when Subsidiary = ATI.
 * Mirrors the Stocks TradeForm options for India (NSE/BSE) & US (NYSE/NASDAQ),
 * searches saved DB companies first before falling back to Yahoo Finance API,
 * and allows logging multiple Buy/Sell trades in one submission.
 */
export default function AtiTradeSection({ trades, onChange, companies, defaultDate, error }) {
  const updateAt = (idx, patch) => {
    onChange(trades.map((t, i) => (i === idx ? { ...t, ...patch } : t)));
  };

  const addTrade = () => {
    onChange([...trades, createBlankAtiTrade(defaultDate)]);
  };

  const removeTrade = idx => {
    if (trades.length <= 1) return;
    onChange(trades.filter((_, i) => i !== idx));
  };

  const handlePick = (idx, item) => {
    const market = item.market === 'US' ? 'US' : 'IN';
    const currency = market === 'US' ? 'USD' : 'INR';
    updateAt(idx, {
      ticker: item.ticker,
      companyName: item.name || item.ticker,
      market,
      currency,
      sector: sectorOf(item.sector),
      picked: true,
      fromDb: !!item.fromDb,
    });
  };

  return (
    <div className="ati-section">
      <div className="ati-section-head">
        <div>
          <h6 className="ati-section-title mb-1">
            <i className="bi bi-graph-up-arrow me-2" />
            ATI Trade Logs (India &amp; US)
          </h6>
          <p className="ati-section-sub mb-0">
            Trades logged here automatically appear on the Stocks page under your Trade Journal
            alias — no need to log twice. Payout = 20% of profits after 15% tax.
          </p>
        </div>
        <button type="button" className="btn btn-sm btn-outline-primary" onClick={addTrade}>
          <i className="bi bi-plus-lg me-1" />
          Add another trade
        </button>
      </div>

      {error && <div className="alert alert-danger py-2 small mb-3">{error}</div>}

      {trades.map((t, idx) => {
        const qty = Number(t.quantity);
        const price = Number(t.price);
        const totalVal = qty > 0 && price > 0 ? qty * price : null;
        return (
          <div key={idx} className="ati-trade-card">
            <div className="ati-trade-card-head">
              <div className="d-flex align-items-center gap-2">
                <span className="ati-trade-num">Trade #{idx + 1}</span>
                <div className="btn-group btn-group-sm" role="group" aria-label="Buy or sell">
                  <button
                    type="button"
                    className={`btn ${t.side === 'buy' ? 'btn-success' : 'btn-outline-secondary'}`}
                    onClick={() => updateAt(idx, { side: 'buy' })}
                  >
                    Bought
                  </button>
                  <button
                    type="button"
                    className={`btn ${t.side === 'sell' ? 'btn-danger' : 'btn-outline-secondary'}`}
                    onClick={() => updateAt(idx, { side: 'sell' })}
                  >
                    Sold
                  </button>
                </div>
                {t.picked && (
                  <span className="ati-picked-pill">
                    <i className="bi bi-check-circle-fill me-1" />
                    {t.fromDb ? 'Matched in DB' : 'Fetched from Yahoo'}
                  </span>
                )}
              </div>
              {trades.length > 1 && (
                <button
                  type="button"
                  className="btn btn-sm btn-link text-danger p-0"
                  onClick={() => removeTrade(idx)}
                  aria-label={`Remove trade ${idx + 1}`}
                >
                  <i className="bi bi-trash me-1" />
                  Remove
                </button>
              )}
            </div>

            <div className="row g-2">
              <div className="col-md-4">
                <label className="form-label small fw-semibold mb-1">Market</label>
                <select
                  className="form-select form-select-sm"
                  value={t.market}
                  onChange={e => {
                    const m = ATI_MARKETS.find(x => x.id === e.target.value) || ATI_MARKETS[0];
                    updateAt(idx, { market: m.id, currency: m.currency });
                  }}
                >
                  {ATI_MARKETS.map(m => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-md-4">
                <label className="form-label small fw-semibold mb-1">
                  Company name (DB first, then API)
                </label>
                <CompanyPicker
                  value={t.companyName}
                  onChange={v => updateAt(idx, { companyName: v, picked: false })}
                  onPick={item => handlePick(idx, item)}
                  companies={companies}
                  label={`Trade ${idx + 1} company name`}
                  placeholder="e.g. Reliance, Apple, TCS…"
                />
              </div>
              <div className="col-md-4">
                <label className="form-label small fw-semibold mb-1">Ticker</label>
                <CompanyPicker
                  value={t.ticker}
                  onChange={v => updateAt(idx, { ticker: v.toUpperCase(), picked: false })}
                  onPick={item => handlePick(idx, item)}
                  companies={companies}
                  label={`Trade ${idx + 1} ticker`}
                  placeholder="e.g. RELIANCE, AAPL…"
                  upper
                />
              </div>

              <div className="col-sm-4 col-md-3">
                <label className="form-label small fw-semibold mb-1">
                  Price / share ({t.currency})
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  className="form-control form-control-sm"
                  placeholder="e.g. 1235.50"
                  value={t.price}
                  onChange={e => updateAt(idx, { price: e.target.value })}
                  aria-label={`Trade ${idx + 1} price`}
                />
              </div>
              <div className="col-sm-4 col-md-2">
                <label className="form-label small fw-semibold mb-1">Quantity</label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  className="form-control form-control-sm"
                  placeholder="1"
                  value={t.quantity}
                  onChange={e => updateAt(idx, { quantity: e.target.value })}
                  aria-label={`Trade ${idx + 1} quantity`}
                />
              </div>
              <div className="col-sm-4 col-md-2">
                <label className="form-label small fw-semibold mb-1">Trade Date</label>
                <input
                  type="date"
                  className="form-control form-control-sm"
                  value={t.tradeDate}
                  onChange={e => updateAt(idx, { tradeDate: e.target.value })}
                  aria-label={`Trade ${idx + 1} date`}
                />
              </div>
              <div className="col-sm-6 col-md-3">
                <label className="form-label small fw-semibold mb-1">Sector</label>
                <select
                  className="form-select form-select-sm"
                  value={sectorOf(t.sector)}
                  onChange={e => updateAt(idx, { sector: e.target.value })}
                  aria-label={`Trade ${idx + 1} sector`}
                >
                  {SECTORS.map(s => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-sm-6 col-md-2">
                <label className="form-label small fw-semibold mb-1">Total Value</label>
                <div className="ati-total-box tabular-nums">
                  {totalVal != null
                    ? `${t.currency} ${totalVal.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                    : '—'}
                </div>
              </div>

              <div className="col-md-7">
                <label className="form-label small fw-semibold mb-1">Reasoning / Trade notes</label>
                <input
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="Why did you enter or exit this trade?"
                  maxLength={500}
                  value={t.description}
                  onChange={e => updateAt(idx, { description: e.target.value })}
                  aria-label={`Trade ${idx + 1} notes`}
                />
              </div>
              <div className="col-md-5">
                <label className="form-label small fw-semibold mb-1">Source link (optional)</label>
                <input
                  type="url"
                  className="form-control form-control-sm"
                  placeholder="https://…"
                  maxLength={500}
                  value={t.sourceUrl}
                  onChange={e => updateAt(idx, { sourceUrl: e.target.value })}
                  aria-label={`Trade ${idx + 1} source link`}
                />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

AtiTradeSection.propTypes = {
  trades: PropTypes.arrayOf(PropTypes.object).isRequired,
  onChange: PropTypes.func.isRequired,
  companies: PropTypes.array,
  defaultDate: PropTypes.string,
  error: PropTypes.string,
};
