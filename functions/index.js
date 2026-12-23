/**
 * Anddhen Cloud Functions — the compute endpoints that can't be Firestore
 * collections. All are Callable (v2) and require an authenticated caller.
 *
 *   parseResume({ fileBase64, filename })-> string   (pdf/docx text extraction)
 *   getDefaultWords()                    -> object   (config doc in Firestore)
 *   setDefaultWords({ data })            -> { ok }   (admin-only)
 *   searchSymbols({ query })             -> { results }        (Yahoo Finance, NO key)
 *   stockMetrics({ ticker, parameters }) -> { values, history, sector } (Yahoo Finance, NO key)
 *   stockGraham({ symbol, force })       -> { eps, bvps, growthPct, bondYield, ... } (daily Yahoo + FRED, NO key)
 *   websiteAnalytics({ project, days | startDate+endDate, filters, limit })
 *                                        -> { totals, previous, daily, previousDaily, breakdowns }
 *                                           (GA4 Data API, caller must hold the project)
 *
 * Deploy: from functions/ run `npm i` then `npm run deploy`.
 * Stocks functions need NO API key (Yahoo Finance via yahoo-finance2).
 */
const { onCall, HttpsError } = require('firebase-functions/v2/https');
// v1 API, needed only for the Auth account-deletion trigger at the bottom of
// this file; v2 has no equivalent non-blocking onDelete.
const functionsV1 = require('firebase-functions/v1');
const admin = require('firebase-admin');
const yahooFinance = require('yahoo-finance2').default;
const { BetaAnalyticsDataClient } = require('@google-analytics/data');
// Quiet the one-time survey notice, and don't throw on schema mismatches
// (Yahoo frequently returns extra/unexpected fields — we only read a few).
try {
  yahooFinance.suppressNotices(['yahooSurvey']);
} catch (e) {
  /* older/newer versions may not expose this */
}
const YF_OPTS = { validateResult: false };
const YF_BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// Yahoo rate-limits datacenter IPs; retry a couple of times on 429/transient errors.
async function yfRetry(fn, attempts = 3) {
  let lastErr;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      const msg = String((e && e.message) || e);
      if (!/Too Many Requests|429|fetch failed|ECONNRESET|timeout/i.test(msg)) throw e;
      await new Promise(res => setTimeout(res, 1200 * (i + 1)));
    }
  }
  throw lastErr;
}

admin.initializeApp();
const db = admin.firestore();

const CR = 1e7; // absolute currency -> ₹/₹-equivalent crore

function requireAuth(request) {
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'Sign-in required.');
  }
}

/** Resume text extraction — replaces Django POST /api/parse-resume/.
 *  Client sends the file as base64 (resumes are small); returns extracted text. */
exports.parseResume = onCall({ memory: '512MiB' }, async request => {
  requireAuth(request);
  const { fileBase64, filename } = request.data || {};
  if (!fileBase64 || !filename) {
    throw new HttpsError('invalid-argument', 'fileBase64 and filename are required.');
  }
  const buffer = Buffer.from(fileBase64, 'base64');
  const lower = filename.toLowerCase();

  if (lower.endsWith('.pdf')) {
    const pdfParse = require('pdf-parse');
    const data = await pdfParse(buffer);
    return data.text;
  }
  if (lower.endsWith('.docx')) {
    const mammoth = require('mammoth');
    const { value } = await mammoth.extractRawText({ buffer });
    return value;
  }
  throw new HttpsError('invalid-argument', 'Unsupported file format (pdf/docx only).');
});

/** Default words config — replaces Django get_default_words (a JSON blob).
 *  Stored as a single Firestore doc: config/defaultWords. */
exports.getDefaultWords = onCall(async request => {
  requireAuth(request);
  const snap = await db.doc('config/defaultWords').get();
  return snap.exists ? snap.data() : {};
});

exports.setDefaultWords = onCall(async request => {
  requireAuth(request);
  if (request.auth.token.admin !== true) {
    throw new HttpsError('permission-denied', 'Admin only.');
  }
  const data = (request.data && request.data.data) || {};
  await db.doc('config/defaultWords').set(data);
  return { ok: true };
});

/**
 * stockMetrics — fetch the requested fundamentals for a company from Yahoo Finance
 * (via yahoo-finance2, NO API key). Returns the latest available quarter's figures.
 * Returns { values: { key: { value, sign } }, source, sector, note }.
 *
 * Yahoo is unofficial (research/personal use) and may occasionally be unavailable;
 * on no data the UI keeps the fields editable for manual entry.
 */
exports.stockMetrics = onCall(async request => {
  requireAuth(request);
  const { ticker, parameters } = request.data || {};
  if (!Array.isArray(parameters) || parameters.length === 0) {
    throw new HttpsError('invalid-argument', 'parameters[] are required.');
  }
  if (!ticker) {
    throw new HttpsError(
      'invalid-argument',
      'A ticker is required to fetch from Yahoo (pick a company from search, or enter values manually).'
    );
  }
  const hasAny = r => r && Object.values(r.values || {}).some(v => v && v.value != null);
  let [y, history] = await Promise.all([
    fetchFromYahoo(ticker, parameters),
    fetchQuarterHistory(ticker, parameters),
  ]);
  // Nothing on NSE (common for recent listings): try the BSE listing.
  if (!hasAny(y) && !history.length && /\.NS$/i.test(ticker)) {
    const bse = ticker.replace(/\.NS$/i, '.BO');
    [y, history] = await Promise.all([
      fetchFromYahoo(bse, parameters),
      fetchQuarterHistory(bse, parameters),
    ]);
  }
  // Still gaps: price-based ratios from the live quote, which new listings have.
  if (!history.length) {
    try {
      const q = await yfRetry(() => yahooFinance.quote(ticker, {}, YF_OPTS));
      const fromQuote = {
        peRatio: num(q && q.trailingPE),
        eps: num(q && q.epsTrailingTwelveMonths),
      };
      if (Object.values(fromQuote).some(v => v != null)) {
        y = y || { values: emptyValues(parameters), sector: null };
        parameters.forEach(p => {
          const v = fromQuote[p.key];
          if (v != null && y.values[p.key]?.value == null) {
            y.values[p.key] = { value: Math.round(v * 100) / 100, sign: '' };
          }
        });
      }
    } catch (e) {
      console.warn('stockMetrics quote fallback', ticker, e && e.message);
    }
  }
  // Fill the newest reported quarter's gaps (P/E, ROE, …) from the summary.
  if (y && history.length) {
    const latest = history[0].values;
    parameters.forEach(p => {
      if (latest[p.key].value == null && y.values[p.key]?.value != null) {
        latest[p.key] = { ...y.values[p.key] };
      }
    });
  }
  if (!hasAny(y) && !history.length) {
    return {
      values: emptyValues(parameters),
      history: [],
      source: 'yahoo',
      note: `Yahoo Finance has no results for ${ticker} yet (common for recent listings) — enter the figures from the company's results by hand.`,
    };
  }
  return {
    values: y ? y.values : history[0].values,
    history,
    source: 'yahoo',
    sector: y ? y.sector : null,
    note: 'Yahoo Finance — reported quarters. Verify before relying on it.',
  };
});

