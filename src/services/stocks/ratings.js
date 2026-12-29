/**
 * Anddhen rating — a 0–10 score for a stock from its fundamentals.
 *
 * The stockRatings Cloud Function stores each stock's growth and ratios
 * (fetched from Yahoo at most weekly). Here they are scored against the rule
 * saved on each Parameter, so editing a threshold applies at once:
 *   ratingBasis   'yoy'     year-on-year growth, %       (higher is better)
 *                 'level'   the value itself              (parameter direction)
 *                 'xProfit' times yearly net profit       (lower is better)
 *   ratingTarget  meets it → 1 point
 *   ratingOkay    meets only this → ½ point
 * Rating = points ÷ parameters with data × 10. Debt checks are skipped for
 * banks & finance (debt is their raw material). Not investment advice.
 */
import { useEffect, useState } from 'react';
import { callFunction } from 'src/services/connector/functions';

// Which stored metric each built-in parameter reads.
export const METRIC_FOR = {
  revenue: 'revenueYoY',
  netProfit: 'netProfitYoY',
  debt: 'debtToProfit',
  totalAssets: 'assetsYoY',
  roe: 'roe',
  eps: 'epsYoY',
  peRatio: 'pe',
  debtToEquity: 'de',
};

// Starting rules (also written to the Parameters; edit them there).
export const DEFAULT_RULES = {
  revenue: {
    ratingBasis: 'yoy',
    ratingTarget: 10,
    ratingOkay: 5,
    ratingNote:
      '≥ +10–15% YoY. Company size changes the ₹ Cr / $ figure, so look at the yearly growth rate.',
  },
  netProfit: {
    ratingBasis: 'yoy',
    ratingTarget: 12,
    ratingOkay: 6,
    ratingNote: '≥ +12–15% YoY. Profit should grow faster than revenue, or at least as fast.',
  },
  debt: {
    ratingBasis: 'xProfit',
    ratingTarget: 2,
    ratingOkay: 3,
    ratingNote:
      '≤ 2× net profit. Debt should be falling; this is safer than a fixed ₹ Cr / $ number.',
  },
  totalAssets: {
    ratingBasis: 'yoy',
    ratingTarget: 8,
    ratingOkay: 4,
    ratingNote: '≥ +8–10% YoY. Assets should grow steadily without much new debt.',
  },
  roe: {
    ratingBasis: 'level',
    ratingTarget: 15,
    ratingOkay: 10,
    ratingNote: '≥ 15%. A good return on the money invested; 20%+ is excellent.',
  },
  eps: {
    ratingBasis: 'yoy',
    ratingTarget: 10,
    ratingOkay: 5,
    ratingNote: '≥ +10–15% YoY. Steady yearly growth matters more than the raw ₹ / $ value.',
  },
  peRatio: {
    ratingBasis: 'level',
    ratingTarget: 25,
    ratingOkay: 35,
    ratingNote:
      '≤ 25×. Standard for India and value stocks; 30–35× is okay for high-growth US tech.',
  },
  debtToEquity: {
    ratingBasis: 'level',
    ratingTarget: 0.5,
    ratingOkay: 1,
    ratingNote: '≤ 0.5× is safe, up to 1.0× is okay. Ignored for banks.',
  },
};

const BANK_SKIP = new Set(['debt', 'debtToEquity']);
const isBank = sector => /bank|financ/i.test(String(sector || ''));
const isEtf = sector => /etf|fund/i.test(String(sector || ''));
const numOr = (v, d) => (v === '' || v == null || Number.isNaN(Number(v)) ? d : Number(v));

/** A parameter's rating rule (its own fields, else the built-in default), or null. */
export function ruleFor(p) {
  const d = DEFAULT_RULES[p.key] || {};
  const basis = p.ratingBasis || d.ratingBasis;
  const target = numOr(p.ratingTarget, d.ratingTarget);
  if (!basis || target == null || !METRIC_FOR[p.key]) return null;
  const higher = basis === 'yoy' ? true : basis === 'xProfit' ? false : !!p.higherIsBetter;
  return {
    basis,
    target,
    okay: numOr(p.ratingOkay, d.ratingOkay ?? null),
    note: p.ratingNote ?? d.ratingNote ?? '',
    higher,
  };
}

const fmtNum = v =>
  Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : (Math.round(v * 100) / 100).toString();

function formatRuleBound(p, rule, op, n) {
  if (rule.basis === 'yoy') return `${op} ${n >= 0 ? '+' : ''}${fmtNum(n)}% YoY`;
  if (rule.basis === 'xProfit') return `${op} ${fmtNum(n)}× net profit`;
  const unit = p.unit === '%' ? '%' : p.unit === 'x' ? '×' : p.unit ? ` ${p.unit}` : '';
  return `${op} ${fmtNum(n)}${unit}`;
}

/** "≥ +10% YoY", "≤ 2× net profit", "≥ 15%". */
export function ruleText(p, rule, v) {
  const op = rule.higher ? '≥' : '≤';
  return formatRuleBound(p, rule, op, v ?? rule.target);
}

