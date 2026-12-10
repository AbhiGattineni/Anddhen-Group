/**
 * Stocks admin tasks, run from the "Import stock watchlist" workflow.
 *
 *   node firestore/stocksAdmin.js list
 *       every Company Analysis company: ticker, name, sector, watchlist price, LTP
 *   node firestore/stocksAdmin.js lookup "Matangi Rubber;SBI Gold ETF"
 *       Yahoo candidates (symbol, exchange, name, price, last trade date) per query
 *   node firestore/stocksAdmin.js sectors [--apply]
 *       give every company and Trade Journal trade a sector from the shared
 *       list (src/services/stocks/sectors.js): firestore/sector-overrides.json
 *       first, then Yahoo's sector/industry, else "Other". Dry run unless --apply.
 *   node firestore/stocksAdmin.js private-qty [--apply]
 *       move each trade's real quantity into tradeHoldings/{tradeId} (private
 *       to its author) and set the public trade to 1 share. Prints only
 *       counts — no tickers, aliases or quantities (workflow logs are public).
 */
const admin = require('firebase-admin');
const fs = require('fs');
const path = require('path');

let credential;
try {
  credential = admin.credential.cert(require(path.join(__dirname, 'serviceAccount.json')));
} catch (e) {
  credential = admin.credential.applicationDefault();
}
admin.initializeApp({ credential, projectId: process.env.GCLOUD_PROJECT || 'anddhen' });
const db = admin.firestore();

// The sector list and mapper are shared with the app (an ES module); load it here.
const sectorsSrc = fs
  .readFileSync(path.join(__dirname, '../src/services/stocks/sectors.js'), 'utf8')
  .replace(/^export /gm, '');
// eslint-disable-next-line no-new-func
const { SECTORS, OTHER, mapSector } = new Function(
  `${sectorsSrc}; return { SECTORS, OTHER, mapSector };`
)();
const OVERRIDES = require('./sector-overrides.json');

const [mode, ...rest] = process.argv.slice(2);
const apply = rest.includes('--apply');
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; AnddhenStocks/1.0)' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const base = t =>
  String(t || '')
    .toUpperCase()
    .replace(/\.(NS|BO)$/, '');

async function getJson(url) {
  for (let i = 0; i < 3; i += 1) {
    try {
      const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(10000) });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      if (i === 2) return null;
      await sleep(1000 * (i + 1));
    }
  }
  return null;
}

async function chart(symbol) {
  const d = await getJson(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=5d&interval=1d`
  );
  const m = d?.chart?.result?.[0]?.meta;
  if (!m || typeof m.regularMarketPrice !== 'number') return null;
  return {
    price: m.regularMarketPrice,
    name: m.longName || m.shortName || '',
    at: m.regularMarketTime ? new Date(m.regularMarketTime * 1000).toISOString().slice(0, 10) : '',
  };
}

async function search(q) {
  const d = await getJson(
    `https://query2.finance.yahoo.com/v1/finance/search?quotesCount=10&newsCount=0&listsCount=0&q=${encodeURIComponent(q)}`
  );
  return (d?.quotes || []).filter(x => ['EQUITY', 'ETF', 'MUTUALFUND'].includes(x.quoteType));
}

async function list() {
  const [companies, watch, prices] = await Promise.all([
    db.collection('stockCompanies').get(),
    db.collection('stockWatchlist').get(),
    db.doc('stockPrices/latest').get(),
  ]);
  const w = Object.fromEntries(watch.docs.map(d => [d.id, d.data()]));
  const p = (prices.exists && prices.data().prices) || {};
  console.log(`${companies.size} companies\n`);
  companies.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)))
    .forEach(c => {
      const sym = String(c.ticker || '').toUpperCase();
      const q = p[sym];
      console.log(
        `${sym.padEnd(16)} ${String(c.name || '')
          .slice(0, 36)
          .padEnd(36)} ` +
          `${String(c.sector || '—')
            .slice(0, 26)
            .padEnd(26)} ` +
          `watch ${w[c.id] ? Number(w[c.id].price).toFixed(2) : '—'}  ltp ${q ? Number(q.price).toFixed(2) : '—'}`
      );
    });
}

async function lookup(queries) {
  for (const q of queries) {
    console.log(`\n### ${q}`);
    // A symbol like MATANGI.NS: also check its price chart directly, since
    // Yahoo search can miss small listings that still have prices.
    if (/^[A-Z0-9&-]+\.(NS|BO)$/i.test(q.trim())) {
      const c = await chart(q.trim().toUpperCase());
      console.log(`  direct chart: ${c ? `${c.price.toFixed(2)} on ${c.at}` : 'no price data'}`);
    }
    const hits = await search(q);
    if (!hits.length) console.log('  (no results)');
    for (const h of hits.slice(0, 6)) {
      const c = await chart(h.symbol);
      console.log(
        `  ${String(h.symbol).padEnd(16)} ${String(h.exchDisp || h.exchange || '').padEnd(8)} ` +
          `${String(h.longname || h.shortname || '')
            .slice(0, 44)
            .padEnd(44)} ` +
          `${c ? `${c.price.toFixed(2)} on ${c.at}` : 'no price'}  ${h.sector || ''}${h.industry ? ` / ${h.industry}` : ''}`
      );
      await sleep(250);
    }
  }
}