/** "2026-Q3" for the calendar quarter a period-end date falls in. */
function quarterLabel(d) {
  return `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
}

/**
 * Up to the last 6 reported quarters from Yahoo's fundamentals time series,
 * newest first: [{ quarter, periodEnd, values: { [key]: { value, sign } } }].
 */
async function fetchQuarterHistory(ticker, parameters) {
  let rows;
  try {
    const period1 = new Date(Date.now() - 2.5 * 365 * 24 * 3600 * 1000);
    rows = await yfRetry(() =>
      yahooFinance.fundamentalsTimeSeries(
        ticker,
        { period1, type: 'quarterly', module: 'all' },
        YF_OPTS
      )
    );
  } catch (e) {
    console.error('stockMetrics time series error:', e && (e.stack || e.message || e));
    return [];
  }
  const byQuarter = new Map();
  (rows || []).forEach(r => {
    const raw = r.date instanceof Date ? r.date : new Date(Number(r.date) * 1000);
    if (Number.isNaN(raw.getTime())) return;
    const q = quarterLabel(raw);
    byQuarter.set(q, { ...(byQuarter.get(q) || {}), ...r, periodEnd: raw.toISOString() });
  });
  const round = v => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
  return [...byQuarter.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, 6)
    .map(([quarter, r]) => {
      const income = r.netIncome ?? r.netIncomeCommonStockholders;
      const revenue = r.totalRevenue ?? r.operatingRevenue;
      const equity = r.stockholdersEquity;
      const raw = {
        revenue: revenue != null ? revenue / CR : null,
        netProfit: income != null ? income / CR : null,
        debt: r.totalDebt != null ? r.totalDebt / CR : null,
        totalAssets: r.totalAssets != null ? r.totalAssets / CR : null,
        // Annualised from the quarter so it compares with yearly ROE levels.
        roe: income != null && equity ? ((income * 4) / equity) * 100 : null,
        eps: r.dilutedEPS ?? r.basicEPS ?? null,
        peRatio: null, // price-based; only known for the latest quarter
        debtToEquity: r.totalDebt != null && equity ? r.totalDebt / equity : null,
      };
      const values = {};
      parameters.forEach(p => {
        values[p.key] = { value: round(raw[p.key]), sign: '' };
      });
      return { quarter, periodEnd: r.periodEnd, values };
    })
    .filter(h => Object.values(h.values).some(v => v.value != null));
}

function emptyValues(parameters) {
  const values = {};
  parameters.forEach(p => {
    values[p.key] = { value: null, sign: '' };
  });
  return values;
}

const num = v =>
  typeof v === 'number' && !Number.isNaN(v) ? v : v && typeof v.raw === 'number' ? v.raw : null;

/** Map Yahoo Finance quoteSummary data onto the requested parameter keys. */
async function fetchFromYahoo(ticker, parameters) {
  const modules = [
    'incomeStatementHistoryQuarterly',
    'balanceSheetHistoryQuarterly',
    'financialData',
    'defaultKeyStatistics',
    'summaryDetail',
    'summaryProfile',
    'price',
  ];
  let qs;
  try {
    qs = await yfRetry(() => yahooFinance.quoteSummary(ticker, { modules }, YF_OPTS));
  } catch (e) {
    console.error('stockMetrics yahoo error:', e && (e.stack || e.message || e));
    return null;
  }
  if (!qs) return null;

  const incQ = (qs.incomeStatementHistoryQuarterly?.incomeStatementHistory || [])[0] || {};
  const balQ = (qs.balanceSheetHistoryQuarterly?.balanceSheetStatements || [])[0] || {};
  const fin = qs.financialData || {};
  const ks = qs.defaultKeyStatistics || {};
  const sd = qs.summaryDetail || {};
  const price = qs.price || {};
  const profile = qs.summaryProfile || {};

  const debtAbs =
    num(fin.totalDebt) != null
      ? num(fin.totalDebt)
      : (num(balQ.shortLongTermDebt) || 0) + (num(balQ.longTermDebt) || 0) || null;

  // Values that are absolute currency get converted to crore; ratios/EPS as-is.
  const raw = {
    revenue: num(incQ.totalRevenue) != null ? num(incQ.totalRevenue) / CR : null,
    netProfit: num(incQ.netIncome) != null ? num(incQ.netIncome) / CR : null,
    debt: debtAbs != null ? debtAbs / CR : null,
    totalAssets: num(balQ.totalAssets) != null ? num(balQ.totalAssets) / CR : null,
    roe: num(fin.returnOnEquity) != null ? num(fin.returnOnEquity) * 100 : null,
    eps: num(ks.trailingEps),
    peRatio: num(sd.trailingPE) != null ? num(sd.trailingPE) : num(price.trailingPE),
    // Yahoo returns debt/equity as a percentage number (e.g. 45.2); express as a ratio.
    debtToEquity: num(fin.debtToEquity) != null ? num(fin.debtToEquity) / 100 : null,
  };

  const values = {};
  parameters.forEach(p => {
    const v = raw[p.key];
    values[p.key] =
      v == null || Number.isNaN(v)
        ? { value: null, sign: '' }
        : { value: Math.round(v * 100) / 100, sign: '' };
  });
  return { values, sector: profile.sector || null };
}

/**
 * companyProfiles({ tickers }) -> { profiles: { [ticker]: { name, sector, industry } } }
 * Name/sector/industry from Yahoo (summaryProfile, no key) for the Sectors tab.
 * Read-only: the client saves what it gets, under its own Firestore rules.
 */
exports.companyProfiles = onCall({ timeoutSeconds: 120 }, async request => {
  requireAuth(request);
  const tickers = [
    ...new Set(((request.data && request.data.tickers) || []).map(t => String(t).trim())),
  ]
    .filter(Boolean)
    .slice(0, 80);
  const profiles = {};
  const one = async ticker => {
    try {
      const qs = await yfRetry(() =>
        yahooFinance.quoteSummary(ticker, { modules: ['summaryProfile', 'price'] }, YF_OPTS)
      );
      const prof = (qs && qs.summaryProfile) || {};
      const price = (qs && qs.price) || {};
      const type = price.quoteType;
      const name = price.longName || price.shortName || '';
      const sector = prof.sector || (type === 'ETF' || type === 'MUTUALFUND' ? 'ETFs & Funds' : '');
      if (sector || name) {
        profiles[ticker] = { name, sector, industry: prof.industry || '' };
      }
    } catch (e) {
      console.warn('companyProfiles', ticker, e && e.message);
    }
  };
  // A few at a time to stay polite with Yahoo.
  for (let i = 0; i < tickers.length; i += 5) {
    await Promise.all(tickers.slice(i, i + 5).map(one));
  }
  return { profiles };
});

/**
 * searchSymbols — typeahead company/ticker search across US + India (and other)
 * exchanges via Yahoo Finance's direct unauthenticated search endpoint (no crumb,
 * no API key, avoids yahoo-finance2 HTTP 429 on Cloud Functions). Ranks India
 * and US exchanges first.
 */
exports.searchSymbols = onCall(async request => {
  requireAuth(request);
  const q = ((request.data && request.data.query) || '').trim().slice(0, 60);
  if (q.length < 2) return { results: [] };

  const hosts = ['query2.finance.yahoo.com', 'query1.finance.yahoo.com'];
  let res = null;
  let lastErr = null;
  for (let i = 0; i < hosts.length; i += 1) {
    const url =
      `https://${hosts[i]}/v1/finance/search?quotesCount=20&newsCount=0&listsCount=0` +
      `&q=${encodeURIComponent(q)}`;
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': YF_BROWSER_UA },
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) throw new Error(`upstream ${r.status}`);
      res = await r.json();
      break;
    } catch (e) {
      lastErr = e;
    }
  }
  if (!res) {
    console.error('searchSymbols yahoo error:', lastErr && (lastErr.stack || lastErr.message));
    throw new HttpsError(
      'unavailable',
      `Search failed: ${(lastErr && lastErr.message) || 'Yahoo Finance unavailable'}`
    );
  }

  // Map Yahoo exchange codes to friendly labels (India: NSI=NSE, BSE; US: NMS/NGM=NASDAQ, NYQ=NYSE).
  const LABEL = {
    NMS: 'NASDAQ',
    NGM: 'NASDAQ',
    NCM: 'NASDAQ',
    NYQ: 'NYSE',
    PCX: 'NYSE',
    ASE: 'AMEX',
    NSI: 'NSE',
    BSE: 'BSE',
  };
  const PRIORITY = ['NSE', 'BSE', 'NASDAQ', 'NYSE', 'AMEX'];
  const rank = ex => {
    const i = PRIORITY.indexOf(ex);
    return i === -1 ? 99 : i;
  };
  const inferMarket = (symbol, exchange) => {
    const s = String(symbol || '').toUpperCase();
    if (s.endsWith('.NS') || s.endsWith('.BO') || exchange === 'NSE' || exchange === 'BSE') {
      return { market: 'IN', currency: 'INR', ticker: s.replace(/\.(NS|BO)$/, '') };
    }
    if (!s.includes('.') && ['NASDAQ', 'NYSE', 'AMEX'].includes(exchange)) {
      return { market: 'US', currency: 'USD', ticker: s };
    }
    return {
      market: s.includes('.') ? 'OTHER' : 'US',
      currency: s.includes('.') ? '' : 'USD',
      ticker: s.split('.')[0],
    };
  };

  const results = (res.quotes || [])
    .filter(x => x.symbol && x.quoteType !== 'ALTSYMBOL')
    .map(x => {
      const exchange = LABEL[x.exchange] || x.exchDisp || x.exchange || '';
      const meta = inferMarket(x.symbol, exchange);
      return {
        symbol: String(x.symbol).toUpperCase(),
        ticker: meta.ticker,
        name: x.shortname || x.longname || x.symbol,
        exchange,
        market: meta.market,
        currency: meta.currency,
        sector: x.sectorDisp || x.sector || '',
        type: x.typeDisp || x.quoteType || '',
      };
    })
    .sort((a, b) => rank(a.exchange) - rank(b.exchange));

  return { results };
});

/**
 * Delete a user's profile document when their Auth account is deleted.
 *
 * Auth and Firestore are separate stores, so removing someone from
 * Authentication otherwise leaves User/{uid} behind: they keep appearing in
 * Roles Management, and their old role and card grants would be inherited by
 * anyone who later signs up with that address.
 *
 * Auth triggers are a v1 API — the callables above are v2, and the two coexist
 * in one codebase. To clean up documents for accounts already deleted before
 * this deployed, run firestore/pruneDeletedUsers.js once.
 */
exports.cleanupUserProfile = functionsV1.auth.user().onDelete(async user => {
  try {
    await db.doc(`User/${user.uid}`).delete();
    console.log(`Deleted User/${user.uid} after auth account removal.`);
  } catch (e) {
    // Never throw: a failed cleanup must not retry-loop on account deletion.
    console.error(`Failed to delete User/${user.uid}:`, e);
  }
});