/** "< +5% YoY", "> 3× net profit", "< 10%". */
export function badRuleText(p, rule) {
  const op = rule.higher ? '<' : '>';
  return formatRuleBound(p, rule, op, rule.okay ?? rule.target);
}

const BASIS_LABEL = {
  TTM: '12 months vs prior 12',
  quarter: 'vs same quarter last year',
  year: 'FY vs previous FY',
};

/** "+12.4% YoY", "1.8× profit", "18.2%". */
export function valueText(p, rule, m) {
  if (!m) return '—';
  if (rule.basis === 'yoy') return `${m.value >= 0 ? '+' : '−'}${fmtNum(Math.abs(m.value))}% YoY`;
  if (rule.basis === 'xProfit')
    return m.value >= 999 ? 'loss-making' : `${fmtNum(m.value)}× profit`;
  const unit = p.unit === '%' ? '%' : p.unit === 'x' ? '×' : p.unit ? ` ${p.unit}` : '';
  return `${fmtNum(m.value)}${unit}`;
}

/**
 * Score one stock. Returns { score (0–10, or null with too little data),
 * points, counted, checks: [{ param, rule, metric, status, points, why }],
 * reason (human-readable explanation when score is null) }.
 */
export function rateStock(metrics, parameters, sector) {
  const bank = isBank(sector);
  const checks = [];
  let points = 0;
  let counted = 0;
  (parameters || []).forEach(p => {
    const rule = ruleFor(p);
    if (!rule) return;
    const metric = metrics ? metrics[METRIC_FOR[p.key]] || null : null;
    if (bank && BANK_SKIP.has(p.key)) {
      checks.push({
        param: p,
        rule,
        metric,
        status: 'skip',
        points: null,
        why: 'Ignored for banks & finance',
      });
      return;
    }
    if (!metric || metric.value == null) {
      const naWhy = p.key === 'peRatio' && metrics?.peReason ? metrics.peReason : 'No data yet';
      checks.push({ param: p, rule, metric: null, status: 'na', points: null, why: naWhy });
      return;
    }
    const v = metric.value;
    const meets = t => t != null && (rule.higher ? v >= t : v <= t);
    let status = 'bad';
    let pts = 0;
    if (meets(rule.target)) {
      status = 'good';
      pts = 1;
    } else if (meets(rule.okay)) {
      status = 'okay';
      pts = 0.5;
    }
    points += pts;
    counted += 1;
    checks.push({
      param: p,
      rule,
      metric,
      status,
      points: pts,
      why: metric.basis ? BASIS_LABEL[metric.basis] : '',
    });
  });
  // Too little data to be fair: no score.
  const score = counted >= 4 ? Math.round((points / counted) * 100) / 10 : null;
  let reason = null;
  if (score == null) {
    if (isEtf(sector)) {
      reason = "ETF / fund — company financial statements don't apply.";
    } else if (metrics?.reason?.text) {
      reason = metrics.reason.text;
    } else if (!metrics) {
      reason = 'No Yahoo Finance data loaded for this ticker yet.';
    } else if (counted > 0) {
      reason = `Only ${counted} of ${checks.length} parameters available on Yahoo Finance (needs at least 4).`;
    } else {
      reason = 'Yahoo Finance has no financial statements for this stock yet.';
    }
  }
  return { score, points, counted, checks, reason };
}

/** 'good' (≥ 7), 'okay' (≥ 4) or 'bad'. */
export const ratingClass = s => (s == null ? '' : s >= 7 ? 'good' : s >= 4 ? 'okay' : 'bad');

// ---- Data: one shared load per page, refreshed in batches by the server ----
let latest = null;
let inflight = null;
const listeners = new Set();
const emit = d => {
  latest = d;
  listeners.forEach(fn => fn(d));
};

async function loadAll() {
  // The server refreshes up to ~24 stale stocks per call; keep calling while
  // more are pending (or another call holds the lock), with a cap.
  let data = null;
  for (let i = 0; i < 8; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    data = await callFunction('stockRatings', {});
    emit({ ratings: data.ratings || {}, pending: data.pending || 0 });
    if (!data.pending && !data.busy) break;
    // eslint-disable-next-line no-await-in-loop
    if (data.busy) await new Promise(r => setTimeout(r, 15000));
  }
  return latest;
}

/** { ratings: { [symbol]: metrics }, pending, loading } */
export function useRatings() {
  const [data, setData] = useState(latest || { ratings: {}, pending: 0 });
  const [loading, setLoading] = useState(!latest);
  useEffect(() => {
    let alive = true;
    const fn = d => alive && setData(d);
    listeners.add(fn);
    if (!latest && !inflight) inflight = loadAll().finally(() => (inflight = null));
    (inflight || Promise.resolve(latest)).catch(() => {}).finally(() => alive && setLoading(false));
    return () => {
      alive = false;
      listeners.delete(fn);
    };
  }, []);
  return { ...data, loading };
}
