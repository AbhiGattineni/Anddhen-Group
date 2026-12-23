import React, { useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { computeAtiSummary } from 'src/services/stocks/atiPayout';

const SYM = { INR: '₹', USD: '$' };

function fmtMoney(val, currency, signed = false) {
  const n = Number(val) || 0;
  const sym = SYM[currency] || `${currency} `;
  const abs = Math.abs(n).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (n < 0) return `−${sym}${abs}`;
  if (signed && n > 0) return `+${sym}${abs}`;
  return `${sym}${abs}`;
}

/**
 * Displays ATI trade performance and employee payout calculation:
 *   - Realized P&L (closed sells) + Unrealized P&L (open holdings at live LTP)
 *   - 15% tax on positive profit
 *   - 20% employee payout after 15% tax (= 17% of positive profit)
 *   - Paid (0 until Transactions integration) & Balance due
 */
export default function AtiPayoutSummary({
  trades,
  livePrices,
  paidByCurrency = {},
  rateOptions = null,
  title = 'ATI Trading P&L & Payout',
  subtitle = null,
}) {
  const [expanded, setExpanded] = useState(false);
  const taxPct = rateOptions?.taxRatePct ?? 15;
  const payoutPct = rateOptions?.payoutRatePct ?? 20;
  const effectiveSubtitle =
    subtitle ??
    `${payoutPct}% employee payout calculated after ${taxPct}% tax on profits. Paid amounts will deduct automatically once linked to Transactions.`;

  const summaries = useMemo(
    () =>
      computeAtiSummary(
        trades,
        livePrices,
        paidByCurrency,
        rateOptions
          ? { taxRate: rateOptions.taxRate, payoutRate: rateOptions.payoutRate }
          : undefined
      ),
    [trades, livePrices, paidByCurrency, rateOptions]
  );

  if (!summaries.length) return null;

  return (
    <div className="tsh-card ati-payout-card">
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
        <div>
          <h6 className="tsh-card-title mb-1">
            <i className="bi bi-cash-coin me-2 text-indigo" />
            {title}
          </h6>
          <p className="tsh-card-sub mb-0">{effectiveSubtitle}</p>
        </div>
        <button
          type="button"
          className="tsh-btn tsh-btn-ghost"
          onClick={() => setExpanded(v => !v)}
        >
          {expanded ? 'Hide positions' : 'Show stock breakdown'}
        </button>
      </div>

      {summaries.map(s => (
        <div key={s.currency} className="ati-ccy-block">
          <div className="ati-ccy-head">
            <span className="tsh-pill-tag">{s.currency}</span>
            <span className="small text-muted">
              {s.tradeCount} trade{s.tradeCount === 1 ? '' : 's'} ({s.buyCount} buy / {s.sellCount}{' '}
              sell) · {s.openPositions} open position{s.openPositions === 1 ? '' : 's'}
            </span>
          </div>

          <div className="ati-metrics-grid">
            <div className="ati-metric-box">
              <div className="ati-metric-label">Realized P&amp;L (Closed)</div>
              <div
                className={`ati-metric-val tabular-nums ${
                  s.realized.grossProfit > 0 ? 'up' : s.realized.grossProfit < 0 ? 'down' : ''
                }`}
              >
                {fmtMoney(s.realized.grossProfit, s.currency, true)}
              </div>
              <div className="ati-metric-sub tabular-nums">
                {taxPct}% tax: {fmtMoney(s.realized.tax, s.currency)} · After tax:{' '}
                {fmtMoney(s.realized.afterTaxProfit, s.currency)}
              </div>
            </div>

            <div className="ati-metric-box">
              <div className="ati-metric-label">Unrealized P&amp;L (Open @ LTP)</div>
              <div
                className={`ati-metric-val tabular-nums ${
                  s.unrealized.grossProfit > 0 ? 'up' : s.unrealized.grossProfit < 0 ? 'down' : ''
                }`}
              >
                {fmtMoney(s.unrealized.grossProfit, s.currency, true)}
              </div>
              <div className="ati-metric-sub tabular-nums">
                Open cost: {fmtMoney(s.invested, s.currency)} · Value:{' '}
                {fmtMoney(s.currentValue, s.currency)}
              </div>
            </div>

            <div className="ati-metric-box highlight">
              <div className="ati-metric-label">Realized Payout ({payoutPct}% post-tax)</div>
              <div className="ati-metric-val tabular-nums text-indigo">
                {fmtMoney(s.realized.payout, s.currency)}
              </div>
              <div className="ati-metric-sub tabular-nums">
                Paid: {fmtMoney(s.realized.paid, s.currency)} ·{' '}
                <strong>Balance: {fmtMoney(s.realized.balanceDue, s.currency)}</strong>
              </div>
            </div>

            <div className="ati-metric-box">
              <div className="ati-metric-label">Total Est. Payout (incl. open)</div>
              <div className="ati-metric-val tabular-nums">
                {fmtMoney(s.total.payout, s.currency)}
              </div>
              <div className="ati-metric-sub tabular-nums">
                Total P&amp;L: {fmtMoney(s.total.grossProfit, s.currency, true)} · {taxPct}% tax:{' '}
                {fmtMoney(s.total.tax, s.currency)}
              </div>
            </div>
          </div>

          {expanded && s.positions.length > 0 && (
            <div className="table-responsive mt-3">
              <table className="table table-sm align-middle mb-0 ati-pos-table">
                <thead>
                  <tr>
                    <th>Stock</th>
                    <th className="text-end">Open Qty</th>
                    <th className="text-end">Avg Buy</th>
                    <th className="text-end">Live LTP</th>
                    <th className="text-end">Realized P&amp;L</th>
                    <th className="text-end">Unrealized P&amp;L</th>
                  </tr>
                </thead>
                <tbody>
                  {s.positions.map(p => (
                    <tr key={`${p.market}:${p.ticker}`}>
                      <td>
                        <strong>{p.ticker}</strong>
                        {p.companyName && p.companyName !== p.ticker && (
                          <span className="text-muted small ms-1">{p.companyName}</span>
                        )}
                      </td>
                      <td className="text-end tabular-nums">{p.openQty || '—'}</td>
                      <td className="text-end tabular-nums">
                        {p.avgCost != null ? fmtMoney(p.avgCost, s.currency) : '—'}
                      </td>
                      <td className="text-end tabular-nums">
                        {p.ltp != null ? fmtMoney(p.ltp, s.currency) : '—'}
                      </td>
                      <td
                        className={`text-end tabular-nums ${
                          p.realizedPnl > 0
                            ? 'text-success'
                            : p.realizedPnl < 0
                              ? 'text-danger'
                              : ''
                        }`}
                      >
                        {p.realizedPnl !== 0 ? fmtMoney(p.realizedPnl, s.currency, true) : '—'}
                      </td>
                      <td
                        className={`text-end tabular-nums ${
                          p.unrealizedPnl > 0
                            ? 'text-success'
                            : p.unrealizedPnl < 0
                              ? 'text-danger'
                              : ''
                        }`}
                      >
                        {p.unrealizedPnl != null
                          ? fmtMoney(p.unrealizedPnl, s.currency, true)
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

AtiPayoutSummary.propTypes = {
  trades: PropTypes.arrayOf(PropTypes.object),
  livePrices: PropTypes.object,
  paidByCurrency: PropTypes.object,
  rateOptions: PropTypes.object,
  title: PropTypes.string,
  subtitle: PropTypes.string,
};