/* ------------------------------------------------------------------------- *
 * Website analytics (GA4) for the employee-dashboard Analytics card.
 *
 * Who may read which site is decided HERE, not in the browser: admins and
 * above see every project; an employee needs the `analytics` dashboard card
 * (User/{uid}.cardAccess) AND the project in User/{uid}.analyticsProjects.
 *
 * GA4 property IDs live in Firestore at analyticsConfig/properties as
 * { anddhen: '123456789', indimitra: '987654321' } (admins set them from the
 * card). The functions' runtime service account must be added as a Viewer on
 * each GA4 property, and the Google Analytics Data API enabled — see README.
 *
 * Keep ANALYTICS_PROJECTS in step with src/services/analytics/projects.js.
 * ------------------------------------------------------------------------- */
const ANALYTICS_PROJECTS = ['anddhen', 'indimitra'];
const ANALYTICS_RANGES = [1, 7, 14, 28, 90, 180, 365];
let gaClient = null;
const ga = () => {
  if (!gaClient) gaClient = new BetaAnalyticsDataClient();
  return gaClient;
};

function isAdminRole(role) {
  return role === 'admin' || role === 'superadmin';
}

async function assertAnalyticsAccess(request, project) {
  const snap = await db.doc(`User/${request.auth.uid}`).get();
  const data = snap.exists ? snap.data() : {};
  const role = data.role || 'user';
  if (isAdminRole(role)) return;
  const cards = Array.isArray(data.cardAccess) ? data.cardAccess : [];
  const projects = Array.isArray(data.analyticsProjects) ? data.analyticsProjects : [];
  if (role === 'employee' && cards.includes('analytics') && projects.includes(project)) return;
  throw new HttpsError(
    'permission-denied',
    `You have not been given access to ${project} analytics.`
  );
}

const gaNum = v => Number(v || 0);

/** One GA4 runReport, rows flattened to { dims: [...], metrics: [...] }. */
async function gaReport(property, body) {
  const [res] = await ga().runReport({ property: `properties/${property}`, ...body });
  return (res.rows || []).map(r => ({
    dims: (r.dimensionValues || []).map(d => d.value),
    metrics: (r.metricValues || []).map(m => gaNum(m.value)),
  }));
}

const KPI_METRICS = [
  'activeUsers',
  'newUsers',
  'sessions',
  'screenPageViews',
  'averageSessionDuration',
  'bounceRate',
];

function kpiRow(row) {
  const out = {};
  KPI_METRICS.forEach((name, i) => {
    out[name] = row ? row.metrics[i] : 0;
  });
  return out;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isoOf = d => d.toISOString().slice(0, 10);
const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return isoOf(d);
};

/** Resolve { days } or { startDate, endDate } into current + previous GA4 ranges. */
function resolveRanges(data) {
  const { startDate, endDate } = data || {};
  if (ISO_DATE.test(startDate || '') && ISO_DATE.test(endDate || '') && startDate <= endDate) {
    const span =
      Math.round((new Date(`${endDate}T00:00:00Z`) - new Date(`${startDate}T00:00:00Z`)) / 864e5) +
      1;
    if (span > 731) throw new HttpsError('invalid-argument', 'Custom range is limited to 2 years.');
    return {
      days: span,
      current: { startDate, endDate, name: 'current' },
      previous: {
        startDate: addDays(startDate, -span),
        endDate: addDays(startDate, -1),
        name: 'previous',
      },
    };
  }
  const days = ANALYTICS_RANGES.includes(Number(data?.days)) ? Number(data.days) : 28;
  return {
    days,
    current: { startDate: `${days}daysAgo`, endDate: 'today', name: 'current' },
    previous: { startDate: `${days * 2}daysAgo`, endDate: `${days + 1}daysAgo`, name: 'previous' },
  };
}

// Client filter key -> GA4 dimension + match type.
const FILTER_DIMS = {
  device: ['deviceCategory', 'EXACT'],
  country: ['country', 'EXACT'],
  channel: ['sessionDefaultChannelGroup', 'EXACT'],
  browser: ['browser', 'EXACT'],
  page: ['pagePath', 'CONTAINS'],
};

function buildDimensionFilter(filters) {
  const expressions = Object.entries(FILTER_DIMS)
    .map(([key, [fieldName, matchType]]) => {
      const value = String((filters && filters[key]) || '')
        .trim()
        .slice(0, 200);
      if (!value) return null;
      return {
        filter: { fieldName, stringFilter: { matchType, value, caseSensitive: false } },
      };
    })
    .filter(Boolean);
  return expressions.length ? { andGroup: { expressions } } : undefined;
}

const toIso = ymd => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;

exports.websiteAnalytics = onCall(async request => {
  requireAuth(request);
  const { project } = request.data || {};
  if (!ANALYTICS_PROJECTS.includes(project)) {
    throw new HttpsError('invalid-argument', 'Unknown analytics project.');
  }
  await assertAnalyticsAccess(request, project);
  const { days, current, previous } = resolveRanges(request.data);
  const limit = Math.min(Math.max(Number(request.data?.limit) || 10, 3), 50);
  const dimensionFilter = buildDimensionFilter(request.data?.filters);
  const base = dimensionFilter ? { dimensionFilter } : {};

  const cfg = await db.doc('analyticsConfig/properties').get();
  const property = String((cfg.exists && cfg.data()[project]) || '').trim();
  if (!/^\d+$/.test(property)) {
    return { project, days, configured: false };
  }

  const metrics = KPI_METRICS.map(name => ({ name }));
  const dailyMetrics = ['activeUsers', 'newUsers', 'sessions', 'screenPageViews'].map(name => ({
    name,
  }));
  const breakdown = (dimension, metric) =>
    gaReport(property, {
      ...base,
      dateRanges: [current],
      dimensions: [{ name: dimension }],
      // GA4 rejects a request that names the same metric twice, so only add
      // the users column when it isn't already the ranking metric.
      metrics:
        metric === 'activeUsers' ? [{ name: metric }] : [{ name: metric }, { name: 'activeUsers' }],
      orderBys: [{ metric: { metricName: metric }, desc: true }],
      limit,
    });
  const daySeries = range =>
    gaReport(property, {
      ...base,
      dateRanges: [range],
      dimensions: [{ name: 'date' }],
      metrics: dailyMetrics,
      orderBys: [{ dimension: { dimensionName: 'date' } }],
    });

  try {
    const [
      cur,
      prev,
      daily,
      prevDaily,
      pages,
      landing,
      sources,
      countries,
      devices,
      browsers,
      events,
    ] = await Promise.all([
      gaReport(property, { ...base, dateRanges: [current], metrics }),
      gaReport(property, { ...base, dateRanges: [previous], metrics }),
      daySeries(current),
      daySeries(previous),
      breakdown('pagePath', 'screenPageViews'),
      breakdown('landingPage', 'sessions'),
      breakdown('sessionDefaultChannelGroup', 'sessions'),
      breakdown('country', 'activeUsers'),
      breakdown('deviceCategory', 'activeUsers'),
      breakdown('browser', 'activeUsers'),
      breakdown('eventName', 'eventCount'),
    ]);
    const toDay = r => ({
      date: toIso(r.dims[0]),
      users: r.metrics[0],
      newUsers: r.metrics[1],
      sessions: r.metrics[2],
      views: r.metrics[3],
    });
    const rows = (list, labelKey, valueKey) =>
      list.map(r => ({
        [labelKey]: r.dims[0],
        [valueKey]: r.metrics[0],
        // Breakdowns ranked by activeUsers carry a single metric column.
        users: r.metrics.length > 1 ? r.metrics[1] : r.metrics[0],
      }));
    return {
      project,
      days,
      configured: true,
      filtered: !!dimensionFilter,
      totals: kpiRow(cur[0]),
      previous: kpiRow(prev[0]),
      // GA4 returns YYYYMMDD; hand the client ISO dates.
      daily: daily.map(toDay),
      previousDaily: prevDaily.map(toDay),
      topPages: rows(pages, 'path', 'views'),
      landingPages: rows(landing, 'path', 'sessions'),
      topSources: rows(sources, 'channel', 'sessions'),
      countries: rows(countries, 'country', 'users'),
      devices: rows(devices, 'device', 'users'),
      browsers: rows(browsers, 'browser', 'users'),
      events: rows(events, 'event', 'count'),
    };
  } catch (e) {
    console.error(`websiteAnalytics(${project}) failed:`, e);
    const msg = String((e && e.message) || e);
    if (
      /has not been used in project|SERVICE_DISABLED|API has not been used|it is disabled/i.test(
        msg
      )
    ) {
      throw new HttpsError(
        'failed-precondition',
        'The Google Analytics Data API is not enabled for this Google Cloud project yet.'
      );
    }
    if (/PERMISSION_DENIED|does not have sufficient permissions/i.test(msg)) {
      throw new HttpsError(
        'failed-precondition',
        'The analytics service account has no access to this GA4 property yet. Add it as a Viewer in Google Analytics.'
      );
    }
    if (/NOT_FOUND|property.*not found/i.test(msg)) {
      throw new HttpsError(
        'failed-precondition',
        `GA4 property ${property} was not found. Check the property ID saved for ${project}.`
      );
    }
    // Pass Google's own reason through (it names the bad metric, filter or
    // quota), so the card says what's wrong instead of a bare INTERNAL.
    throw new HttpsError(
      'internal',
      `Google Analytics rejected the request: ${msg.replace(/^\d+\s+[A-Z_]+:\s*/, '').slice(0, 300)}`
    );
  }
});

