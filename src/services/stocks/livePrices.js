/**
 * Latest traded prices (LTP) for the Stocks card, from the stockPrices Cloud
 * Function. The server fetches from Yahoo at most once per morning (07:30 IST)
 * and evening (16:30 IST) window — and only when someone opens the page —
 * then serves the saved prices. `refresh()` forces a new fetch (signed-in).
 */
import { useCallback, useEffect, useState } from 'react';
import { callFunction } from 'src/services/connector/functions';

const EMPTY = { prices: {}, tradeKeys: {}, companyKeys: {}, missing: [], fetchedAt: null };

// One request per page load, shared by every component using the hook.
let inflight = null;
let latest = null;
const listeners = new Set();

function load(force) {
  if (!force && latest) return Promise.resolve(latest);
  if (!force && inflight) return inflight;
  const p = callFunction('stockPrices', force ? { force: true } : {}).then(d => {
    latest = { ...EMPTY, ...d };
    listeners.forEach(fn => fn(latest));
    return latest;
  });
  if (!force) inflight = p.finally(() => (inflight = null));
  return p;
}

export function useLivePrices() {
  const [data, setData] = useState(latest || EMPTY);
  const [loading, setLoading] = useState(!latest);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    const fn = d => alive && setData(d);
    listeners.add(fn);
    load(false)
      .then(fn)
      .catch(() => alive && setError('Live prices are unavailable right now.'))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
      listeners.delete(fn);
    };
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      await load(true);
    } catch (e) {
      setError(
        e?.code === 'functions/unauthenticated' ? 'Log in to refresh prices.' : 'Refresh failed.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  return { ...data, loading, error, refresh };
}

const pick = (data, symbol) => (symbol ? data.prices[symbol] || null : null);

/** Price entry for a Trade Journal trade, or null. */
export const priceForTrade = (data, t) =>
  pick(
    data,
    data.tradeKeys[
      `${t.market}:${String(t.ticker || '')
        .trim()
        .toUpperCase()}`
    ]
  );

/** Price entry for a Company Analysis company, or null. */
export const priceForCompany = (data, c) => pick(data, c && data.companyKeys[c.id]);

export function fmtAsOf(ms) {
  if (!ms) return 'not fetched yet';
  return new Date(ms).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}
