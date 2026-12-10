import React, { useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { OTHER } from 'src/services/stocks/sectors';

/**
 * Allocation by sector: of all the money in the stocks shown, how much sits in
 * each sector. Every stock is discussed as 1 share, so a stock's invested
 * amount is its start price (first trade or watchlist entry) and its current
 * value is its latest price. Amounts in different currencies are never added
 * together — pick the currency to see.
 */

const MEASURES = [
  { id: 'invested', label: 'Invested' },
  { id: 'value', label: 'Current value' },
  { id: 'count', label: 'Stocks' },
];

const fmtMoney = (n, ccy) =>
  `${ccy === 'INR' ? '₹' : ccy === 'USD' ? '$' : `${ccy} `}${Number(n).toLocaleString(undefined, {
    maximumFractionDigits: 0,
  })}`;
const pctText = n => (n == null ? '—' : `${n.toFixed(1)}%`);
const retText = n =>
  n == null ? '—' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}%`;
const cls = n => (n > 0 ? 'up' : n < 0 ? 'down' : '');

export default function SectorAllocation({ sectors, onPick }) {
  // Currencies in use, most-used first (INR for an India-heavy list).
  const currencies = useMemo(() => {
    const n = {};
    sectors.forEach(s =>
      s.stocks.forEach(st => {
        if (st.start && st.currency) n[st.currency] = (n[st.currency] || 0) + 1;
      })
    );
    return Object.keys(n).sort((a, b) => n[b] - n[a]);
  }, [sectors]);
  const [ccyPick, setCcy] = useState('');
  const ccy = currencies.includes(ccyPick) ? ccyPick : currencies[0] || '';
  const [measure, setMeasure] = useState('invested');
  const [showTable, setShowTable] = useState(false);

  const data = useMemo(() => {
    const rows = sectors
      .map(s => {
        const inCcy = s.stocks.filter(st => st.start && st.currency === ccy);
        const priced = inCcy.filter(st => st.change != null);
        const invested = inCcy.reduce((a, st) => a + st.start.price, 0);
        const pricedCost = priced.reduce((a, st) => a + st.start.price, 0);
        const value = priced.reduce((a, st) => a + st.start.price + st.change, 0);
        return {
          name: s.name,
          count: inCcy.length,
          invested,
          value,
          priced: priced.length,
          ret: pricedCost ? ((value - pricedCost) / pricedCost) * 100 : null,
        };
      })
      .filter(r => r.count > 0);
    const tot = {
      invested: rows.reduce((a, r) => a + r.invested, 0),
      value: rows.reduce((a, r) => a + r.value, 0),
      count: rows.reduce((a, r) => a + r.count, 0),
      priced: rows.reduce((a, r) => a + r.priced, 0),
    };
    const pricedCost = sectors
      .flatMap(s => s.stocks)
      .filter(st => st.start && st.currency === ccy && st.change != null)
      .reduce((a, st) => a + st.start.price, 0);
    tot.ret = pricedCost ? ((tot.value - pricedCost) / pricedCost) * 100 : null;
    rows.forEach(r => {
      r.share = {
        invested: tot.invested ? (r.invested / tot.invested) * 100 : null,
        value: tot.value ? (r.value / tot.value) * 100 : null,
        count: tot.count ? (r.count / tot.count) * 100 : null,
      };
    });
    return { rows, tot };
  }, [sectors, ccy]);

  if (!ccy || !data.rows.length) return null;

  const sorted = [...data.rows].sort((a, b) => {
    if (a.name === OTHER) return 1;
    if (b.name === OTHER) return -1;
    return (b.share[measure] ?? -1) - (a.share[measure] ?? -1);
  });
  const max = Math.max(1, ...sorted.map(r => r.share[measure] || 0));
  const top = sorted.find(r => r.name !== OTHER);
  const amount = r =>
    measure === 'count'
      ? `${r.count} stock${r.count === 1 ? '' : 's'}`
      : fmtMoney(measure === 'value' ? r.value : r.invested, ccy);
  const unpriced = data.tot.count - data.tot.priced;

  return (
    <div className="stk-card">
      <div className="stk-card-head">
        <div>
          <h6 className="stk-card-title">Allocation by sector</h6>
          <p className="stk-card-sub">
            Share of all the money in these stocks, per sector. Every stock counts as 1 share:
            invested = its start price, current value = its latest price.
          </p>
        </div>
      </div>

      <div className="alloc-controls">
        <div className="tj-seg" role="group" aria-label="Measure">
          {MEASURES.map(m => (
            <button
              key={m.id}
              type="button"
              className={`tj-seg-btn${measure === m.id ? ' on' : ''}`}
              aria-pressed={measure === m.id}
              onClick={() => setMeasure(m.id)}
            >
              {m.label}
            </button>
          ))}
        </div>
        {currencies.length > 1 && (
          <select
            className="form-select form-select-sm"
            value={ccy}
            onChange={e => setCcy(e.target.value)}
            aria-label="Currency"
          >
            {currencies.map(c => (
              <option key={c} value={c}>
                {c} stocks
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="sec-kpis alloc-kpis">
        <div className="sec-kpi">
          <span>Total invested</span>
          <strong>{fmtMoney(data.tot.invested, ccy)}</strong>
          <small>
            {data.tot.count} stock{data.tot.count === 1 ? '' : 's'} × 1 share
          </small>
        </div>
        <div className="sec-kpi">
          <span>Current value</span>
          <strong>{data.tot.priced ? fmtMoney(data.tot.value, ccy) : '—'}</strong>
          {unpriced > 0 && <small>{unpriced} without a price yet</small>}
        </div>
        <div className="sec-kpi">
          <span>Overall return</span>
          <strong className={`ltp-pnl ${cls(data.tot.ret)}`}>{retText(data.tot.ret)}</strong>
        </div>
        <div className="sec-kpi">
          <span>Largest sector</span>
          <strong>{top ? top.name : '—'}</strong>
          {top && <small>{pctText(top.share[measure])} of the total</small>}
        </div>
      </div>

      <div className="alloc-bars" role="list">
        {sorted.map(r => (
          <button
            type="button"
            role="listitem"
            key={r.name}
            className="alloc-row"
            onClick={() => onPick(r.name)}
            title={`${r.name}: ${pctText(r.share[measure])} · invested ${fmtMoney(
              r.invested,
              ccy
            )} · value ${fmtMoney(r.value, ccy)} · ${r.count} stock${
              r.count === 1 ? '' : 's'
            } · return ${retText(r.ret)}`}
          >
            <span className="alloc-name">{r.name}</span>
            <span className="alloc-track">
              <span
                className={`alloc-fill${r.name === OTHER ? ' other' : ''}`}
                style={{ width: `${((r.share[measure] || 0) / max) * 100}%` }}
              />
            </span>
            <span className="alloc-pct">{pctText(r.share[measure])}</span>
            <span className="alloc-amt">{amount(r)}</span>
          </button>
        ))}
      </div>

      <button type="button" className="sec-toggle" onClick={() => setShowTable(v => !v)}>
        {showTable ? 'Hide table' : 'Show as table'}
        <i className={`bi bi-chevron-${showTable ? 'up' : 'down'} ms-1`} />
      </button>
      {showTable && (
        <div className="table-responsive">
          <table className="table table-sm stk-table align-middle mb-0">
            <thead>
              <tr>
                <th>Sector</th>
                <th className="text-end">Stocks</th>
                <th className="text-end">Invested</th>
                <th className="text-end">% of invested</th>
                <th className="text-end">Current value</th>
                <th className="text-end">% of value</th>
                <th className="text-end">Return</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map(r => (
                <tr key={r.name}>
                  <td>{r.name}</td>
                  <td className="text-end tabular-nums">{r.count}</td>
                  <td className="text-end tabular-nums">{fmtMoney(r.invested, ccy)}</td>
                  <td className="text-end tabular-nums">{pctText(r.share.invested)}</td>
                  <td className="text-end tabular-nums">
                    {r.priced ? fmtMoney(r.value, ccy) : '—'}
                  </td>
                  <td className="text-end tabular-nums">{pctText(r.share.value)}</td>
                  <td className={`text-end tabular-nums ltp-pnl ${cls(r.ret)}`}>
                    {retText(r.ret)}
                  </td>
                </tr>
              ))}
              <tr className="fw-semibold">
                <td>Total</td>
                <td className="text-end tabular-nums">{data.tot.count}</td>
                <td className="text-end tabular-nums">{fmtMoney(data.tot.invested, ccy)}</td>
                <td className="text-end">100%</td>
                <td className="text-end tabular-nums">
                  {data.tot.priced ? fmtMoney(data.tot.value, ccy) : '—'}
                </td>
                <td className="text-end">100%</td>
                <td className={`text-end tabular-nums ltp-pnl ${cls(data.tot.ret)}`}>
                  {retText(data.tot.ret)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
      <p className="stk-note mb-0 mt-2">
        Current value and return cover only stocks with a latest price. Follows the filters above.
      </p>
    </div>
  );
}

SectorAllocation.propTypes = {
  sectors: PropTypes.arrayOf(PropTypes.shape({ name: PropTypes.string, stocks: PropTypes.array }))
    .isRequired,
  onPick: PropTypes.func.isRequired,
};