/* ---------------------------------------------------------------------------
 * Public philanthropy (APS) transactions for the /aps page.
 *
 * Anyone can call this without signing in, so it never returns a stored name
 * unless that person agreed to be shown (`sender_name_public` /
 * `receiver_name_public` set on the transaction by an admin). Everyone else is
 * masked here, on the server, so full names never reach the browser. Only the
 * fields the public table needs are returned.
 * ------------------------------------------------------------------------- */
const PUBLIC_APS_LIMIT = 500;

function maskPublicName(name) {
  const words = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return 'Anonymous';
  return words.map(w => `${w[0].toUpperCase()}****`).join(' ');
}

function publicName(name, isPublic) {
  const clean = String(name || '').trim();
  return isPublic === true && clean ? clean : maskPublicName(clean);
}

exports.publicApsTransactions = onCall(async () => {
  const snap = await db.collection('transactions').where('subsidiary', '==', 'APS').get();
  const rows = snap.docs
    .map(doc => ({ id: doc.id, ...doc.data() }))
    .filter(t => !t.deleted)
    .sort((a, b) => new Date(b.transaction_datetime) - new Date(a.transaction_datetime))
    .slice(0, PUBLIC_APS_LIMIT);

  return rows.map(t => {
    const credited = Number(t.credited_amount) || 0;
    const debited = Number(t.debited_amount) || 0;
    return {
      id: String(t.id),
      sender: publicName(t.sender_name, t.sender_name_public),
      receiver: publicName(t.receiver_name, t.receiver_name_public),
      credit: credited > 0,
      amount: credited > 0 ? credited : debited,
      date: t.transaction_datetime || null,
    };
  });
});

/* ---------------------------------------------------------------------------
 * stockPrices — latest traded price (LTP) for every stock on the Stocks card
 * (Trade Journal trades + Company Analysis companies), via Yahoo Finance (no
 * API key).
 *
 * Fetched only when someone opens the page: the first call after 07:30 IST
 * and after 16:30 IST refreshes from Yahoo; every other call returns the
 * saved prices. Signed-in users can force a refresh (button), rate-limited.
 * Only the latest prices are kept (one doc, overwritten) — no history.
 * ------------------------------------------------------------------------- */
const PRICES_DOC = 'stockPrices/latest';
const IST_MS = 5.5 * 60 * 60 * 1000;
const REFRESH_TIMES_IST = [
  [7, 30],
  [16, 30],
];
const FORCE_COOLDOWN_MS = 2 * 60 * 1000;
const FETCH_LOCK_MS = 60 * 1000;

// Journal market id -> Yahoo suffix for tickers saved without one.
const MARKET_SUFFIX = {
  IN: 'NS',
  GB: 'L',
  CA: 'TO',
  AU: 'AX',
  CH: 'SW',
  JP: 'T',
  HK: 'HK',
  CN: 'SS',
  SG: 'SI',
  KR: 'KS',
  TW: 'TW',
  BR: 'SA',
  MX: 'MX',
  ZA: 'JO',
  AE: 'AD',
  SA: 'SR',
};

/** Most recent 07:30 / 16:30 IST at or before `now` (ms since epoch). */
function lastRefreshBoundary(now) {
  const ist = new Date(now + IST_MS); // read with getUTC* = IST wall clock
  const candidates = [];
  for (let back = 0; back <= 1; back += 1) {
    REFRESH_TIMES_IST.forEach(([h, m]) => {
      const t =
        Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() - back, h, m) - IST_MS;
      if (t <= now) candidates.push(t);
    });
  }
  return Math.max(...candidates);
}

function yahooSymbolForTrade(t) {
  const ticker = String(t.ticker || '')
    .trim()
    .toUpperCase();
  if (!ticker) return null;
  if (ticker.includes('.') || ticker.includes('-')) return ticker;
  if (t.market === 'US') return ticker;
  if (t.market === 'OTHER') {
    const cur = String(t.currency || 'USD').toUpperCase();
    return `${ticker}-${cur === 'USDT' ? 'USD' : cur}`; // crypto, e.g. BTC-USD
  }
  const suffix = MARKET_SUFFIX[t.market];
  return suffix ? `${ticker}.${suffix}` : null; // EU etc. need an explicit suffix
}

function yahooSymbolForCompany(c) {
  const ticker = String(c.ticker || '')
    .trim()
    .toUpperCase();
  if (!ticker) return null;
  if (ticker.includes('.')) return ticker;
  const ex = String(c.exchange || '').toUpperCase();
  if (ex === 'NSE') return `${ticker}.NS`;
  if (ex === 'BSE') return `${ticker}.BO`;
  return ticker;
}

function quoteToPrice(q) {
  let price = num(q.regularMarketPrice);
  if (price == null) return null;
  let prev = num(q.regularMarketPreviousClose);
  let currency = q.currency || '';
  if (currency === 'GBp' || currency === 'GBX') {
    // London quotes are in pence.
    price /= 100;
    prev = prev != null ? prev / 100 : null;
    currency = 'GBP';
  }
  const at = q.regularMarketTime ? new Date(q.regularMarketTime).getTime() : null;
  return {
    price,
    prevClose: prev,
    changePct: num(q.regularMarketChangePercent),
    currency: String(currency).toUpperCase(),
    marketTime: Number.isFinite(at) ? at : null,
  };
}

/** One symbol's price from Yahoo's chart endpoint (no crumb/cookie needed). */
async function fetchChartPrice(symbol) {
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
    '?range=1d&interval=1d';
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; AnddhenStocks/1.0)' },
        signal: AbortSignal.timeout(8000),
      });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`upstream ${r.status}`);
      const meta = (await r.json())?.chart?.result?.[0]?.meta;
      if (!meta) return null;
      const prev = num(meta.chartPreviousClose) ?? num(meta.previousClose);
      const price = num(meta.regularMarketPrice);
      return quoteToPrice({
        regularMarketPrice: price,
        regularMarketPreviousClose: prev,
        regularMarketChangePercent: price != null && prev ? ((price - prev) / prev) * 100 : null,
        currency: meta.currency,
        regularMarketTime: meta.regularMarketTime ? meta.regularMarketTime * 1000 : null,
      });
    } catch (e) {
      if (attempt === 1) console.error(`stockPrices chart ${symbol}:`, e && (e.message || e));
      await new Promise(res => setTimeout(res, 800));
    }
  }
  return null;
}

async function fetchQuotes(symbols) {
  const out = {};
  // Chart endpoint, a few symbols at a time.
  for (let i = 0; i < symbols.length; i += 6) {
    const chunk = symbols.slice(i, i + 6);
    const got = await Promise.all(chunk.map(fetchChartPrice));
    chunk.forEach((sym, j) => {
      if (got[j]) out[sym.toUpperCase()] = got[j];
    });
  }
  // Fallback for anything the chart endpoint missed: the batch quote API.
  const rest = symbols.filter(sym => !out[sym.toUpperCase()]);
  for (let i = 0; i < rest.length; i += 40) {
    const chunk = rest.slice(i, i + 40);
    try {
      const res = await yfRetry(() => yahooFinance.quote(chunk, {}, YF_OPTS));
      (Array.isArray(res) ? res : [res]).forEach(q => {
        const p = q && q.symbol ? quoteToPrice(q) : null;
        if (p) out[String(q.symbol).toUpperCase()] = p;
      });
    } catch (e) {
      console.error('stockPrices yahoo quote error:', e && (e.message || e));
    }
  }
  return out;
}

async function collectSymbols() {
  const [tradesSnap, companiesSnap] = await Promise.all([
    db.collection('trades').select('ticker', 'market', 'currency').get(),
    db.collection('stockCompanies').select('ticker', 'exchange').get(),
  ]);
  const tradeKeys = {};
  tradesSnap.forEach(d => {
    const t = d.data();
    const sym = yahooSymbolForTrade(t);
    if (sym) tradeKeys[`${t.market}:${String(t.ticker).trim().toUpperCase()}`] = sym;
  });
  const companyKeys = {};
  companiesSnap.forEach(d => {
    const sym = yahooSymbolForCompany(d.data());
    if (sym) companyKeys[d.id] = sym;
  });
  return { tradeKeys, companyKeys };
}

