/**
 * One-off import: add a list of stocks to Company Analysis and the shared
 * watchlist, each at today's price for one share (same data the Company
 * Analysis "Add to watchlist" button writes via the addToWatchlist function).
 *
 * Input: firestore/watchlist-import.json — [{ note, symbol?, search? }]
 *   symbol  Yahoo symbol to use (e.g. "CYIENT.NS"); if it has no price,
 *   search  falls back to a Yahoo name search (NSE first, then BSE).
 *
 * For each stock it finds/creates stockCompanies/{id} (matched by ticker) and
 * creates stockWatchlist/{companyId} unless one already exists (never
 * overwrites). Stocks with no Indian listing are reported and skipped.
 *
 * Usage (from Anddhen-Group/):
 *   node firestore/importWatchlist.js                         # dry run: list matches + prices
 *   node firestore/importWatchlist.js --apply --alias "Name"  # write
 *   node firestore/importWatchlist.js --remove "A.NS,B.BO" [--apply]
 *       remove wrongly matched stocks: their watchlist entry, saved quarters
 *       and the Company Analysis company (dry run unless --apply)
 */
const admin = require('firebase-admin');
const path = require('path');

let credential;
try {
  credential = admin.credential.cert(require(path.join(__dirname, 'serviceAccount.json')));
} catch (e) {
  credential = admin.credential.applicationDefault();
}
admin.initializeApp({ credential, projectId: process.env.GCLOUD_PROJECT || 'anddhen' });
const db = admin.firestore();

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const aliasArg = args.indexOf('--alias');
const alias = (aliasArg >= 0 && args[aliasArg + 1]) || 'Watchlist import';
const removeArg = args.indexOf('--remove');
const removeList =
  removeArg >= 0
    ? String(args[removeArg + 1] || '')
        .split(',')
        .map(s => s.trim().toUpperCase())
        .filter(Boolean)
    : null;
const IST_MS = 5.5 * 60 * 60 * 1000;
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; AnddhenStocks/1.0)' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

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

/** Price + Yahoo's name for a symbol, or null. */
async function quote(symbol) {
  const d = await getJson(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1d&interval=1d`
  );
  const m = d?.chart?.result?.[0]?.meta;
  if (!m || typeof m.regularMarketPrice !== 'number') return null;
  let price = m.regularMarketPrice;
  let currency = String(m.currency || '').toUpperCase();
  if (m.currency === 'GBp') {
    price /= 100;
    currency = 'GBP';
  }
  return { symbol, price, currency, name: m.longName || m.shortName || symbol };
}

/** Best Indian listing for a company name: NSE first, then BSE. */
async function search(q) {
  const d = await getJson(
    `https://query2.finance.yahoo.com/v1/finance/search?quotesCount=10&newsCount=0&listsCount=0&q=${encodeURIComponent(q)}`
  );
  const list = (d?.quotes || []).filter(x => ['EQUITY', 'ETF', 'MUTUALFUND'].includes(x.quoteType));
  return (
    list.find(x => String(x.symbol).endsWith('.NS')) ||
    list.find(x => String(x.symbol).endsWith('.BO')) ||
    null
  );
}

async function resolve(item) {
  if (item.symbol) {
    const q = await quote(item.symbol);
    if (q) return { ...q, how: 'symbol' };
  }
  if (item.search) {
    const hit = await search(item.search);
    if (hit) {
      const q = await quote(hit.symbol);
      if (q) return { ...q, name: q.name || hit.longname || hit.shortname, how: 'search' };
    }
  }
  return null;
}

