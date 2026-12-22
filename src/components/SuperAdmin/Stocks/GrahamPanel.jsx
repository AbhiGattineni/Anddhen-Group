import React, { useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { evaluateGraham, formatGrahamMoney, useGrahamData } from 'src/services/stocks/graham';

const toStr = v => (v == null || Number.isNaN(Number(v)) ? '' : String(v));

function formatDay(day) {
  if (!day) return '';
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  return d.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function fmtSignedPct(v) {
  if (v == null) return '—';
  const sign = v > 0 ? '+' : v < 0 ? '−' : '';
  return `${sign}${Math.abs(v).toFixed(1)}%`;
}

function fmtInputNum(s) {
  if (s === '' || s == null) return '?';
  const n = Number(s);
  if (!Number.isFinite(n)) return '?';
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function FormulaCard({ title, formula, item, currency, breakdown }) {
  const { value, reason, vsPrice } = item;
  return (
    <div className={`graham-card${vsPrice ? ` gm-${vsPrice.verdict}` : ''}`}>
      <div className="graham-card-top">
        <div>
          <div className="graham-card-title">{title}</div>
          <div className="graham-formula">{formula}</div>
        </div>
        {vsPrice ? (
          <span className={`graham-badge ${vsPrice.verdict}`}>{vsPrice.label}</span>
        ) : (
          <span className="graham-badge na">N/A</span>
        )}
      </div>

      <div className="graham-value tabular-nums">
        {value != null ? formatGrahamMoney(value, currency) : '—'}
      </div>

      {vsPrice ? (
        <div className="graham-compare tabular-nums">
          <span>
            Margin of safety:{' '}
            <strong className={vsPrice.marginOfSafetyPct >= 0 ? 'up' : 'down'}>
              {fmtSignedPct(vsPrice.marginOfSafetyPct)}
            </strong>
          </span>
          <span>
            vs LTP:{' '}
            <strong className={vsPrice.upsidePct >= 0 ? 'up' : 'down'}>
              {fmtSignedPct(vsPrice.upsidePct)} {vsPrice.upsidePct >= 0 ? 'upside' : 'downside'}
            </strong>
          </span>
        </div>
      ) : (
        <div className="graham-reason">{reason || 'Live price needed to compare'}</div>
      )}

      {value != null && breakdown && (
        <div className="graham-breakdown tabular-nums">{breakdown}</div>
      )}
    </div>
  );
}

FormulaCard.propTypes = {
  title: PropTypes.string.isRequired,
  formula: PropTypes.string.isRequired,
  item: PropTypes.shape({
    value: PropTypes.number,
    reason: PropTypes.string,
    vsPrice: PropTypes.shape({
      marginOfSafetyPct: PropTypes.number,
      upsidePct: PropTypes.number,
      verdict: PropTypes.string,
      label: PropTypes.string,
    }),
  }).isRequired,
  currency: PropTypes.string,
  breakdown: PropTypes.string,
};

/**
 * Benjamin Graham valuation panel for the Company Analysis modal:
 *   - Graham Number: √(22.5 × EPS × BVPS)
 *   - Revised Intrinsic Value (1974): EPS × (8.5 + 2g) × 4.4 ÷ Y
 * Auto-fills daily figures from Yahoo Finance + market bond yields, paired
 * with live LTP, with editable what-if overrides.
 */
export default function GrahamPanel({ symbol, quote, fallbackCurrency, sector, canRefresh }) {
  const { data, loading, error, refresh } = useGrahamData(symbol);

  const [epsInput, setEpsInput] = useState('');
  const [bvpsInput, setBvpsInput] = useState('');
  const [growthInput, setGrowthInput] = useState('');
  const [yieldInput, setYieldInput] = useState('');

  const defaults = useMemo(
    () => ({
      eps: toStr(data?.eps),
      bvps: toStr(data?.bvps),
      growth: toStr(data?.growthPct),
      bondYield: toStr(data?.bondYield?.value),
    }),
    [data]
  );

  useEffect(() => {
    setEpsInput(defaults.eps);
    setBvpsInput(defaults.bvps);
    setGrowthInput(defaults.growth);
    setYieldInput(defaults.bondYield);
  }, [defaults, symbol]);

  const isModified =
    epsInput !== defaults.eps ||
    bvpsInput !== defaults.bvps ||
    growthInput !== defaults.growth ||
    yieldInput !== defaults.bondYield;

  const resetInputs = () => {
    setEpsInput(defaults.eps);
    setBvpsInput(defaults.bvps);
    setGrowthInput(defaults.growth);
    setYieldInput(defaults.bondYield);
  };

  const livePrice = quote?.price ?? data?.price ?? null;
  const currency = quote?.currency || data?.currency || fallbackCurrency || '';

  const evaluated = useMemo(
    () =>
      evaluateGraham({
        eps: epsInput,
        bvps: bvpsInput,
        growthPct: growthInput,
        bondYieldPct: yieldInput,
        price: livePrice,
      }),
    [epsInput, bvpsInput, growthInput, yieldInput, livePrice]
  );

  const gnBreakdown =
    evaluated.grahamNumber.value != null
      ? `√(22.5 × ${fmtInputNum(epsInput)} × ${fmtInputNum(bvpsInput)})`
      : '';
  const ivBreakdown =
    evaluated.intrinsicValue.value != null
      ? `${fmtInputNum(epsInput)} × (8.5 + 2 × ${fmtInputNum(growthInput)}) × 4.4 ÷ ${fmtInputNum(yieldInput)}`
      : '';

  const missingReason = !loading
    ? /etf|fund/i.test(String(sector || '')) && (!data || data.empty)
      ? "ETF / fund — company financial statements don't apply."
      : data?.reason?.text || null
    : null;

  const subtitle = loading
    ? "Loading today's fundamentals & bond yield…"
    : data?.day
      ? `As of ${formatDay(data.day)}${
          livePrice != null ? ` · paired with LTP ${formatGrahamMoney(livePrice, currency)}` : ''
        }${isModified ? ' · What-if mode' : ''}`
      : symbol
        ? 'Enter EPS, Book Value, growth rate and bond yield to calculate.'
        : 'No ticker symbol resolved for this stock yet.';

  return (
    <div className="ca-panel graham-panel">
      <div className="graham-head">
        <div>
          <h6 className="stk-card-title mb-1">Benjamin Graham valuation</h6>
          <p className="stk-card-sub mb-0">{subtitle}</p>
        </div>
        <div className="graham-actions">
          {isModified && (
            <button type="button" className="btn btn-sm stk-btn-ghost" onClick={resetInputs}>
              <i className="bi bi-arrow-counterclockwise me-1" />
              Reset
            </button>
          )}
          {canRefresh && symbol && (
            <button
              type="button"
              className="btn btn-sm stk-btn-ghost"
              disabled={loading}
              onClick={refresh}
              title="Refresh today's Graham inputs from Yahoo Finance"
            >
              <i className={`bi bi-arrow-clockwise me-1${loading ? ' ltp-spin' : ''}`} />
              {loading ? 'Loading…' : 'Refresh'}
            </button>
          )}
        </div>
      </div>

      {error && <div className="small text-danger mb-2">{error}</div>}
      {!error && data?.note && <div className="small text-muted mb-2">{data.note}</div>}
      {!error && missingReason && (
        <div className="stk-reason-note">
          <i className="bi bi-info-circle me-2" />
          <span>{missingReason}</span>
        </div>
      )}

      <div className="graham-grid">
        <FormulaCard
          title="Graham Number"
          formula="√(22.5 × EPS × BVPS)"
          item={evaluated.grahamNumber}
          currency={currency}
          breakdown={gnBreakdown}
        />
        <FormulaCard
          title="Revised Intrinsic Value (1974)"
          formula="EPS × (8.5 + 2g) × 4.4 ÷ Y"
          item={evaluated.intrinsicValue}
          currency={currency}
          breakdown={ivBreakdown}
        />
      </div>

      <div className="graham-inputs">
        <div className="graham-input-field">
          <label className="form-label small mb-1" htmlFor="gm-eps">
            EPS (TTM){currency ? ` (${currency})` : ''}
          </label>
          <input
            id="gm-eps"
            type="number"
            step="any"
            className="form-control form-control-sm tabular-nums"
            placeholder="e.g. 42.50"
            value={epsInput}
            onChange={e => setEpsInput(e.target.value)}
          />
          <div className="graham-hint">
            {data?.epsSource || (loading ? 'Fetching…' : 'No Yahoo data')}
            {data?.fxConverted &&
              ` · FX ${data.fxConverted.from}→${data.fxConverted.to} (${data.fxConverted.rate})`}
          </div>
        </div>

        <div className="graham-input-field">
          <label className="form-label small mb-1" htmlFor="gm-bvps">
            Book Value / sh{currency ? ` (${currency})` : ''}
          </label>
          <input
            id="gm-bvps"
            type="number"
            step="any"
            className="form-control form-control-sm tabular-nums"
            placeholder="e.g. 310.00"
            value={bvpsInput}
            onChange={e => setBvpsInput(e.target.value)}
          />
          <div className="graham-hint">
            {data?.bvpsSource || (loading ? 'Fetching…' : 'No Yahoo data')}
          </div>
        </div>

        <div className="graham-input-field">
          <label className="form-label small mb-1" htmlFor="gm-growth">
            Growth rate g (%)
          </label>
          <input
            id="gm-growth"
            type="number"
            step="0.5"
            className="form-control form-control-sm tabular-nums"
            placeholder="e.g. 12"
            value={growthInput}
            onChange={e => setGrowthInput(e.target.value)}
          />
          <div className="graham-hint">
            {data?.growthSource || (loading ? 'Fetching…' : 'Enter 5Y estimate')}
            {data?.growthCapped && data?.rawGrowthPct != null
              ? ` · raw ${fmtSignedPct(data.rawGrowthPct)}, capped`
              : ''}
          </div>
        </div>

        <div className="graham-input-field">
          <label className="form-label small mb-1" htmlFor="gm-yield">
            AAA Bond Yield Y (%)
          </label>
          <input
            id="gm-yield"
            type="number"
            step="0.1"
            min="0.1"
            className="form-control form-control-sm tabular-nums"
            placeholder={data?.market === 'IN' ? 'e.g. 7.4' : 'e.g. 5.2'}
            value={yieldInput}
            onChange={e => setYieldInput(e.target.value)}
          />
          <div className="graham-hint">
            {data?.bondYield
              ? `${data.bondYield.source} (${data.bondYield.asOf})`
              : loading
                ? 'Fetching…'
                : 'Enter AAA yield'}
          </div>
        </div>
      </div>

      <p className="small text-muted mt-2 mb-0">
        Graham Number sets a defensive ceiling (P/E ≤ 15 and P/B ≤ 1.5). Revised Intrinsic Value
        scales by expected 5-year EPS growth (g) and today&apos;s market AAA bond yield (Y). Margin
        of safety = (Intrinsic Value − LTP) ÷ Intrinsic Value (Undervalued ≥ 20%, Near fair value
        −10% to +20%, Overvalued below −10%). Inputs refresh daily from Yahoo Finance &amp; bond
        yields; edit any field to run what-if scenarios. A screening aid, not investment advice.
      </p>
    </div>
  );
}

GrahamPanel.propTypes = {
  symbol: PropTypes.string,
  quote: PropTypes.shape({
    price: PropTypes.number,
    currency: PropTypes.string,
    changePct: PropTypes.number,
  }),
  fallbackCurrency: PropTypes.string,
  sector: PropTypes.string,
  canRefresh: PropTypes.bool,
};