async function refreshPrices(ref) {
  const { tradeKeys, companyKeys } = await collectSymbols();
  const symbols = [...new Set([...Object.values(tradeKeys), ...Object.values(companyKeys)])];
  const prices = symbols.length ? await fetchQuotes(symbols) : {};

  // Indian stocks listed only on BSE: retry missing .NS symbols as .BO.
  const retry = symbols.filter(s => !prices[s] && s.endsWith('.NS'));
  if (retry.length) {
    const bo = await fetchQuotes(retry.map(s => s.replace(/\.NS$/, '.BO')));
    retry.forEach(s => {
      const hit = bo[s.replace(/\.NS$/, '.BO')];
      if (hit) prices[s] = hit;
    });
  }

  // Nothing came back at all: Yahoo is failing. Keep the last good prices and
  // don't advance fetchedAt, so the next visit tries again.
  if (symbols.length && !Object.keys(prices).length) {
    throw new Error(`Yahoo returned no prices for ${symbols.length} symbols`);
  }

  const data = {
    prices,
    tradeKeys,
    companyKeys,
    missing: symbols.filter(s => !prices[s]),
    fetchedAt: Date.now(),
    lockUntil: 0,
  };
  await ref.set(data);
  return data;
}

exports.stockPrices = onCall({ timeoutSeconds: 120 }, async request => {
  const force = request.data?.force === true;
  if (force) requireAuth(request);
  const ref = db.doc(PRICES_DOC);
  const now = Date.now();

  // Decide inside a transaction so two people opening the page together
  // trigger one Yahoo fetch, not two.
  const { cached, shouldFetch, cooldown } = await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const d = snap.exists ? snap.data() : null;
    const fetchedAt = (d && d.fetchedAt) || 0;
    const locked = d && d.lockUntil > now;
    const due = fetchedAt < lastRefreshBoundary(now);
    const forceOk = force && now - fetchedAt >= FORCE_COOLDOWN_MS;
    const go = !locked && (due || forceOk);
    if (go) tx.set(ref, { lockUntil: now + FETCH_LOCK_MS }, { merge: true });
    return {
      cached: d,
      shouldFetch: go,
      cooldown: force && !forceOk ? FORCE_COOLDOWN_MS - (now - fetchedAt) : 0,
    };
  });

  let data = cached;
  let note = '';
  if (shouldFetch) {
    try {
      data = await refreshPrices(ref);
    } catch (e) {
      console.error('stockPrices refresh failed:', e && (e.stack || e.message || e));
      await ref.set({ lockUntil: 0 }, { merge: true });
      note = 'Could not refresh prices right now; showing the last saved prices.';
    }
  } else if (cooldown > 0) {
    note = `Prices were just refreshed. Try again in ${Math.ceil(cooldown / 1000)}s.`;
  }

  const d = data || {};
  return {
    prices: d.prices || {},
    tradeKeys: d.tradeKeys || {},
    // The Stocks page is public (/ati/stocks), so guests get company prices too.
    companyKeys: d.companyKeys || {},
    missing: d.missing || [],
    fetchedAt: d.fetchedAt || null,
    refreshed: shouldFetch && !note,
    note,
  };
});

/* ---------------------------------------------------------------------------
 * stockRatings — fundamentals behind the "Anddhen rating" for every tracked
 * stock (the same symbols as stockPrices), from Yahoo (no key).
 *
 * Stores growth and ratios only — currency-free — per symbol:
 *   revenueYoY, netProfitYoY, epsYoY, assetsYoY  (%, TTM vs the year before
 *     when 8 quarters exist, else the latest quarter vs the same quarter a
 *     year ago, else the last two financial years)
 *   debtToProfit (total debt ÷ yearly net profit), roe (%), pe (x), de (x)
 * The app scores these against the thresholds saved in Parameters, so a
 * threshold change applies at once. Each symbol is refreshed at most weekly;
 * one call refreshes up to RATING_BATCH stale symbols (the app calls again
 * while `pending` > 0). Anyone may call it — the page is public — and the
 * weekly cache plus a lock bound the Yahoo traffic.
 * ------------------------------------------------------------------------- */
const RATINGS_DOC = 'stockRatings/latest';
const RATINGS_VERSION = 3;
const RATING_TTL_MS = 7 * 24 * 3600 * 1000;
const RATING_RETRY_MS = 24 * 3600 * 1000; // a symbol with no data: try again tomorrow
const RATING_BATCH = 24;
const RATING_LOCK_MS = 4 * 60 * 1000;
const DAY_MS = 24 * 3600 * 1000;

// Unauthenticated Yahoo fundamentals-timeseries fields (no crumb/cookie needed,
// works reliably from Google Cloud Functions where yahoo-finance2 gets HTTP 429).
const YF_TS_TYPES = [
  'annualOperatingRevenue',
  'quarterlyOperatingRevenue',
  'trailingOperatingRevenue',
  'annualNetIncome',
  'quarterlyNetIncome',
  'trailingNetIncome',
  'annualNetIncomeCommonStockholders',
  'quarterlyNetIncomeCommonStockholders',
  'trailingNetIncomeCommonStockholders',
  'annualTotalAssets',
  'quarterlyTotalAssets',
  'annualTotalDebt',
  'quarterlyTotalDebt',
  'annualStockholdersEquity',
  'quarterlyStockholdersEquity',
  'annualCommonStockEquity',
  'quarterlyCommonStockEquity',
  'annualOrdinarySharesNumber',
  'quarterlyOrdinarySharesNumber',
  'annualPeRatio',
  'quarterlyPeRatio',
  'annualPbRatio',
  'quarterlyPbRatio',
].join(',');

const growth = (cur, prev) =>
  cur == null || prev == null || prev === 0 ? null : ((cur - prev) / Math.abs(prev)) * 100;
const yearApart = (a, b) => {
  const d = (a.at - b.at) / DAY_MS;
  return d > 330 && d < 400;
};
const r2 = v => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);

/** Fetch annual, quarterly & trailing fundamentals directly from Yahoo query2 (no crumb). */
async function fetchYahooTimeseries(symbol, yearsBack = 4.6) {
  const nowSec = Math.floor(Date.now() / 1000);
  const period1 = nowSec - Math.floor(yearsBack * 365 * 86400);
  const hosts = ['query2.finance.yahoo.com', 'query1.finance.yahoo.com'];

  let results = null;
  for (let i = 0; i < hosts.length; i += 1) {
    const url =
      `https://${hosts[i]}/ws/fundamentals-timeseries/v1/finance/timeseries/` +
      `${encodeURIComponent(symbol)}?type=${YF_TS_TYPES}&period1=${period1}&period2=${nowSec}`;
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': YF_BROWSER_UA },
        signal: AbortSignal.timeout(10000),
      });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`timeseries ${r.status}`);
      const json = await r.json();
      results = json?.timeseries?.result || null;
      if (results) break;
    } catch (e) {
      if (i === hosts.length - 1) {
        console.warn(`yahoo timeseries ${symbol}:`, e && e.message);
      }
    }
  }
  if (!Array.isArray(results) || !results.length) return null;

  const buckets = { annual: new Map(), quarterly: new Map(), trailing: new Map() };
  let finCurrency = '';

  results.forEach(item => {
    const fullType = item?.meta?.type?.[0];
    if (!fullType) return;
    const match = /^(annual|quarterly|trailing)(.+)$/.exec(fullType);
    if (!match) return;
    const [, freq, field] = match;
    const entries = item[fullType];
    if (!Array.isArray(entries)) return;
    const map = buckets[freq];
    entries.forEach(entry => {
      if (!entry || !entry.asOfDate) return;
      const val = num(entry.reportedValue);
      if (val == null) return;
      const at = Date.parse(`${entry.asOfDate}T00:00:00Z`);
      if (Number.isNaN(at)) return;
      if (entry.currencyCode && !/Ratio$/i.test(field)) {
        finCurrency = String(entry.currencyCode).toUpperCase();
      }
      const row = map.get(entry.asOfDate) || { at, day: entry.asOfDate };
      row[field] = val;
      map.set(entry.asOfDate, row);
    });
  });

  const toRows = map =>
    [...map.values()]
      .sort((x, y) => y.at - x.at)
      .map(r => ({
        at: r.at,
        day: r.day,
        revenue: num(r.OperatingRevenue),
        income: num(r.NetIncomeCommonStockholders) ?? num(r.NetIncome),
        assets: num(r.TotalAssets),
        debt: num(r.TotalDebt),
        equity: num(r.CommonStockEquity) ?? num(r.StockholdersEquity),
        shares: num(r.OrdinarySharesNumber),
        pe: num(r.PeRatio),
        pb: num(r.PbRatio),
        eps: null,
      }));

  const q = toRows(buckets.quarterly);
  const a = toRows(buckets.annual);
  const t = toRows(buckets.trailing);

  // Derive split-adjusted EPS per period using that period's (or nearest) share count.
  const sharePoints = [...q, ...a]
    .filter(r => r.shares != null && r.shares > 0)
    .sort((x, y) => y.at - x.at);
  const sharesFor = at => {
    if (!sharePoints.length) return null;
    let best = sharePoints[0];
    let bestDist = Math.abs(best.at - at);
    for (let i = 1; i < sharePoints.length; i += 1) {
      const dist = Math.abs(sharePoints[i].at - at);
      if (dist < bestDist) {
        best = sharePoints[i];
        bestDist = dist;
      }
    }
    return best.shares;
  };
  [q, a, t].forEach(list => {
    list.forEach(r => {
      if (r.income != null) {
        const sh = r.shares > 0 ? r.shares : sharesFor(r.at);
        if (sh > 0) r.eps = r.income / sh;
      }
    });
  });

  const latestShares = sharePoints[0] ? sharePoints[0].shares : null;
  if (!q.length && !a.length && !t.length) return null;
  return { q, a, t, finCurrency, latestShares };
}