const profileCache = new Map();
async function yahooSector(ticker, name) {
  const key = String(ticker || '').toUpperCase();
  if (!key) return null;
  if (profileCache.has(key)) return profileCache.get(key);
  let out = null;
  const hits = await search(key);
  const hit = hits.find(h => String(h.symbol).toUpperCase() === key) || null;
  if (hit) {
    const s =
      hit.quoteType === 'ETF' || hit.quoteType === 'MUTUALFUND'
        ? 'ETFs & Funds'
        : mapSector({ sector: hit.sector, industry: hit.industry, name: name || hit.longname });
    out = { sector: s, from: `yahoo: ${hit.sector || '?'} / ${hit.industry || '?'}` };
  }
  profileCache.set(key, out);
  await sleep(250);
  return out;
}

async function decide(ticker, name, current) {
  const b = base(ticker);
  if (OVERRIDES[b]) return { sector: OVERRIDES[b], from: 'override' };
  if (SECTORS.includes(current) && current !== OTHER) return { sector: current, from: 'kept' };
  const y = await yahooSector(ticker, name);
  if (y) return y;
  const byName = mapSector({ name });
  return { sector: byName, from: byName === OTHER ? 'unknown' : 'name' };
}

async function sectors() {
  console.log(`${apply ? 'APPLY' : 'DRY RUN'} · assign sectors\n`);
  const companies = await db.collection('stockCompanies').get();
  const byTicker = {};
  let changed = 0;
  console.log('Companies');
  for (const d of companies.docs) {
    const c = d.data();
    const r = await decide(c.ticker, c.name, c.sector);
    byTicker[base(c.ticker)] = r.sector;
    // Companies saved with the symbol as their name get Yahoo's company name.
    let name = c.name;
    if (!name || String(name).toUpperCase() === String(c.ticker).toUpperCase()) {
      const hit = (await search(c.ticker)).find(
        h => String(h.symbol).toUpperCase() === String(c.ticker).toUpperCase()
      );
      const found = (hit && (hit.longname || hit.shortname)) || (await chart(c.ticker))?.name;
      if (found) {
        name = String(found).slice(0, 100);
        console.log(`  name: ${c.name || '—'} → ${name}`);
      } else {
        console.log(`  name: no Yahoo name for ${c.ticker}`);
      }
      await sleep(250);
    }
    const same = c.sector === r.sector && name === c.name;
    if (!same) changed += 1;
    console.log(
      `${same ? '=' : apply ? '✓' : '·'} ${String(c.ticker || '').padEnd(16)} ${String(c.name || '')
        .slice(0, 34)
        .padEnd(34)} ` +
        `${String(c.sector || '—')
          .slice(0, 24)
          .padEnd(24)} → ${r.sector}  (${r.from})`
    );
    if (apply && !same) await d.ref.update({ sector: r.sector, name });
  }

  console.log('\nTrade Journal trades');
  const trades = await db.collection('trades').get();
  let tChanged = 0;
  for (const d of trades.docs) {
    const t = d.data();
    const b = base(t.ticker);
    let sector = byTicker[b];
    let from = 'company';
    if (!sector) {
      const sym = t.market === 'IN' && !/\.(NS|BO)$/i.test(t.ticker) ? `${b}.NS` : t.ticker;
      const r = await decide(sym, t.companyName, t.sector);
      sector = r.sector;
      from = r.from;
      byTicker[b] = sector;
    }
    if (t.sector === sector) continue;
    tChanged += 1;
    console.log(
      `${apply ? '✓' : '·'} ${String(t.ticker).padEnd(14)} ${String(t.companyName || '')
        .slice(0, 30)
        .padEnd(30)} → ${sector}  (${from})`
    );
    if (apply) await d.ref.update({ sector });
  }
  console.log(
    `\nCompanies ${apply ? 'updated' : 'to update'}: ${changed} of ${companies.size} · trades: ${tChanged} of ${trades.size}`
  );
}

async function privateQty() {
  const trades = await db.collection('trades').get();
  const todo = trades.docs.filter(d => d.data().quantity !== 1);
  console.log(
    `${apply ? 'APPLY' : 'DRY RUN'} · ${todo.length} of ${trades.size} trades hold a quantity to make private`
  );
  let moved = 0;
  let noOwner = 0;
  for (const d of todo) {
    const owner = await db.doc(`tradeOwners/${d.id}`).get();
    const uid = owner.exists ? owner.data().uid : null;
    if (!uid) {
      noOwner += 1;
      continue;
    }
    moved += 1;
    if (!apply) continue;
    const qty = Number(d.data().quantity);
    const batch = db.batch();
    batch.set(db.doc(`tradeHoldings/${d.id}`), {
      uid,
      quantity: Number.isFinite(qty) && qty > 0 ? qty : 1,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    batch.update(d.ref, { quantity: 1 });
    await batch.commit();
  }
  console.log(
    `${apply ? 'Moved' : 'Would move'} ${moved} · without an owner record (left as is): ${noOwner}`
  );
}

(async () => {
  if (mode === 'private-qty') await privateQty();
  else if (mode === 'list') await list();
  else if (mode === 'lookup')
    await lookup(
      String(rest[0] || '')
        .split(';')
        .map(s => s.trim())
        .filter(Boolean)
    );
  else if (mode === 'sectors') await sectors();
  else {
    console.error('Usage: stocksAdmin.js list | lookup "a;b" | sectors [--apply] | private-qty [--apply]');
    process.exit(1);
  }
  process.exit(0);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
