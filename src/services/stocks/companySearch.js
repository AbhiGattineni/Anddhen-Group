/**
 * DB-first company / stock search for the ATI Timesheet and Add Company modal.
 *
 * Searches the saved Firestore `stockCompanies` collection first (instant, zero
 * external API calls). Only if no matching company exists in the DB — or when
 * the caller explicitly requests `forceApi: true` — does it fall back to the
 * `searchSymbols` Cloud Function (with `/api/symbol-search` as secondary fallback).
 */
import { callFunction } from 'src/services/connector/functions';
import { listCompanies } from 'src/services/stocks/stocks';
import { searchSymbols as fallbackSymbolSearch } from 'src/services/stocks/symbolSearch';
import { sectorOf } from 'src/services/stocks/sectors';

let cachedCompanies = null;
let inflightCompanies = null;

/** Load and cache Firestore stockCompanies once per session. */
export async function getCachedCompanies() {
  if (cachedCompanies) return cachedCompanies;
  if (!inflightCompanies) {
    inflightCompanies = listCompanies()
      .then(list => {
        cachedCompanies = list;
        return list;
      })
      .finally(() => {
        inflightCompanies = null;
      });
  }
  return inflightCompanies;
}

/** Invalidate the session DB cache (e.g. after saving a new company). */
export function clearCompanySearchCache() {
  cachedCompanies = null;
}

/** Normalize a Firestore stockCompanies document into a search result item. */
export function companyToSearchItem(c) {
  const rawTicker = String(c?.ticker || '')
    .trim()
    .toUpperCase();
  const exchange = String(c?.exchange || '')
    .trim()
    .toUpperCase();
  const isIndia =
    rawTicker.endsWith('.NS') ||
    rawTicker.endsWith('.BO') ||
    exchange === 'NSE' ||
    exchange === 'BSE';
  const isUs =
    !isIndia && (!rawTicker.includes('.') || ['NASDAQ', 'NYSE', 'AMEX', 'US'].includes(exchange));
  const market = isIndia ? 'IN' : isUs ? 'US' : 'OTHER';
  const currency = market === 'IN' ? 'INR' : market === 'US' ? 'USD' : '';
  const ticker = isIndia ? rawTicker.replace(/\.(NS|BO)$/, '') : rawTicker;
  const symbol = rawTicker.includes('.')
    ? rawTicker
    : exchange === 'BSE'
      ? `${ticker}.BO`
      : market === 'IN'
        ? `${ticker}.NS`
        : ticker;

  return {
    id: c?.id || '',
    symbol,
    ticker,
    name: String(c?.name || ticker || '').trim(),
    exchange: exchange || (market === 'IN' ? 'NSE' : market === 'US' ? 'US' : ''),
    market,
    currency,
    sector: sectorOf(c?.sector),
    fromDb: true,
  };
}

/** Filter and rank companies already present in Firestore DB. */
export function searchCompaniesInDb(query, companies, markets = null) {
  const q = String(query || '')
    .trim()
    .toLowerCase();
  if (!q) return [];
  const allowed = Array.isArray(markets) && markets.length ? new Set(markets) : null;

  const hits = [];
  (companies || []).forEach(c => {
    const item = companyToSearchItem(c);
    if (!item.ticker && !item.name) return;
    if (allowed && !allowed.has(item.market)) return;
    const t = item.ticker.toLowerCase();
    const s = item.symbol.toLowerCase();
    const n = item.name.toLowerCase();
    if (!t.includes(q) && !s.includes(q) && !n.includes(q)) return;
    const rank = t === q || s === q ? 0 : t.startsWith(q) ? 1 : n.startsWith(q) ? 2 : 3;
    hits.push({ item, rank });
  });

  return hits
    .sort((a, b) => a.rank - b.rank || a.item.name.localeCompare(b.item.name))
    .slice(0, 12)
    .map(h => h.item);
}

function normalizeApiItem(r) {
  const symbol = String(r?.symbol || '')
    .trim()
    .toUpperCase();
  if (!symbol) return null;
  const exchange = String(r?.exchange || '').trim();
  const isIndia =
    r?.market === 'IN' ||
    symbol.endsWith('.NS') ||
    symbol.endsWith('.BO') ||
    exchange === 'NSE' ||
    exchange === 'BSE';
  const market = r?.market || (isIndia ? 'IN' : !symbol.includes('.') ? 'US' : 'OTHER');
  const ticker = String(
    r?.ticker || (isIndia ? symbol.replace(/\.(NS|BO)$/, '') : symbol.split('.')[0])
  )
    .trim()
    .toUpperCase();
  const currency = r?.currency || (market === 'IN' ? 'INR' : market === 'US' ? 'USD' : '');
  return {
    symbol,
    ticker,
    name: String(r?.name || ticker).trim(),
    exchange,
    market,
    currency,
    sector: sectorOf(r?.sector),
    fromDb: false,
  };
}

/**
 * Search Firestore `stockCompanies` first; fetch from API only if nothing matched
 * in DB or when `forceApi: true` is passed.
 */
export async function searchCompaniesDbFirst(
  query,
  { companies = null, markets = null, forceApi = false } = {}
) {
  const q = String(query || '').trim();
  if (q.length < 1) return { results: [], source: 'db' };

  const pool = Array.isArray(companies) ? companies : await getCachedCompanies().catch(() => []);
  const dbHits = searchCompaniesInDb(q, pool, markets);
  if (dbHits.length > 0 && !forceApi) {
    return { results: dbHits, source: 'db' };
  }
  if (q.length < 2) {
    return { results: dbHits, source: 'db' };
  }

  let apiRaw = [];
  try {
    const res = await callFunction('searchSymbols', { query: q });
    apiRaw = Array.isArray(res?.results) ? res.results : [];
  } catch (e) {
    // Secondary fallback to Vercel serverless symbol search
    apiRaw = await fallbackSymbolSearch(q).catch(() => []);
  }

  const allowed = Array.isArray(markets) && markets.length ? new Set(markets) : null;
  const seen = new Set(dbHits.map(x => `${x.market}:${x.ticker}`));
  const apiHits = [];
  apiRaw.forEach(r => {
    const item = normalizeApiItem(r);
    if (!item) return;
    if (allowed && !allowed.has(item.market)) return;
    const key = `${item.market}:${item.ticker}`;
    if (seen.has(key)) return;
    seen.add(key);
    apiHits.push(item);
  });

  return {
    results: [...dbHits, ...apiHits].slice(0, 15),
    source: dbHits.length ? 'db+api' : 'api',
  };
}
