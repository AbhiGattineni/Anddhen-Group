/**
 * Fundamentals for the Anddhen rating (growth and ratios, currency-free).
 * Shared by the stockRatings function and the probe in firestore/stocksAdmin.js.
 *
 * Uses Yahoo's plain JSON endpoints (fundamentals time series + chart), which
 * need no cookie/crumb — the crumb flow gets "Too Many Requests" from cloud IPs.
 *   revenueYoY, netProfitYoY, epsYoY, assetsYoY  (%: last 12 months vs the 12
 *     before when 8 quarters exist, else latest quarter vs the same quarter a
 *     year ago, else the last two financial years)
 *   debtToProfit (debt ÷ yearly net profit), roe (%), pe (price ÷ yearly EPS), de
 */
const DAY_MS = 24 * 3600 * 1000;
const UA = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  Accept: 'application/json',
};
const FIELDS = {
  revenue: ['TotalRevenue', 'OperatingRevenue'],
  income: ['NetIncome', 'NetIncomeCommonStockholders'],
  eps: ['DilutedEPS', 'BasicEPS'],
  assets: ['TotalAssets'],
  debt: ['TotalDebt'],
  equity: ['StockholdersEquity', 'CommonStockEquity'],
  shares: ['OrdinarySharesNumber', 'ShareIssued'],
};
// Small requests: Yahoo returns less history when one request asks for many series.
const GROUPS = [
  ['revenue', 'income', 'eps'],
  ['assets', 'debt', 'equity', 'shares'],
];
const SINCE = 1451606400; // 2016-01-01

const sleep = ms => new Promise(r => setTimeout(r, ms));