async function removeStocks(symbols) {
  const companies = (await db.collection('stockCompanies').get()).docs;
  console.log(`${apply ? 'APPLY' : 'DRY RUN'} · remove ${symbols.join(', ')}\n`);
  for (const sym of symbols) {
    const matches = companies.filter(d => String(d.data().ticker || '').toUpperCase() === sym);
    if (!matches.length) {
      console.log(`✗ ${sym.padEnd(16)} no company with this ticker`);
      continue;
    }
    for (const c of matches) {
      const snaps = await db.collection('stockSnapshots').where('companyId', '==', c.id).get();
      const watch = await db.doc(`stockWatchlist/${c.id}`).get();
      console.log(
        `${apply ? '−' : '·'} ${sym.padEnd(16)} ${String(c.data().name || '').slice(0, 40).padEnd(40)} ` +
          `watchlist: ${watch.exists ? 'yes' : 'no'} · quarters: ${snaps.size}`
      );
      if (!apply) continue;
      const batch = db.batch();
      snaps.docs.forEach(d => batch.delete(d.ref));
      if (watch.exists) batch.delete(watch.ref);
      batch.delete(c.ref);
      await batch.commit();
    }
  }
}

async function main() {
  if (removeList) {
    await removeStocks(removeList);
    return;
  }
  const items = require(path.join(__dirname, 'watchlist-import.json'));
  const companiesSnap = await db.collection('stockCompanies').get();
  const companies = companiesSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  const watchSnap = await db.collection('stockWatchlist').get();
  const watched = new Set(watchSnap.docs.map(d => d.id));

  const now = Date.now();
  const addedDay = new Date(now + IST_MS).toISOString().slice(0, 10);
  const counts = { added: 0, already: 0, notFound: 0 };
  const priceMerge = { prices: {}, companyKeys: {} };

  console.log(
    `${apply ? 'APPLY' : 'DRY RUN'} · ${items.length} stocks · alias "${alias}" · ${addedDay} IST\n`
  );

  for (const item of items) {
    const r = await resolve(item);
    await sleep(300);
    if (!r) {
      counts.notFound += 1;
      console.log(`✗ ${item.note.padEnd(24)} no listed stock found — skipped`);
      continue;
    }
    const sym = r.symbol.toUpperCase();
    let company = companies.find(c => String(c.ticker || '').toUpperCase() === sym);
    const line = `${item.note.padEnd(24)} → ${sym.padEnd(16)} ${r.name.slice(0, 40).padEnd(40)} ${r.currency} ${r.price.toFixed(2)}${r.how === 'search' ? '  (by name search — check)' : ''}`;

    if (company && watched.has(company.id)) {
      counts.already += 1;
      console.log(`= ${line}  already on watchlist`);
      continue;
    }
    console.log(`${apply ? '+' : '·'} ${line}${company ? '  (company exists)' : ''}`);
    if (!apply) continue;

    if (!company) {
      const ref = db.collection('stockCompanies').doc();
      company = {
        id: ref.id,
        name: r.name,
        ticker: sym,
        exchange: sym.endsWith('.BO') ? 'BSE' : 'NSE',
        sector: '',
      };
      const { id, ...data } = company;
      await ref.set(data);
      companies.push(company);
    }
    const wref = db.doc(`stockWatchlist/${company.id}`);
    try {
      await wref.create({
        companyId: company.id,
        companyName: company.name,
        symbol: sym,
        price: r.price,
        currency: r.currency,
        addedAt: now,
        addedDay,
        aliasId: null,
        alias,
      });
      watched.add(company.id);
      counts.added += 1;
    } catch (e) {
      counts.already += 1; // created by someone in the meantime
    }
    priceMerge.prices[sym] = {
      price: r.price,
      prevClose: null,
      changePct: null,
      currency: r.currency,
      marketTime: now,
    };
    priceMerge.companyKeys[company.id] = sym;
  }

  if (apply && Object.keys(priceMerge.prices).length) {
    await db.doc('stockPrices/latest').set(priceMerge, { merge: true });
  }
  console.log(
    `\n${apply ? 'Added' : 'Would add'}: ${apply ? counts.added : items.length - counts.already - counts.notFound} · already on watchlist: ${counts.already} · not found: ${counts.notFound}`
  );
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
