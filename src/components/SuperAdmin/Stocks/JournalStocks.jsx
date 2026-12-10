import React, { useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { Badge } from 'react-bootstrap';
import { getNotes, marketLabel, NOTE_KINDS, cleanUrl } from 'src/services/stocks/tradeJournal';
import { priceForTrade } from 'src/services/stocks/livePrices';

// ---------------------------------------------------------------- helpers

/** One entry per stock (market + ticker) logged in the Trade Journal by anyone. */
export function buildJournalStocks(trades) {
  const by = new Map();
  (trades || []).forEach(t => {
    const ticker = String(t.ticker || '')
      .trim()
      .toUpperCase();
    if (!ticker) return;
    const key = `${t.market}:${ticker}`;
    const s = by.get(key) || {
      key,
      ticker,
      market: t.market,
      currency: t.currency,
      name: '',
      buys: 0,
      sells: 0,
    };
    if (!s.name && t.companyName) s.name = t.companyName;
    if (t.side === 'buy') s.buys += 1;
    else s.sells += 1;
    by.set(key, s);
  });
  return [...by.values()].sort((a, b) => a.ticker.localeCompare(b.ticker));
}

/** Yahoo symbol the server resolved for this stock (falls back to the ticker). */
export const journalSymbol = (live, stock) => (live.tradeKeys || {})[stock.key] || stock.ticker;

const baseOf = t =>
  String(t || '')
    .toUpperCase()
    .split('.')[0];

/** Does a Company Analysis company refer to this Trade Journal stock? */
export function companyMatchesStock(company, stock, symbol) {
  const ct = String(company?.ticker || '').toUpperCase();
  if (!ct) return false;
  return ct === String(symbol).toUpperCase() || ct === stock.ticker || baseOf(ct) === stock.ticker;
}

// ---------------------------------------------------------------- chips

/**
 * Every stock anyone has logged in the Trade Journal, with its LTP. Clicking
 * one opens it in Company Analysis (adding it as a company if needed).
 */
export function JournalStocks({ stocks, loading, live, companies, activeId, onPick }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const shown = needle
    ? stocks.filter(
        s => s.ticker.toLowerCase().includes(needle) || s.name.toLowerCase().includes(needle)
      )
    : stocks;

  return (
    <div className="js-panel">
      <div className="js-head">
        <div>
          <span className="fw-semibold">Stocks in the Trade Journal</span>
          <span className="text-muted small ms-2">
            {loading ? 'loading…' : `${stocks.length} added by all users`}
          </span>
        </div>
        {stocks.length > 8 && (
          <input
            className="form-control form-control-sm js-search"
            placeholder="Filter"
            value={q}
            onChange={e => setQ(e.target.value)}
          />
        )}
      </div>
      {!loading && stocks.length === 0 ? (
        <div className="small text-muted">No trades logged yet.</div>
      ) : (
        <div className="js-list">
          {shown.map(s => {
            const quote = priceForTrade(live, s);
            const sym = journalSymbol(live, s);
            const linked = companies.find(c => companyMatchesStock(c, s, sym));
            const active = linked && linked.id === activeId;
            return (
              <button
                key={s.key}
                type="button"
                className={`js-chip${active ? ' on' : ''}`}
                onClick={() => onPick(s)}
                title={`${s.name || s.ticker} · ${marketLabel(s.market)} — open in Company Analysis`}
              >
                <span className="js-ticker">{s.ticker}</span>
                {s.name && <span className="js-name">{s.name}</span>}
                <span className="js-meta">
                  {quote ? (
                    <>
                      {quote.price.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                      {quote.changePct != null && (
                        <span className={quote.changePct >= 0 ? 'up' : 'down'}>
                          {' '}
                          {quote.changePct >= 0 ? '+' : '−'}
                          {Math.abs(quote.changePct).toFixed(2)}%
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-muted">no LTP</span>
                  )}
                  <span className="text-muted">
                    {' '}
                    · {s.buys}B/{s.sells}S
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

JournalStocks.propTypes = {
  stocks: PropTypes.array.isRequired,
  loading: PropTypes.bool,
  live: PropTypes.shape({ tradeKeys: PropTypes.object, prices: PropTypes.object }).isRequired,
  companies: PropTypes.array.isRequired,
  activeId: PropTypes.string,
  onPick: PropTypes.func.isRequired,
};

// ---------------------------------------------------------------- timeline

const toMs = v => {
  if (!v) return 0;
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (typeof v.seconds === 'number') return v.seconds * 1000;
  const n = new Date(v).getTime();
  return Number.isFinite(n) ? n : 0;
};

const fmtDay = ms =>
  ms
    ? new Date(ms).toLocaleDateString(undefined, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '';

function money(amount, currency) {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency,
      maximumFractionDigits: amount >= 1000 ? 0 : 2,
    }).format(amount);
  } catch (err) {
    return `${Number(amount).toLocaleString()} ${currency || ''}`.trim();
  }
}

/**
 * All Trade Journal activity for one company, from every user: each trade and
 * every timeline note on it, newest first. Authors show as their aliases.
 */
export function CompanyTimeline({
  company,
  trades,
  watch,
  quote,
  logs = [],
  myAliasId = null,
  onDeleteLog,
}) {
  const [notes, setNotes] = useState(null);
  const tradeIds = trades.map(t => t.id).join(',');

  useEffect(() => {
    let cancelled = false;
    setNotes(null);
    Promise.all(
      trades.map(t =>
        getNotes(t.id)
          .then(ns => ns.map(n => ({ ...n, trade: t })))
          .catch(() => [])
      )
    ).then(all => !cancelled && setNotes(all.flat()));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tradeIds]);

  const events = useMemo(() => {
    const list = trades.map(t => ({
      type: 'trade',
      id: `t-${t.id}`,
      at: toMs(t.tradeDate ? `${t.tradeDate}T12:00:00` : t.createdAt),
      t,
    }));
    (notes || []).forEach(n =>
      list.push({ type: 'note', id: `n-${n.trade.id}-${n.id}`, at: toMs(n.createdAt), n })
    );
    if (watch) list.push({ type: 'watch', id: 'watch', at: toMs(watch.addedAt), w: watch });
    logs.forEach(l =>
      list.push({ type: 'log', id: `l-${l.id}`, at: toMs(l.createdAt) || Date.now(), l })
    );
    return list.sort((a, b) => b.at - a.at);
  }, [trades, notes, watch, logs]);

  return (
    <div className="ct-panel">
      <div className="d-flex flex-wrap justify-content-between align-items-baseline gap-2 mb-2">
        <h6 className="mb-0">
          Timeline · {company.name}
          {company.ticker ? <span className="text-muted"> ({company.ticker})</span> : null}
        </h6>
        <span className="small text-muted">
          {logs.length} log{logs.length === 1 ? '' : 's'} · {trades.length} trade
          {trades.length === 1 ? '' : 's'}
          {notes ? ` · ${notes.length} note${notes.length === 1 ? '' : 's'}` : ' · loading notes…'}
        </span>
      </div>
      {events.length === 0 ? (
        <div className="small text-muted">
          No logs, trades or watchlist entry for this company yet.
        </div>
      ) : (
        <ol className="ct-list">
          {events.map(e =>
            e.type === 'log' ? (
              <li key={e.id} className="ct-item log">
                <div className="ct-when">{fmtDay(e.at)}</div>
                <div className="ct-body">
                  <span className="ct-log-badge">LOG</span>{' '}
                  <span className="text-muted small">by {e.l.alias || 'trader'}</span>
                  {onDeleteLog && myAliasId && e.l.aliasId === myAliasId && (
                    <button
                      type="button"
                      className="btn btn-link btn-sm p-0 ms-2 text-muted"
                      title="Delete your log"
                      onClick={() => onDeleteLog(e.l)}
                    >
                      <i className="bi bi-trash3" />
                    </button>
                  )}
                  <div className="ct-text">{e.l.text}</div>
                </div>
              </li>
            ) : e.type === 'watch' ? (
              <WatchItem key={e.id} w={e.w} at={e.at} quote={quote} />
            ) : e.type === 'trade' ? (
              <li key={e.id} className={`ct-item trade ${e.t.side}`}>
                <div className="ct-when">{fmtDay(e.at)}</div>
                <div className="ct-body">
                  <span className={`tj-side ${e.t.side}`}>
                    {e.t.side === 'buy' ? 'BUY' : 'SELL'}
                  </span>{' '}
                  <strong>
                    {Number(e.t.quantity).toLocaleString()} × {money(e.t.price, e.t.currency)}
                  </strong>{' '}
                  <span className="text-muted">
                    = {money(e.t.price * e.t.quantity, e.t.currency)} · by {e.t.alias || 'trader'}
                  </span>
                  {e.t.description && <div className="ct-text">{e.t.description}</div>}
                  {cleanUrl(e.t.sourceUrl) && (
                    <div className="small">
                      <a
                        href={cleanUrl(e.t.sourceUrl)}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                      >
                        Source
                      </a>
                    </div>
                  )}
                </div>
              </li>
            ) : (
              <li key={e.id} className="ct-item note">
                <div className="ct-when">{fmtDay(e.at)}</div>
                <div className="ct-body">
                  <Badge bg={(NOTE_KINDS[e.n.kind] || NOTE_KINDS.update).color}>
                    {(NOTE_KINDS[e.n.kind] || NOTE_KINDS.update).label}
                  </Badge>{' '}
                  <span className="text-muted small">
                    by {e.n.alias || 'trader'} · on their {e.n.trade.side} at{' '}
                    {money(e.n.trade.price, e.n.trade.currency)}
                    {e.n.up || e.n.down ? ` · score ${(e.n.up || 0) - (e.n.down || 0)}` : ''}
                  </span>
                  <div className="ct-text">{e.n.text}</div>
                </div>
              </li>
            )
          )}
        </ol>
      )}
    </div>
  );
}

CompanyTimeline.propTypes = {
  company: PropTypes.shape({ name: PropTypes.string, ticker: PropTypes.string }).isRequired,
  trades: PropTypes.array.isRequired,
  watch: PropTypes.object,
  quote: PropTypes.shape({ price: PropTypes.number, currency: PropTypes.string }),
  logs: PropTypes.array,
  myAliasId: PropTypes.string,
  onDeleteLog: PropTypes.func,
};

/** Watchlist entry: the day's price as 1 share bought, and the gain/loss since. */
function WatchItem({ w, at, quote }) {
  const comparable = quote && (!quote.currency || quote.currency === w.currency);
  const diff = comparable ? quote.price - w.price : null;
  const pct = comparable && w.price ? (diff / w.price) * 100 : null;
  const cls = diff > 0 ? 'up' : diff < 0 ? 'down' : '';
  const sign = n => (n > 0 ? '+' : n < 0 ? '−' : '');
  return (
    <li className="ct-item watch">
      <div className="ct-when">{fmtDay(at)}</div>
      <div className="ct-body">
        <span className="ct-watch-tag">
          <i className="bi bi-eye me-1" />
          WATCHLIST
        </span>{' '}
        <strong>Added at {money(w.price, w.currency)}</strong>{' '}
        <span className="text-muted">per share · by {w.alias || 'trader'}</span>
        <div className="ct-text">
          {comparable ? (
            <>
              Since then (1 share):{' '}
              <span className={`ltp-pnl ${cls}`}>
                {sign(diff)}
                {money(Math.abs(diff), w.currency)} ({sign(pct)}
                {Math.abs(pct).toFixed(2)}%)
              </span>{' '}
              <span className="text-muted">· LTP {money(quote.price, w.currency)}</span>
            </>
          ) : (
            <span className="text-muted">Current price not available yet.</span>
          )}
        </div>
      </div>
    </li>
  );
}

WatchItem.propTypes = {
  w: PropTypes.shape({
    price: PropTypes.number,
    currency: PropTypes.string,
    alias: PropTypes.string,
  }).isRequired,
  at: PropTypes.number.isRequired,
  quote: PropTypes.shape({ price: PropTypes.number, currency: PropTypes.string }),
};
