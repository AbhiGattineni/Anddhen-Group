/**
 * Rule-based recommendation for one company from the user's Parameters list.
 *
 * Each parameter with a value is scored from up to three signals:
 *  - your sign   (+ / − set in Company Analysis) — overrides the rest when set
 *  - trend       quarter-over-quarter change, read through `higherIsBetter`
 *  - level       vs the parameter's healthy level (`goodLevel`), if it has one
 *                (defaults below for the built-in parameters)
 * The parameter score is in [-1, 1]; the overall score is their average.
 * This is a screening aid built from your own data, not investment advice.
 */

// Healthy levels for the default parameters (used when the parameter doesn't
// set its own `goodLevel`). Direction comes from the parameter.
export const DEFAULT_LEVELS = {
  roe: 15, // %  — above is healthy
  debtToEquity: 1, // x — below is healthy
  peRatio: 25, // x — below is healthy
};

// Hard red flags regardless of direction.
const NEGATIVE_IS_BAD = new Set(['netProfit', 'eps']);

const num = v => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));

const fmt = (v, unit) => {
  const n = Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2);
  return `${Number(n).toLocaleString()}${unit ? ` ${unit}` : ''}`;
};

/** Healthy level for a parameter, or null. */
export const levelFor = p => {
  const own = num(p.goodLevel);
  if (own != null) return own;
  return DEFAULT_LEVELS[p.key] ?? null;
};

export function scoreParameter(p, cur, prev) {
  const value = num(cur?.value);
  if (value == null) return { param: p, value: null, score: null, notes: [] };
  const notes = [];
  let trend = 0;
  let level = 0;

  const before = num(prev?.value);
  if (before != null && before !== value) {
    const up = value > before;
    const good = p.higherIsBetter ? up : !up;
    trend = good ? 1 : -1;
    const pct = before !== 0 ? ((value - before) / Math.abs(before)) * 100 : null;
    notes.push({
      kind: trend > 0 ? 'pos' : 'neg',
      text: `${p.name} ${up ? 'rose' : 'fell'}${pct != null ? ` ${Math.abs(pct).toFixed(1)}%` : ''} vs last quarter (${fmt(before, p.unit)} → ${fmt(value, p.unit)}).`,
    });
  }

  const lv = levelFor(p);
  if (lv != null) {
    const healthy = p.higherIsBetter ? value >= lv : value <= lv;
    level = healthy ? 1 : -1;
    notes.push({
      kind: healthy ? 'pos' : 'neg',
      text: `${p.name} is ${fmt(value, p.unit)} — ${healthy ? 'within' : 'outside'} the healthy level (${p.higherIsBetter ? '≥' : '≤'} ${fmt(lv, p.unit)}).`,
    });
  }

  if (NEGATIVE_IS_BAD.has(p.key) && value < 0) {
    level = -1;
    notes.push({
      kind: 'neg',
      text: `${p.name} is negative (${fmt(value, p.unit)}) — the company is loss-making.`,
    });
  }

  const sign = cur?.sign;
  let score;
  if (sign === '+' || sign === '-') {
    score = sign === '+' ? 1 : -1;
    notes.unshift({
      kind: score > 0 ? 'pos' : 'neg',
      text: `You marked ${p.name} as ${score > 0 ? 'favourable' : 'unfavourable'}.`,
    });
  } else {
    const parts = [trend, level].filter(x => x !== 0);
    score = parts.length ? parts.reduce((a, b) => a + b, 0) / parts.length : 0;
  }
  return { param: p, value, score, notes };
}

const VERDICTS = [
  {
    min: 0.45,
    key: 'strong',
    label: 'Strong fundamentals',
    advice: 'Fundamentals look strong on your parameters — a candidate to accumulate.',
  },
  {
    min: 0.15,
    key: 'positive',
    label: 'Positive',
    advice: 'Mostly positive signals — hold, or add on dips.',
  },
  {
    min: -0.15,
    key: 'neutral',
    label: 'Neutral',
    advice: 'Mixed signals — keep it on the watchlist and wait for clearer results.',
  },
  {
    min: -0.45,
    key: 'weak',
    label: 'Weak',
    advice: 'More negatives than positives — be cautious, review before buying more.',
  },
  {
    min: -Infinity,
    key: 'avoid',
    label: 'Avoid for now',
    advice: 'Fundamentals look weak on your parameters — avoid new positions for now.',
  },
];

/**
 * @param parameters  Parameters list
 * @param values      { [key]: { value, sign } } for the selected quarter
 * @param prevValues  same for the previous quarter with data
 */
export function recommend(parameters, values, prevValues) {
  const rows = parameters.map(p => scoreParameter(p, values?.[p.key], prevValues?.[p.key]));
  const scored = rows.filter(r => r.score != null);
  const coverage = parameters.length ? scored.length / parameters.length : 0;
  if (scored.length === 0 || coverage < 0.4) {
    return {
      rows,
      coverage,
      score: null,
      verdict: {
        key: 'nodata',
        label: 'Not enough data',
        advice: `Only ${scored.length} of ${parameters.length} parameters have values — fetch or enter this quarter's figures to get a recommendation.`,
      },
      positives: [],
      negatives: [],
    };
  }
  const score = scored.reduce((a, r) => a + r.score, 0) / scored.length;
  const verdict = VERDICTS.find(v => score >= v.min);
  const all = scored.flatMap(r => r.notes);
  return {
    rows,
    coverage,
    score,
    verdict,
    positives: all.filter(n => n.kind === 'pos'),
    negatives: all.filter(n => n.kind === 'neg'),
  };
}