module.exports = function makeRatingFetcher({ log = console } = {}) {
  async function getJson(url, errors, label) {
    for (let i = 0; i < 4; i += 1) {
      try {
        const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(15000) });
        if (r.status === 404) return null;
        if (r.status === 429 || r.status >= 500) throw new Error(`HTTP ${r.status}`);
        if (!r.ok) {
          errors.push(`${label}: HTTP ${r.status}`);
          return null;
        }
        return await r.json();
      } catch (e) {
        if (i === 3) {
          errors.push(`${label}: ${e && e.message}`);
          log.warn('stockRatings', label, e && e.message);
          return null;
        }
        await sleep(1500 * (i + 1));
      }
    }
    return null;
  }

  /** { quarterly: [...newest first], annual: [...] } with revenue, income, eps, … */
  async function timeSeries(symbol, errors) {
    const now = Math.floor(Date.now() / 1000);
    const out = { quarterly: new Map(), annual: new Map() };
    const requests = [];
    ['quarterly', 'annual'].forEach(period =>
      GROUPS.forEach(keys => {
        const types = keys.flatMap(k => FIELDS[k].map(f => `${period}${f}`)).join(',');
        requests.push(
          getJson(
            `https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/` +
              `${encodeURIComponent(symbol)}?symbol=${encodeURIComponent(symbol)}` +
              `&type=${types}&period1=${SINCE}&period2=${now}`,
            errors,
            `timeseries ${period}`
          )
        );
      })
    );
    const responses = await Promise.all(requests);
    responses.forEach(j => {
      const results = (j && j.timeseries && j.timeseries.result) || [];
      results.forEach(res => {
        const type = res.meta && res.meta.type && res.meta.type[0];
        if (!type) return;
        const period = type.startsWith('quarterly') ? 'quarterly' : 'annual';
        const field = type.slice(period.length);
        const key = Object.keys(FIELDS).find(k => FIELDS[k].includes(field));
        if (!key) return;
        (res[type] || []).forEach(pt => {
          const v = pt && pt.reportedValue && pt.reportedValue.raw;
          if (!pt || !pt.asOfDate || typeof v !== 'number') return;
          const row = out[period].get(pt.asOfDate) || {
            day: pt.asOfDate,
            at: Date.parse(pt.asOfDate),
          };
          // First listed field wins (e.g. TotalRevenue over OperatingRevenue).
          const rank = FIELDS[key].indexOf(field);
          if (row[key] == null || rank < (row[`${key}Rank`] ?? 99)) {
            row[key] = v;
            row[`${key}Rank`] = rank;
          }
          out[period].set(pt.asOfDate, row);
        });
      });
    });
    const sorted = m => [...m.values()].sort((x, y) => y.at - x.at);
    const q = sorted(out.quarterly);
    const a = sorted(out.annual);
    // No reported EPS (common for Indian stocks): net profit ÷ latest share count.
    const shares = (q.find(x => x.shares > 0) || a.find(x => x.shares > 0) || {}).shares;
    let epsDerived = false;
    if (shares && ![...q, ...a].some(x => x.eps != null)) {
      [...q, ...a].forEach(x => {
        if (x.income != null) x.eps = x.income / shares;
      });
      epsDerived = true;
    }
    return { q, a, shares, epsDerived };
  }

  async function lastPrice(symbol, errors) {
    const j = await getJson(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`,
      errors,
      'chart'
    );
    const meta = j && j.chart && j.chart.result && j.chart.result[0] && j.chart.result[0].meta;
    return meta && typeof meta.regularMarketPrice === 'number' ? meta.regularMarketPrice : null;
  }

  const growth = (cur, prev) =>
    cur == null || prev == null || prev === 0 ? null : ((cur - prev) / Math.abs(prev)) * 100;
  const yearApart = (a, b) => {
    const d = (a.at - b.at) / DAY_MS;
    return d > 330 && d < 400;
  };
  const r2 = v => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
  const has = (list, n, key) => list.length >= n && list.slice(0, n).every(x => x[key] != null);

  /** Year-on-year growth of a flow (revenue, profit, EPS): TTM, else quarter, else annual. */
  function flowYoY(q, a, key) {
    if (has(q, 8, key) && yearApart(q[0], q[4])) {
      const sum = (from, to) => q.slice(from, to).reduce((s, x) => s + x[key], 0);
      return { value: r2(growth(sum(0, 4), sum(4, 8))), basis: 'TTM', asOf: q[0].day };
    }
    const prev = q[0] && q[0][key] != null && q.find(x => x !== q[0] && yearApart(q[0], x));
    if (prev && prev[key] != null) {
      return { value: r2(growth(q[0][key], prev[key])), basis: 'quarter', asOf: q[0].day };
    }
    if (has(a, 2, key)) {
      return { value: r2(growth(a[0][key], a[1][key])), basis: 'year', asOf: a[0].day };
    }
    return null;
  }

  /** Year-on-year growth of a balance-sheet figure (total assets). */
  function stockYoY(q, a, key) {
    const prev = q[0] && q[0][key] != null && q.find(x => x !== q[0] && yearApart(q[0], x));
    if (prev && prev[key] != null) {
      return { value: r2(growth(q[0][key], prev[key])), basis: 'quarter', asOf: q[0].day };
    }
    if (has(a, 2, key)) {
      return { value: r2(growth(a[0][key], a[1][key])), basis: 'year', asOf: a[0].day };
    }
    return null;
  }

  /** Last 12 months of a flow: 4 quarters spanning about a year, else the last year. */
  function yearly(q, a, key) {
    if (has(q, 4, key) && (q[0].at - q[3].at) / DAY_MS < 300) {
      return q.slice(0, 4).reduce((s, x) => s + x[key], 0);
    }
    return a[0] && a[0][key] != null ? a[0][key] : null;
  }

  async function fetchRatingMetrics(symbol, errors = []) {
    const [{ q, a, shares, epsDerived }, price] = await Promise.all([
      timeSeries(symbol, errors),
      lastPrice(symbol, errors),
    ]);
    const latest = key => (q.find(x => x[key] != null) || a.find(x => x[key] != null) || {})[key];
    const income = yearly(q, a, 'income');
    const eps = yearly(q, a, 'eps');
    const debt = latest('debt');
    const equity = latest('equity');

    let debtToProfit = null;
    if (debt != null && income != null) {
      // Loss-making with debt can't pay it back from profit: mark as very high.
      debtToProfit = income > 0 ? r2(debt / income) : debt > 0 ? 999 : 0;
    }
    const v = x => (x == null ? null : { value: x });
    const out = {
      revenueYoY: flowYoY(q, a, 'revenue'),
      netProfitYoY: flowYoY(q, a, 'income'),
      epsYoY: flowYoY(q, a, 'eps'),
      // P/E: price ÷ yearly EPS (= market cap ÷ yearly profit when EPS is derived).
      assetsYoY: stockYoY(q, a, 'assets'),
      debtToProfit: v(debtToProfit),
      roe: v(income != null && equity > 0 ? r2((income / equity) * 100) : null),
      pe: v(
        price != null && eps > 0
          ? r2(price / eps)
          : price != null && shares > 0 && income > 0
            ? r2((price * shares) / income)
            : null
      ),
      de: v(debt != null && equity > 0 ? r2(debt / equity) : null),
    };
    Object.keys(out).forEach(k => {
      if (!out[k] || out[k].value == null) out[k] = null;
    });
    const found = Object.values(out).filter(Boolean).length;
    if (out.epsYoY && epsDerived) out.epsYoY.derived = true;
    return found ? { ...out, at: Date.now() } : null;
  }
  fetchRatingMetrics.series = timeSeries;
  return fetchRatingMetrics;
};