/** Pick the newest non-null row across quarterly and annual series by date. */
function latestOf(q, a, key) {
  const rq = (q || []).find(x => x[key] != null) || null;
  const ra = (a || []).find(x => x[key] != null) || null;
  if (rq && ra) return rq.at >= ra.at ? rq : ra;
  return rq || ra || null;
}

/** Detect pre-demerger / shell-company annual figures that are orders of magnitude below current quarters. */
function isShellAnnual(q, a, key) {
  const latestQ = (q || []).find(x => x[key] != null);
  const latestA = (a || []).find(x => x[key] != null);
  if (!latestQ || !latestA || latestQ.at <= latestA.at) return false;
  return Math.abs(latestQ[key]) > 0 && Math.abs(latestA[key]) * 100 < Math.abs(latestQ[key]);
}

/** Latest trailing-12-month net income: Yahoo TTM, else 4Q sum, else latest annual. */
function latestTtmIncome(q, a, t) {
  const rt = (t || []).find(x => x.income != null);
  const ra = (a || []).find(x => x.income != null);
  if (rt && (!ra || rt.at >= ra.at)) return { value: rt.income, source: 'TTM (Yahoo)' };
  if (
    q.length >= 4 &&
    q.slice(0, 4).every(x => x.income != null) &&
    (q[0].at - q[3].at) / DAY_MS < 300
  ) {
    return { value: q.slice(0, 4).reduce((s, x) => s + x.income, 0), source: 'TTM (4Q sum)' };
  }
  if (ra && !isShellAnnual(q, a, 'income')) return { value: ra.income, source: 'Annual FY' };
  return null;
}

/** Year-on-year growth of a flow (revenue, profit, EPS): TTM, else quarter, else annual. */
function flowYoY(q, a, t, key) {
  const has = (list, n) => list.length >= n && list.slice(0, n).every(x => x[key] != null);
  if (t && t.length >= 2 && t[0][key] != null) {
    const prevT = t.find(x => x !== t[0] && x[key] != null && yearApart(t[0], x));
    if (prevT) return { value: r2(growth(t[0][key], prevT[key])), basis: 'TTM', asOf: t[0].day };
  }
  if (has(q, 8) && yearApart(q[0], q[4])) {
    const sum = (from, to) => q.slice(from, to).reduce((s, x) => s + x[key], 0);
    return { value: r2(growth(sum(0, 4), sum(4, 8))), basis: 'TTM', asOf: q[0].day };
  }
  const prevQ = q[0] && q[0][key] != null && q.find(x => x !== q[0] && yearApart(q[0], x));
  if (prevQ && prevQ[key] != null) {
    return { value: r2(growth(q[0][key], prevQ[key])), basis: 'quarter', asOf: q[0].day };
  }
  if (has(a, 2) && !isShellAnnual(q, a, key)) {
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
  if (a.length >= 2 && a[0][key] != null && a[1][key] != null && !isShellAnnual(q, a, key)) {
    return { value: r2(growth(a[0][key], a[1][key])), basis: 'year', asOf: a[0].day };
  }
  return null;
}

/** Fetch Yahoo chart metadata (instrumentType, firstTradeDate, name) to diagnose missing data. */
async function fetchChartMeta(symbol) {
  const url =
    `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
    '?range=1d&interval=1d';
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': YF_BROWSER_UA },
      signal: AbortSignal.timeout(6000),
    });
    if (r.status === 404) return { notFound: true };
    if (!r.ok) return { error: `HTTP ${r.status}` };
    const meta = (await r.json())?.chart?.result?.[0]?.meta;
    return meta ? { meta } : { notFound: true };
  } catch (e) {
    return { error: e && e.message ? e.message : 'Network error' };
  }
}

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
function fmtIsoDateShort(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return iso || '';
  const mon = MONTHS_SHORT[Number(m[2]) - 1] || m[2];
  return `${mon} ${Number(m[3])}, ${m[1]}`;
}

/** Explain why Yahoo Finance returned no financial statements for a symbol. */
async function diagnoseMissingFundamentals(symbol) {
  let info = await fetchChartMeta(symbol);
  if ((info.notFound || !info.meta) && symbol.endsWith('.NS')) {
    const bo = await fetchChartMeta(symbol.replace(/\.NS$/, '.BO'));
    if (bo.meta) info = bo;
  }
  if (info.error) {
    return {
      code: 'fetch_error',
      text: 'Could not reach Yahoo Finance right now — try again later.',
    };
  }
  if (info.notFound || !info.meta) {
    return { code: 'not_found', text: 'Ticker not found on Yahoo Finance.' };
  }
  const meta = info.meta;
  const instType = String(meta.instrumentType || '').toUpperCase();
  const label = `${meta.longName || ''} ${meta.shortName || ''}`.trim();
  const looksLikeEtf =
    instType === 'ETF' ||
    instType === 'MUTUALFUND' ||
    /\b(ETF|BEES|FUND|INDEX FUND|GOLD ETF|SILVER ETF)\b/i.test(label) ||
    /(BEES|ETF|SBIGOLD|GOLDBEES|SILVERBEES|NIFTYBEES|BANKBEES|JUNIORBEES)\.(NS|BO)$/i.test(symbol);
  if (looksLikeEtf) {
    return {
      code: 'etf',
      text: "ETF / fund — company financial statements don't apply.",
    };
  }
  if (instType && instType !== 'EQUITY') {
    return {
      code: 'non_equity',
      text: "Not a company equity — financial statements don't apply.",
    };
  }
  const ftdSec = num(meta.firstTradeDate);
  if (ftdSec != null && ftdSec > 0) {
    const ftdMs = ftdSec * 1000;
    const ageDays = (Date.now() - ftdMs) / DAY_MS;
    if (ageDays >= -7 && ageDays <= 180) {
      const listedOn = new Date(ftdMs).toISOString().slice(0, 10);
      return {
        code: 'recent_ipo',
        listedOn,
        text: `Recently listed (${fmtIsoDateShort(listedOn)}) — Yahoo Finance hasn't published financial statements yet.`,
      };
    }
  }
  return {
    code: 'no_statements',
    text: 'Yahoo Finance has no financial statements for this stock yet.',
  };
}

async function fetchRatingMetrics(symbol, liveQuote) {
  const now = Date.now();
  const [ts, chartQuote] = await Promise.all([
    fetchYahooTimeseries(symbol, 4.6),
    liveQuote ? Promise.resolve(liveQuote) : fetchChartPrice(symbol).catch(() => null),
  ]);
  if (!ts) return null;
  const { q, a, t, finCurrency, latestShares } = ts;

  const ttmInc = latestTtmIncome(q, a, t);
  const ttmIncome = ttmInc ? ttmInc.value : null;
  const debtRow = latestOf(q, a, 'debt');
  const equityRow = latestOf(q, a, 'equity');
  const debt = debtRow ? debtRow.debt : null;
  const equity = equityRow ? equityRow.equity : null;

  let debtToProfit = null;
  if (debt != null && ttmIncome != null) {
    // Loss-making with debt can't pay it back from profit: mark as very high.
    debtToProfit = ttmIncome > 0 ? r2(debt / ttmIncome) : debt > 0 ? 999 : 0;
  }

  // Live P/E from current price ÷ TTM EPS (FX-adjusted if needed), else latest reported P/E.
  let peVal = null;
  let peReason = null;
  const quote = chartQuote || null;
  const price = quote && quote.price > 0 ? quote.price : null;
  const priceCurrency = String((quote && quote.currency) || '').toUpperCase();
  if (price != null && ttmIncome != null && ttmIncome > 0 && latestShares > 0) {
    let fxRate = 1;
    if (finCurrency && priceCurrency && finCurrency !== priceCurrency) {
      const fx = await fetchChartPrice(`${finCurrency}${priceCurrency}=X`).catch(() => null);
      if (fx && fx.price > 0) fxRate = fx.price;
      else fxRate = null;
    }
    if (fxRate != null) {
      const ttmEps = (ttmIncome / latestShares) * fxRate;
      if (ttmEps > 0) peVal = r2(price / ttmEps);
    }
  }
  if (peVal == null && !(ttmIncome != null && ttmIncome <= 0)) {
    const peRow = latestOf(q, a, 'pe');
    if (peRow && peRow.pe > 0) peVal = r2(peRow.pe);
  }
  if (peVal == null && ttmIncome != null && ttmIncome <= 0) {
    peReason = 'Loss-making (negative TTM EPS)';
  }

  const out = {
    revenueYoY: flowYoY(q, a, t, 'revenue'),
    netProfitYoY: flowYoY(q, a, t, 'income'),
    epsYoY: flowYoY(q, a, t, 'eps'),
    assetsYoY: stockYoY(q, a, 'assets'),
    debtToProfit: debtToProfit == null ? null : { value: debtToProfit },
    roe: ttmIncome != null && equity > 0 ? { value: r2((ttmIncome / equity) * 100) } : null,
    pe: peVal != null ? { value: peVal } : null,
    de: debt != null && equity > 0 ? { value: r2(debt / equity) } : null,
  };
  Object.keys(out).forEach(k => {
    if (!out[k] || out[k].value == null) out[k] = null;
  });
  const found = Object.values(out).filter(Boolean).length;
  if (!found) return null;
  const extra = peReason ? { peReason } : {};
  return { ...out, ...extra, at: now, v: RATINGS_VERSION };
}

