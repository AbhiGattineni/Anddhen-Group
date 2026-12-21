/**
 * Benjamin Graham valuation formulas and on-demand daily data loader.
 *
 * Two classic formulas, each paired with today's live price (LTP) to compute
 * Margin of Safety and Upside / Downside:
 *   1. Graham Number (defensive ceiling):
 *        √(22.5 × EPS × BVPS)
 *   2. Revised Intrinsic Value Formula (1974, bond-yield adjusted):
 *        EPS × (8.5 + 2g) × 4.4 ÷ Y
 *      where g = expected 5Y annual EPS growth (%) and Y = current AAA
 *      corporate bond yield (%) for the stock's market (India / US).
 *
 * The `stockGraham` Cloud Function fetches EPS, BVPS, growth rate and bond
 * yield on demand and caches them per IST calendar day. Not investment advice.
 */
import { useCallback, useEffect, useState } from 'react';
import { callFunction } from 'src/services/connector/functions';

const CURRENCY_SYM = { INR: '₹', USD: '$', GBP: '£', EUR: '€', JPY: '¥' };

const toNum = v => {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const round1 = v => Math.round(v * 10) / 10;
const round2 = v => Math.round(v * 100) / 100;

/** Format a monetary value using currency symbol when known, e.g. "₹1,245.50". */
export function formatGrahamMoney(value, currency) {
  const n = toNum(value);
  if (n == null) return '—';
  const cur = String(currency || '').toUpperCase();
  const sym = CURRENCY_SYM[cur];
  const abs = Math.abs(n).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const sign = n < 0 ? '−' : '';
  if (sym) return `${sign}${sym}${abs}`;
  return `${sign}${cur ? `${cur} ` : ''}${abs}`;
}

/** Graham Number: √(22.5 × EPS × BVPS). Requires positive EPS and BVPS. */
export function calcGrahamNumber(eps, bvps) {
  const e = toNum(eps);
  const b = toNum(bvps);
  if (e == null && b == null) {
    return { value: null, reason: 'Needs EPS and Book Value per share' };
  }
  if (e == null) return { value: null, reason: 'Needs TTM EPS' };
  if (b == null) return { value: null, reason: 'Needs Book Value per share' };
  if (e <= 0) return { value: null, reason: 'Requires positive EPS (loss-making)' };
  if (b <= 0) return { value: null, reason: 'Requires positive Book Value per share' };
  return { value: round2(Math.sqrt(22.5 * e * b)), reason: null };
}

/** Revised Benjamin Graham Intrinsic Value (1974): EPS × (8.5 + 2g) × 4.4 ÷ Y. */
export function calcGrahamIntrinsic(eps, growthPct, bondYieldPct) {
  const e = toNum(eps);
  const g = toNum(growthPct);
  const y = toNum(bondYieldPct);
  if (e == null) return { value: null, reason: 'Needs TTM EPS' };
  if (e <= 0) return { value: null, reason: 'Requires positive EPS (loss-making)' };
  if (g == null) return { value: null, reason: 'Needs expected annual growth rate (g)' };
  if (y == null || y <= 0) return { value: null, reason: 'Requires positive AAA bond yield (Y)' };
  const mult = 8.5 + 2 * g;
  if (mult <= 0) return { value: null, reason: 'Growth rate too negative (8.5 + 2g ≤ 0)' };
  return { value: round2((e * mult * 4.4) / y), reason: null };
}

/** Compare an intrinsic value to today's live price (LTP). */
export function compareToPrice(intrinsicValue, price) {
  const v = toNum(intrinsicValue);
  const p = toNum(price);
  if (v == null || v <= 0 || p == null || p <= 0) return null;
  const marginOfSafetyPct = round1(((v - p) / v) * 100);
  const upsidePct = round1(((v - p) / p) * 100);
  let verdict = 'overvalued';
  let label = 'Overvalued';
  if (marginOfSafetyPct >= 20) {
    verdict = 'undervalued';
    label = 'Undervalued';
  } else if (marginOfSafetyPct >= -10) {
    verdict = 'fair';
    label = 'Near fair value';
  }
  return { marginOfSafetyPct, upsidePct, verdict, label };
}

/** Evaluate both Benjamin Graham formulas and their comparisons vs LTP. */
export function evaluateGraham({ eps, bvps, growthPct, bondYieldPct, price }) {
  const grahamNumber = calcGrahamNumber(eps, bvps);
  const intrinsicValue = calcGrahamIntrinsic(eps, growthPct, bondYieldPct);
  return {
    grahamNumber: {
      ...grahamNumber,
      vsPrice: compareToPrice(grahamNumber.value, price),
    },
    intrinsicValue: {
      ...intrinsicValue,
      vsPrice: compareToPrice(intrinsicValue.value, price),
    },
  };
}

// ---- Per-symbol session cache for daily Graham inputs ----
const cache = new Map();
const inflight = new Map();

function fetchSymbol(symbol, force) {
  const key = String(symbol || '')
    .trim()
    .toUpperCase();
  if (!key) return Promise.resolve(null);
  if (!force && cache.has(key)) return Promise.resolve(cache.get(key));
  if (!force && inflight.has(key)) return inflight.get(key);
  const p = callFunction('stockGraham', force ? { symbol: key, force: true } : { symbol: key })
    .then(d => {
      cache.set(key, d);
      return d;
    })
    .finally(() => {
      inflight.delete(key);
    });
  if (!force) inflight.set(key, p);
  return p;
}

/** Load today's Benjamin Graham inputs for a single symbol on demand. */
export function useGrahamData(symbol) {
  const key = String(symbol || '')
    .trim()
    .toUpperCase();
  const [data, setData] = useState(() => (key ? cache.get(key) || null : null));
  const [loading, setLoading] = useState(() => Boolean(key && !cache.has(key)));
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setError('');
    if (!key) {
      setData(null);
      setLoading(false);
      return undefined;
    }
    const existing = cache.get(key);
    if (existing) {
      setData(existing);
      setLoading(false);
      return undefined;
    }
    setData(null);
    setLoading(true);
    fetchSymbol(key, false)
      .then(d => {
        if (alive) setData(d);
      })
      .catch(() => {
        if (alive) setError('Could not load Benjamin Graham data right now.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [key]);

  const refresh = useCallback(async () => {
    if (!key) return;
    setLoading(true);
    setError('');
    try {
      const d = await fetchSymbol(key, true);
      setData(d);
    } catch (e) {
      setError(
        e?.code === 'functions/unauthenticated'
          ? 'Log in to refresh Graham numbers.'
          : 'Could not refresh Graham numbers right now.'
      );
    } finally {
      setLoading(false);
    }
  }, [key]);

  return { data, loading, error, refresh };
}
