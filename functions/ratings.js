/**
 * Fundamentals for the Anddhen rating (growth and ratios, currency-free).
 * Shared by the stockRatings function and the probe in firestore/stocksAdmin.js.
 */
const DAY_MS = 24 * 3600 * 1000;

module.exports = function makeRatingFetcher({ yahooFinance, yfRetry, YF_OPTS, log = console }) {
  const num = v =>
    typeof v === 'number' && !Number.isNaN(v) ? v : v && typeof v.raw === 'number' ? v.raw : null;

  function seriesByDate(rows) {
    const byDate = new Map();
    (rows || []).forEach(r => {
      const d = r.date instanceof Date ? r.date : new Date(Number(r.date) * 1000);
      if (Number.isNaN(d.getTime())) return;
      const k = d.toISOString().slice(0, 10);
      byDate.set(k, { ...(byDate.get(k) || {}), ...r, at: d.getTime(), day: k });
    });
    return [...byDate.values()]
      .sort((a, b) => b.at - a.at)
      .map(r => ({
        at: r.at,
        day: r.day,
        revenue: num(r.totalRevenue) ?? num(r.operatingRevenue),
        income: num(r.netIncome) ?? num(r.netIncomeCommonStockholders),
        eps: num(r.dilutedEPS) ?? num(r.basicEPS),
        assets: num(r.totalAssets),
        debt: num(r.totalDebt),
        equity: num(r.stockholdersEquity),
      }));
  }

  const growth = (cur, prev) =>
    cur == null || prev == null || prev === 0 ? null : ((cur - prev) / Math.abs(prev)) * 100;
  const yearApart = (a, b) => {
    const d = (a.at - b.at) / DAY_MS;
    return d > 330 && d < 400;
  };
  const r2 = v => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);

  /** Year-on-year growth of a flow (revenue, profit, EPS): TTM, else quarter, else annual. */
  function flowYoY(q, a, key) {
    const has = (list, n) => list.length >= n && list.slice(0, n).every(x => x[key] != null);
    if (has(q, 8) && yearApart(q[0], q[4])) {
      const sum = (from, to) => q.slice(from, to).reduce((s, x) => s + x[key], 0);
      return { value: r2(growth(sum(0, 4), sum(4, 8))), basis: 'TTM', asOf: q[0].day };
    }
    const prev = q[0] && q[0][key] != null && q.find(x => x !== q[0] && yearApart(q[0], x));
    if (prev && prev[key] != null) {
      return { value: r2(growth(q[0][key], prev[key])), basis: 'quarter', asOf: q[0].day };
    }
    if (has(a, 2))
      return { value: r2(growth(a[0][key], a[1][key])), basis: 'year', asOf: a[0].day };
    return null;
  }

  /** Year-on-year growth of a balance-sheet figure (total assets). */
  function stockYoY(q, a, key) {
    const prev = q[0] && q[0][key] != null && q.find(x => x !== q[0] && yearApart(q[0], x));
    if (prev && prev[key] != null) {
      return { value: r2(growth(q[0][key], prev[key])), basis: 'quarter', asOf: q[0].day };
    }
    if (a.length >= 2 && a[0][key] != null && a[1][key] != null) {
      return { value: r2(growth(a[0][key], a[1][key])), basis: 'year', asOf: a[0].day };
    }
    return null;
  }

  async function fetchRatingMetrics(symbol, errors = []) {
    const now = Date.now();
    const safe = (label, p) =>
      p.catch(e => {
        errors.push(`${label}: ${e && e.message}`);
        log.warn('stockRatings', symbol, label, e && e.message);
        return null;
      });
    const [qRows, aRows, qs] = await Promise.all([
      safe(
        'quarterly',
        yfRetry(() =>
          yahooFinance.fundamentalsTimeSeries(
            symbol,
            { period1: new Date(now - 2.6 * 365 * DAY_MS), type: 'quarterly', module: 'all' },
            YF_OPTS
          )
        )
      ),
      safe(
        'annual',
        yfRetry(() =>
          yahooFinance.fundamentalsTimeSeries(
            symbol,
            { period1: new Date(now - 4.5 * 365 * DAY_MS), type: 'annual', module: 'all' },
            YF_OPTS
          )
        )
      ),
      safe(
        'summary',
        yfRetry(() =>
          yahooFinance.quoteSummary(
            symbol,
            { modules: ['financialData', 'summaryDetail', 'defaultKeyStatistics'] },
            YF_OPTS
          )
        )
      ),
    ]);
    const q = seriesByDate(qRows);
    const a = seriesByDate(aRows);
    const fin = (qs && qs.financialData) || {};
    const sd = (qs && qs.summaryDetail) || {};

    // Yearly net profit: last 4 quarters when they span about a year, else the last year.
    const ttmIncome =
      q.length >= 4 &&
      q.slice(0, 4).every(x => x.income != null) &&
      (q[0].at - q[3].at) / DAY_MS < 300
        ? q.slice(0, 4).reduce((s, x) => s + x.income, 0)
        : a[0] && a[0].income != null
          ? a[0].income
          : null;
    const debt = num(fin.totalDebt) ?? q.find(x => x.debt != null)?.debt ?? a[0]?.debt ?? null;
    const equity = q.find(x => x.equity != null)?.equity ?? a[0]?.equity ?? null;

    let debtToProfit = null;
    if (debt != null && ttmIncome != null) {
      // Loss-making with debt can't pay it back from profit: mark as very high.
      debtToProfit = ttmIncome > 0 ? r2(debt / ttmIncome) : debt > 0 ? 999 : 0;
    }
    const roeFin = num(fin.returnOnEquity);
    const deFin = num(fin.debtToEquity);
    const out = {
      revenueYoY: flowYoY(q, a, 'revenue'),
      netProfitYoY: flowYoY(q, a, 'income'),
      epsYoY: flowYoY(q, a, 'eps'),
      assetsYoY: stockYoY(q, a, 'assets'),
      debtToProfit: debtToProfit == null ? null : { value: debtToProfit },
      roe:
        roeFin != null
          ? { value: r2(roeFin * 100) }
          : ttmIncome != null && equity
            ? { value: r2((ttmIncome / equity) * 100) }
            : null,
      pe: num(sd.trailingPE) != null ? { value: r2(num(sd.trailingPE)) } : null,
      de:
        deFin != null
          ? { value: r2(deFin / 100) }
          : debt != null && equity
            ? { value: r2(debt / equity) }
            : null,
    };
    Object.keys(out).forEach(k => {
      if (!out[k] || out[k].value == null) out[k] = null;
    });
    const found = Object.values(out).filter(Boolean).length;
    return found ? { ...out, at: now } : null;
  }

  return fetchRatingMetrics;
};