exports.stockRatings = onCall({ timeoutSeconds: 300, memory: '512MiB' }, async () => {
  const ref = db.doc(RATINGS_DOC);
  const now = Date.now();
  const pricesSnap = await db.doc(PRICES_DOC).get();
  const p = pricesSnap.exists ? pricesSnap.data() : {};
  const priceMap = p.prices || {};
  const symbols = [
    ...new Set([...Object.values(p.tradeKeys || {}), ...Object.values(p.companyKeys || {})]),
  ];

  const { cached, todo } = await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const d = snap.exists ? snap.data() : {};
    const ratings = d.ratings || {};
    const stale = symbols.filter(s => {
      const r = ratings[s];
      if (!r || (r.v || 1) < RATINGS_VERSION) return true;
      return now - (r.at || 0) > (r.empty ? RATING_RETRY_MS : RATING_TTL_MS);
    });
    const locked = d.lockUntil > now;
    const batch = locked ? [] : stale.slice(0, RATING_BATCH);
    if (batch.length) tx.set(ref, { lockUntil: now + RATING_LOCK_MS }, { merge: true });
    return { cached: d, todo: { batch, stale: stale.length, locked } };
  });

  let ratings = cached.ratings || {};
  if (todo.batch.length) {
    const fresh = {};
    const queue = [...todo.batch];
    const worker = async () => {
      while (queue.length) {
        const s = queue.shift();
        const liveQuote = priceMap[s] || null;
        let m = null;
        try {
          m = await fetchRatingMetrics(s, liveQuote);
          if (!m && s.endsWith('.NS')) {
            m = await fetchRatingMetrics(s.replace(/\.NS$/, '.BO'), liveQuote);
          }
        } catch (e) {
          console.warn('stockRatings', s, e && e.message);
        }
        if (m) {
          fresh[s] = m;
        } else {
          const reason = await diagnoseMissingFundamentals(s);
          fresh[s] = { empty: true, reason, at: Date.now(), v: RATINGS_VERSION };
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    ratings = { ...ratings, ...fresh };
    // Drop symbols no longer tracked.
    const keep = new Set(symbols);
    Object.keys(ratings).forEach(s => {
      if (!keep.has(s)) delete ratings[s];
    });
    await ref.set({ ratings, updatedAt: Date.now(), lockUntil: 0 });
  }
  return {
    ratings,
    pending: Math.max(0, todo.stale - todo.batch.length),
    busy: todo.locked,
  };
});

/* ---------------------------------------------------------------------------
 * stockGraham — daily Benjamin Graham valuation inputs for one stock, fetched
 * on-demand when its modal is opened and cached per IST calendar day.
 *
 * Uses Yahoo's direct unauthenticated fundamentals-timeseries & chart APIs
 * (avoiding yahoo-finance2 crumb/429 blocks on Cloud Functions) to compute:
 *   - EPS (TTM), Book Value Per Share (BVPS)
 *   - Expected 5Y annual growth rate `g` (multi-year historical EPS CAGR,
 *     falling back to YoY EPS growth, capped at 0–20% by default while
 *     preserving `rawGrowthPct`)
 *   - Market AAA corporate bond yield `Y` (India for .NS/.BO/INR, US for
 *     US/other markets)
 * Anyone may call it (the /ati/stocks page is public); `force: true` requires
 * auth and obeys a 60s cooldown.
 * ------------------------------------------------------------------------- */
const GRAHAM_COL = 'stockGraham';
const GRAHAM_YIELDS_DOC = 'stockGraham/_yields';
const GRAHAM_VERSION = 3;
const GRAHAM_EMPTY_RETRY_MS = 2 * 3600 * 1000;
const GRAHAM_FORCE_COOLDOWN_MS = 60 * 1000;
const GRAHAM_MAX_DEFAULT_G = 20;
const GRAHAM_MIN_DEFAULT_G = 0;

const istDayOf = ms => new Date(ms + IST_MS).toISOString().slice(0, 10);
const r4 = v => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10000) / 10000);

/** Fetch the latest non-missing observation from a public FRED CSV series. */
async function fetchFredLatest(seriesId) {
  const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(seriesId)}`;
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': YF_BROWSER_UA },
      signal: AbortSignal.timeout(3500),
    });
    if (!r.ok) return null;
    const text = await r.text();
    const lines = text.trim().split(/\r?\n/);
    for (let i = lines.length - 1; i >= 1; i -= 1) {
      const [date, rawVal] = lines[i].split(',');
      const val = Number(rawVal);
      if (date && Number.isFinite(val) && val > 0.2 && val < 25) {
        return { value: val, asOf: date.trim() };
      }
    }
  } catch (e) {
    console.warn(`stockGraham FRED ${seriesId}:`, e && e.message);
  }
  return null;
}

/** Daily market bond yields (Y in Graham's revised formula), cached once/day. */
async function getDailyBondYields(day, force) {
  const ref = db.doc(GRAHAM_YIELDS_DOC);
  if (!force) {
    const snap = await ref.get();
    if (snap.exists) {
      const d = snap.data();
      if (d && d.day === day && (d.v || 1) >= GRAHAM_VERSION && d.US && d.IN) return d;
    }
  }

  const [usDaily, usMonthly, tnx, in10y] = await Promise.all([
    fetchFredLatest('DAAA'),
    fetchFredLatest('AAA'),
    fetchChartPrice('^TNX').catch(() => null),
    fetchFredLatest('INDIRLTLT01STM'),
  ]);

  let us;
  if (usDaily) {
    us = {
      value: r2(usDaily.value),
      source: "Moody's AAA corporate (FRED DAAA)",
      asOf: usDaily.asOf,
      fallback: false,
    };
  } else if (usMonthly) {
    us = {
      value: r2(usMonthly.value),
      source: "Moody's AAA corporate (FRED AAA)",
      asOf: usMonthly.asOf,
      fallback: false,
    };
  } else if (tnx && tnx.price > 0.2 && tnx.price < 20) {
    us = {
      value: r2(tnx.price + 0.85),
      source: 'US 10Y Treasury + 0.85% AAA spread (Yahoo ^TNX)',
      asOf: day,
      fallback: false,
    };
  } else {
    us = {
      value: 5.5,
      source: 'US AAA corporate fallback',
      asOf: day,
      fallback: true,
    };
  }

  let india;
  if (in10y) {
    india = {
      value: r2(in10y.value + 0.65),
      source: 'India 10Y G-Sec + 0.65% AAA spread (FRED)',
      asOf: in10y.asOf,
      fallback: false,
    };
  } else {
    india = {
      value: 7.9,
      source: 'India 10Y AAA benchmark',
      asOf: day,
      fallback: true,
    };
  }

  const out = { day, v: GRAHAM_VERSION, updatedAt: Date.now(), US: us, IN: india };
  await ref.set(out);
  return out;
}

/** Historical annual EPS CAGR (2–4 year span when both endpoints are positive). */
function historicalEpsCagr(annualSeries) {
  const valid = (annualSeries || []).filter(r => r.eps != null);
  if (valid.length < 2) return null;
  const newest = valid[0];
  if (newest.eps <= 0) return null;
  // Prefer the longest span up to 4 years with positive starting EPS.
  for (let i = Math.min(valid.length - 1, 4); i >= 1; i -= 1) {
    const oldest = valid[i];
    const years = (newest.at - oldest.at) / (365.25 * DAY_MS);
    if (oldest.eps > 0 && years >= 1.75) {
      const cagr = (Math.pow(newest.eps / oldest.eps, 1 / years) - 1) * 100;
      if (Number.isFinite(cagr)) {
        return { value: r2(cagr), years: Math.round(years) };
      }
    }
  }
  return null;
}

async function fetchGrahamInputs(symbol) {
  const [ts, chartQuote] = await Promise.all([
    fetchYahooTimeseries(symbol, 5.2),
    fetchChartPrice(symbol).catch(() => null),
  ]);
  if (!ts && !chartQuote) return null;

  const q = (ts && ts.q) || [];
  const a = (ts && ts.a) || [];
  const t = (ts && ts.t) || [];
  const finCurrency = (ts && ts.finCurrency) || '';
  const latestShares = (ts && ts.latestShares) || null;

  const currency = String((chartQuote && chartQuote.currency) || finCurrency || '').toUpperCase();
  const price = chartQuote && chartQuote.price != null ? r2(chartQuote.price) : null;

  // Convert EPS & BVPS to the trading currency if Yahoo reports financials in another currency (e.g. ADRs).
  let fxRate = 1;
  let fxConverted = null;
  if (finCurrency && currency && finCurrency !== currency) {
    const fx = await fetchChartPrice(`${finCurrency}${currency}=X`).catch(() => null);
    if (fx && fx.price > 0) {
      fxRate = fx.price;
      fxConverted = { from: finCurrency, to: currency, rate: r4(fxRate) };
    }
  }

  // EPS (TTM preferred): TTM Net Income ÷ Shares, else 4Q sum, else latest annual.
  let eps = null;
  let epsSource = null;
  const ttmInc = latestTtmIncome(q, a, t);
  if (ttmInc && latestShares > 0) {
    eps = r2((ttmInc.value / latestShares) * fxRate);
    epsSource = ttmInc.source;
  }

  // Book Value Per Share (BVPS): newest Stockholders Equity ÷ Shares.
  let bvps = null;
  let bvpsSource = null;
  const equityRow = latestOf(q, a, 'equity');
  if (equityRow && equityRow.equity != null && latestShares > 0) {
    bvps = r2((equityRow.equity / latestShares) * fxRate);
    bvpsSource = 'Yahoo Balance Sheet';
  }

  // Expected annual growth rate g (%): historical 2–4Y EPS CAGR, else YoY EPS growth.
  let rawGrowthPct = null;
  let growthSource = null;
  const cagr = !isShellAnnual(q, a, 'eps') ? historicalEpsCagr(a) : null;
  if (cagr) {
    rawGrowthPct = cagr.value;
    growthSource = `Historical ${cagr.years}Y EPS CAGR`;
  } else {
    const yoy = flowYoY(q, a, t, 'eps');
    if (yoy && yoy.value != null) {
      rawGrowthPct = yoy.value;
      growthSource = `EPS YoY (${yoy.basis})`;
    }
  }

  let growthPct = null;
  let growthCapped = false;
  if (rawGrowthPct != null) {
    growthPct = r2(Math.min(GRAHAM_MAX_DEFAULT_G, Math.max(GRAHAM_MIN_DEFAULT_G, rawGrowthPct)));
    growthCapped = rawGrowthPct > GRAHAM_MAX_DEFAULT_G || rawGrowthPct < GRAHAM_MIN_DEFAULT_G;
  }

  const peRow = latestOf(q, a, 'pe');
  const pbRow = latestOf(q, a, 'pb');
  const trailingPE =
    price != null && eps > 0 ? r2(price / eps) : peRow && peRow.pe > 0 ? r2(peRow.pe) : null;
  const priceToBook =
    price != null && bvps > 0 ? r2(price / bvps) : pbRow && pbRow.pb > 0 ? r2(pbRow.pb) : null;

  const hasData = eps != null || bvps != null || growthPct != null;
  if (!hasData && price == null) return null;

  return {
    usedSymbol: symbol,
    currency,
    price,
    eps,
    epsSource,
    bvps,
    bvpsSource,
    growthPct,
    rawGrowthPct,
    growthCapped,
    growthSource,
    trailingPE,
    priceToBook,
    fxConverted,
    empty: !hasData,
  };
}

exports.stockGraham = onCall({ timeoutSeconds: 60 }, async request => {
  const symbol = String(request.data?.symbol || '')
    .trim()
    .toUpperCase();
  const force = request.data?.force === true;
  if (
    !symbol ||
    symbol.startsWith('_') ||
    symbol.includes('/') ||
    !/^[A-Z0-9.^=&-]{1,24}$/.test(symbol)
  ) {
    throw new HttpsError('invalid-argument', 'A valid ticker symbol is required.');
  }
  if (force) requireAuth(request);

  const now = Date.now();
  const day = istDayOf(now);
  const ref = db.doc(`${GRAHAM_COL}/${symbol}`);
  const snap = await ref.get();
  const cached = snap.exists ? snap.data() : null;

  if (cached && cached.day === day && (cached.v || 1) >= GRAHAM_VERSION) {
    if (force && now - (cached.fetchedAt || 0) < GRAHAM_FORCE_COOLDOWN_MS) {
      const wait = Math.ceil((GRAHAM_FORCE_COOLDOWN_MS - (now - cached.fetchedAt)) / 1000);
      return {
        ...cached,
        cached: true,
        note: `Already refreshed moments ago. Try again in ${wait}s.`,
      };
    }
    const staleEmpty = cached.empty && now - (cached.fetchedAt || 0) > GRAHAM_EMPTY_RETRY_MS;
    if (!force && !staleEmpty) {
      return { ...cached, cached: true };
    }
  }

  const yields = await getDailyBondYields(day, force);
  let data = await fetchGrahamInputs(symbol);
  if ((!data || data.empty) && symbol.endsWith('.NS')) {
    const bse = await fetchGrahamInputs(symbol.replace(/\.NS$/, '.BO'));
    if (bse && (!data || !bse.empty)) data = bse;
  }

  const usedSymbol = (data && data.usedSymbol) || symbol;
  const currency = (data && data.currency) || '';
  const isIndia = usedSymbol.endsWith('.NS') || usedSymbol.endsWith('.BO') || currency === 'INR';
  const market = isIndia ? 'IN' : 'US';
  const bondYield = yields[market];
  const empty = !data || data.empty;
  const reason = empty ? await diagnoseMissingFundamentals(usedSymbol) : null;

  const payload = {
    v: GRAHAM_VERSION,
    symbol,
    usedSymbol,
    day,
    fetchedAt: now,
    market,
    bondYield,
    currency,
    price: data ? data.price : null,
    eps: data ? data.eps : null,
    epsSource: data ? data.epsSource : null,
    bvps: data ? data.bvps : null,
    bvpsSource: data ? data.bvpsSource : null,
    growthPct: data ? data.growthPct : null,
    rawGrowthPct: data ? data.rawGrowthPct : null,
    growthCapped: data ? data.growthCapped : false,
    growthSource: data ? data.growthSource : null,
    trailingPE: data ? data.trailingPE : null,
    priceToBook: data ? data.priceToBook : null,
    fxConverted: data ? data.fxConverted : null,
    empty,
    reason,
  };

  await ref.set(payload);
  return { ...payload, cached: false };
});

/* ---------------------------------------------------------------------------
 * addToWatchlist — add a Company Analysis company to the shared watchlist.
 *
 * Records the day it was added and that moment's price (as the buy price of
 * one share), fetched here from Yahoo so nobody can backdate or type a price.
 * Once per company: the first add wins. Shown in the company's timeline with
 * the adder's Trade Journal alias and the gain/loss since.
 * ------------------------------------------------------------------------- */
exports.addToWatchlist = onCall({ timeoutSeconds: 60 }, async request => {
  requireAuth(request);
  const companyId = String(request.data?.companyId || '').trim();
  if (!companyId || companyId.includes('/')) {
    throw new HttpsError('invalid-argument', 'companyId is required.');
  }

  const compSnap = await db.doc(`stockCompanies/${companyId}`).get();
  if (!compSnap.exists) throw new HttpsError('not-found', 'Company not found.');
  const company = compSnap.data();
  const symbol = yahooSymbolForCompany(company);
  if (!symbol) {
    throw new HttpsError(
      'failed-precondition',
      'This company has no ticker. Add it from the search so its price can be tracked.'
    );
  }

  const owner = await db.doc(`tradeAliasOwners/${request.auth.uid}`).get();
  if (!owner.exists) {
    throw new HttpsError('failed-precondition', 'No Trade Journal alias yet.');
  }
  const { aliasId, alias } = owner.data();

  const ref = db.doc(`stockWatchlist/${companyId}`);
  const before = await ref.get();
  if (before.exists) {
    const w = before.data();
    throw new HttpsError(
      'already-exists',
      `${company.name || symbol} is already on the watchlist (added by ${w.alias}).`
    );
  }

  // Today's price for one share. Indian tickers missing on NSE retry on BSE.
  let usedSymbol = symbol;
  let quote = (await fetchQuotes([symbol]))[symbol];
  if (!quote && symbol.endsWith('.NS')) {
    usedSymbol = symbol.replace(/\.NS$/, '.BO');
    quote = (await fetchQuotes([usedSymbol]))[usedSymbol];
  }
  if (!quote) {
    throw new HttpsError(
      'unavailable',
      `Could not get today's price for ${symbol} from Yahoo. Please try again.`
    );
  }

  const now = Date.now();
  const entry = {
    companyId,
    companyName: company.name || symbol,
    symbol,
    price: quote.price,
    currency: quote.currency,
    addedAt: now,
    addedDay: new Date(now + IST_MS).toISOString().slice(0, 10), // IST calendar day
    aliasId,
    alias,
  };

  try {
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (snap.exists) throw new HttpsError('already-exists', 'Already on the watchlist.');
      tx.create(ref, entry);
    });
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    throw new HttpsError('internal', 'Could not save the watchlist entry.');
  }

  // Make the price available to the LTP display straight away.
  await db
    .doc(PRICES_DOC)
    .set({ prices: { [symbol]: quote }, companyKeys: { [companyId]: symbol } }, { merge: true });

  return entry;
});
