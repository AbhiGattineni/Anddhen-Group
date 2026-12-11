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
 *   node firestore/stocksAdmin.js demerger [--apply]
 *       demerged stocks logged at ~0 cost (JIOFIN, NSLNISP, VAML …): split the
 *       parent's buy cost by the company's announced % (parent keeps its share,
 *       each new stock gets the rest), and log any missing pieces of the same
 *       demerger. Only touches owners who logged a ~0-cost demerged stock.
 *       Prints only counts.
 *   node firestore/stocksAdmin.js rating-rules [--apply]
 *       write the Anddhen rating rules (basis, target, okay, note) from
 *       src/services/stocks/ratings.js onto the built-in Parameters.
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

// Cost of acquisition split, as announced by each company. Each group adds up to 100%.
const DEMERGERS = [
  {
    parent: 'RELIANCE',
    record: '2023-07-20',
    keep: 95.32,
    children: [
      {
        ticker: 'JIOFIN',
        pct: 4.68,
        name: 'Jio Financial Services Limited',
        sector: 'Banking & Finance',
      },
    ],
  },
  {
    parent: 'NMDC',
    record: '2022-10-28',
    keep: 42.71,
    children: [
      { ticker: 'NSLNISP', pct: 57.29, name: 'NMDC Steel Limited', sector: 'Metals & Mining' },
    ],
  },
  {
    parent: 'VEDL',
    record: '2026-05-01',
    keep: 52.34,
    children: [
      {
        ticker: 'VAML',
        pct: 7.15,
        name: 'Vedanta Aluminium Metal Limited',
        sector: 'Metals & Mining',
      },
      {
        ticker: 'VOGL',
        pct: 21.49,
        name: 'Vedanta Oil and Gas Limited',
        sector: 'Oil, Gas & Fuels',
      },
      {
        ticker: 'VEDPOWER',
        pct: 12.23,
        name: 'Vedanta Power Limited',
        sector: 'Power & Renewable Energy',
      },
      {
        ticker: 'VISL',
        pct: 6.79,
        name: 'Vedanta Iron and Steel Limited',
        sector: 'Metals & Mining',
      },
    ],
  },
];
const ZERO_COST = 1; // a demerged stock logged below ₹1 is treated as "free"
const round2 = n => Math.round(n * 100) / 100;
const dayOf = t => String(t.tradeDate || '').slice(0, 10);

async function demerger() {
  for (const g of DEMERGERS) {
    const sum = g.keep + g.children.reduce((a, c) => a + c.pct, 0);
    if (Math.abs(sum - 100) > 0.001) throw new Error(`Split for a group adds to ${sum}%, not 100%`);
  }
  const [tradesSnap, ownersSnap, holdSnap] = await Promise.all([
    db.collection('trades').get(),
    db.collection('tradeOwners').get(),
    db.collection('tradeHoldings').get(),
  ]);
  const ownerOf = new Map(ownersSnap.docs.map(d => [d.id, d.data().uid]));
  const qtyOf = new Map(holdSnap.docs.map(d => [d.id, Number(d.data().quantity) || 1]));
  const byOwner = new Map();
  tradesSnap.docs.forEach(d => {
    const uid = ownerOf.get(d.id);
    if (!uid) return;
    const t = { id: d.id, ref: d.ref, ...d.data(), qty: qtyOf.get(d.id) || 1 };
    if (!byOwner.has(uid)) byOwner.set(uid, []);
    byOwner.get(uid).push(t);
  });

  // Public trade counts per ticker (no owners or quantities), to see why a group is missed.
  DEMERGERS.forEach(g =>
    [g.parent, ...g.children.map(c => c.ticker)].forEach(tk => {
      const ts = tradesSnap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(t => base(t.ticker) === tk);
      if (!ts.length) return console.log(`  ${tk}: no trades`);
      const free = ts.filter(t => t.side === 'buy' && Number(t.price) < ZERO_COST).length;
      const noOwner = ts.filter(t => !ownerOf.get(t.id)).length;
      const early = ts.filter(t => dayOf(t) <= g.record).length;
      console.log(
        `  ${tk}: ${ts.length} trade(s) · below ₹1: ${free} · on/before ${g.record}: ${early} · no owner: ${noOwner}`
      );
    })
  );
  // Each piece's price as a % of its parent's price (ratios only), to check an existing split.
  DEMERGERS.forEach(g => {
    const all = tradesSnap.docs.map(d => d.data());
    const par = all.find(t => base(t.ticker) === g.parent && t.side === 'buy');
    if (!par) return;
    const p0 = par.costSplit ? par.costSplit.original : Number(par.price);
    g.children.forEach(c => {
      const k = all.find(t => base(t.ticker) === c.ticker && t.side === 'buy');
      if (k)
        console.log(
          `  ratio ${c.ticker}/${g.parent}: ${((Number(k.price) / p0) * 100).toFixed(2)}% (split says ${c.pct}%)`
        );
    });
  });
  const n = { groups: 0, parents: 0, children: 0, created: 0, skipped: 0, unbalanced: 0 };
  const writes = [];
  for (const [uid, list] of byOwner) {
    for (const g of DEMERGERS) {
      const childTickers = new Set(g.children.map(c => c.ticker));
      const zeroKids = list.filter(
        t => t.side === 'buy' && childTickers.has(base(t.ticker)) && Number(t.price) < ZERO_COST
      );
      if (!zeroKids.length) continue; // this owner didn't log a free demerged stock
      const parentTrades = list.filter(t => base(t.ticker) === g.parent && dayOf(t) <= g.record);
      const lots = parentTrades.filter(t => t.side === 'buy');
      // Already split earlier: use the original price saved on the trade.
      const orig = t => (t.costSplit ? t.costSplit.original : Number(t.price));
      const boughtQty = lots.reduce((a, t) => a + t.qty, 0);
      const soldQty = parentTrades.filter(t => t.side === 'sell').reduce((a, t) => a + t.qty, 0);
      const held = boughtQty - soldQty;
      if (!lots.length || held <= 0) {
        n.skipped += 1;
        continue;
      }
      n.groups += 1;
      const before = lots.reduce((a, t) => a + orig(t) * t.qty, 0);
      const avg = before / boughtQty;
      let after = 0;
      for (const t of lots) {
        const price = round2((orig(t) * g.keep) / 100);
        after += price * t.qty;
        if (!t.costSplit) {
          n.parents += 1;
          writes.push(() =>
            t.ref.update({
              price,
              costSplit: { original: orig(t), keep: g.keep, record: g.record },
              updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            })
          );
        }
      }
      const sample = lots[0];
      const suffix = /\.(NS|BO)$/i.test(sample.ticker)
        ? String(sample.ticker).slice(-3).toUpperCase()
        : '';
      for (const c of g.children) {
        const price = round2((avg * c.pct) / 100);
        after += price * boughtQty;
        const desc =
          `Received from the ${g.parent} demerger (1 share per ${g.parent} share, record date ${g.record}). ` +
          `Cost = ${c.pct}% of the ${g.parent} buy cost; ${g.parent} keeps ${g.keep}%.`;
        const existing = list.filter(t => t.side === 'buy' && base(t.ticker) === c.ticker);
        const free = existing.filter(t => Number(t.price) < ZERO_COST);
        free.forEach(t => {
          n.children += 1;
          writes.push(() =>
            t.ref.update({
              price,
              tradeDate: g.record,
              description: [desc, t.description].filter(Boolean).join('\n\n').slice(0, 4000),
              costSplit: { from: g.parent, pct: c.pct, record: g.record },
              updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            })
          );
        });
        if (existing.length) continue;
        n.created += 1;
        writes.push(async () => {
          const ref = db.collection('trades').doc();
          const batch = db.batch();
          batch.set(db.doc(`tradeOwners/${ref.id}`), { uid });
          batch.set(db.doc(`tradeHoldings/${ref.id}`), {
            uid,
            quantity: held,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          });
          batch.set(ref, {
            ticker: c.ticker + suffix,
            companyName: c.name,
            market: sample.market || 'IN',
            currency: sample.currency || 'INR',
            side: 'buy',
            price,
            quantity: 1,
            tradeDate: g.record,
            description: desc,
            sector: SECTORS.includes(c.sector) ? c.sector : OTHER,
            sourceUrl: '',
            aliasId: sample.aliasId || null,
            alias: sample.alias || null,
            up: 0,
            down: 0,
            costSplit: { from: g.parent, pct: c.pct, record: g.record },
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          });
          await batch.commit();
        });
      }
      // Total cost before and after must match (allowing paise rounding).
      if (Math.abs(after - before) > 0.01 * (g.children.length + 1) * boughtQty) n.unbalanced += 1;
    }
  }
  console.log(
    `${apply ? 'APPLY' : 'DRY RUN'} · demerger groups found: ${n.groups} · skipped (no parent buy before record date): ${n.skipped}`
  );
  console.log(
    `Parent buys to re-cost: ${n.parents} · free demerged trades to price: ${n.children} · missing pieces to log: ${n.created}`
  );
  console.log(
    `Cost balanced (parent + pieces = original): ${n.unbalanced ? `NO for ${n.unbalanced} group(s)` : 'yes'}`
  );
  if (n.unbalanced) {
    console.log('Nothing written: totals did not balance.');
    return;
  }
  if (!apply) return;
  for (const w of writes) await w();
  console.log(`Done · ${writes.length} writes.`);
}

async function ratingRules() {
  const src = fs
    .readFileSync(path.join(__dirname, '../src/services/stocks/ratings.js'), 'utf8')
    .match(/export const DEFAULT_RULES = (\{[\s\S]*?\n\});/);
  if (!src) throw new Error('DEFAULT_RULES not found in ratings.js');
  // eslint-disable-next-line no-new-func
  const RULES = new Function(`return ${src[1]};`)();
  let n = 0;
  for (const [key, rule] of Object.entries(RULES)) {
    const ref = db.doc(`stockParameters/${key}`);
    const snap = await ref.get();
    if (!snap.exists) {
      console.log(`  ${key}: no such parameter, skipped`);
      continue;
    }
    console.log(
      `  ${key}: ${rule.ratingBasis} · target ${rule.ratingTarget} · okay ${rule.ratingOkay}`
    );
    n += 1;
    if (apply) await ref.set(rule, { merge: true });
  }
  console.log(`${apply ? 'Updated' : 'Would update'} ${n} parameters.`);
}

async function ratingsStatus() {
  const snap = await db.doc('stockRatings/latest').get();
  if (!snap.exists)
    return console.log(
      'stockRatings/latest does not exist — the function has not saved anything yet.'
    );
  const d = snap.data();
  const r = d.ratings || {};
  const syms = Object.keys(r);
  const empty = syms.filter(s => r[s].empty).length;
  console.log(`symbols: ${syms.length} · with data: ${syms.length - empty} · empty: ${empty}`);
  console.log(
    `updatedAt: ${d.updatedAt ? new Date(d.updatedAt).toISOString() : '—'} · lockUntil: ${d.lockUntil ? new Date(d.lockUntil).toISOString() : '—'}`
  );
  const keys = [
    'revenueYoY',
    'netProfitYoY',
    'epsYoY',
    'assetsYoY',
    'debtToProfit',
    'roe',
    'pe',
    'de',
  ];
  keys.forEach(k => console.log(`  ${k}: ${syms.filter(s => r[s][k]).length}`));
  const p = await db.doc('stockPrices/latest').get();
  const pd = p.exists ? p.data() : {};
  const tracked = new Set([
    ...Object.values(pd.tradeKeys || {}),
    ...Object.values(pd.companyKeys || {}),
  ]);
  console.log(`tracked symbols in stockPrices: ${tracked.size}`);
  syms
    .filter(s => !r[s].empty)
    .slice(0, 3)
    .forEach(s => console.log(`  sample ${s}: ${JSON.stringify(r[s])}`));
}

// Run the stockRatings fetcher here (same code as the function) on a few
// tracked symbols, 4 at a time like the function, and print what came back.
async function ratingsProbe(list) {
  const fetchRatingMetrics = require('../functions/ratings')({ log: { warn: () => {} } });
  let symbols = list;
  if (!symbols.length) {
    const p = await db.doc('stockPrices/latest').get();
    const pd = p.exists ? p.data() : {};
    symbols = [
      ...new Set([...Object.values(pd.tradeKeys || {}), ...Object.values(pd.companyKeys || {})]),
    ].slice(0, 12);
  }
  const queue = [...symbols];
  const worker = async () => {
    while (queue.length) {
      const s = queue.shift();
      const errors = [];
      const t0 = Date.now();
      let m = null;
      try {
        m = await fetchRatingMetrics(s, errors);
      } catch (e) {
        errors.push(`threw: ${e.message}`);
      }
      const got = m ? Object.keys(m).filter(k => k !== 'at' && m[k]) : [];
      console.log(`${s} · ${Date.now() - t0}ms · metrics: ${got.join(',') || 'none'}`);
      const sr = await fetchRatingMetrics.series(s, errors);
      ['q', 'a'].forEach(k => {
        const keys = ['revenue', 'income', 'eps', 'assets', 'debt', 'equity'];
        console.log(
          `    ${k}: ${sr[k].length} periods · ` +
            keys.map(f => `${f} ${sr[k].filter(x => x[f] != null).length}`).join(' · ') +
            ` · days ${sr[k]
              .slice(0, 6)
              .map(x => x.day)
              .join(',')}`
        );
      });
      errors.forEach(e => console.log(`    ${String(e).slice(0, 220)}`));
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

// Try variations of Yahoo's fundamentals request and print how many points come back.
async function yahooRaw(symbol) {
  const now = Math.floor(Date.now() / 1000);
  const H = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  };
  const variants = {
    few_q_2016: ['quarterlyTotalRevenue,quarterlyDilutedEPS,quarterlyNetIncome', 1451606400],
    few_a_2016: ['annualTotalRevenue,annualDilutedEPS,annualNetIncome', 1451606400],
    trailing: ['trailingDilutedEPS,trailingTotalRevenue,trailingNetIncome', 1451606400],
    q_5y: ['quarterlyTotalRevenue,quarterlyDilutedEPS', now - 5 * 365 * 86400],
    eps_basic: ['quarterlyBasicEPS,annualBasicEPS,annualDilutedEPS', 1451606400],
  };
  for (const [name, [types, p1]] of Object.entries(variants)) {
    for (const host of ['query1', 'query2']) {
      const url = `https://${host}.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${symbol}?symbol=${symbol}&type=${types}&period1=${p1}&period2=${now}`;
      try {
        const r = await fetch(url, { headers: H });
        const j = r.ok ? await r.json() : null;
        const res = (j && j.timeseries && j.timeseries.result) || [];
        const desc = res
          .map(x => {
            const t = x.meta.type[0];
            const pts = (x[t] || []).filter(Boolean);
            return `${t}=${pts.length}${pts.length ? `(${pts[0].asOfDate}..${pts[pts.length - 1].asOfDate})` : ''}`;
          })
          .join(' ');
        console.log(`${name} ${host} HTTP ${r.status}: ${desc}`);
      } catch (e) {
        console.log(`${name} ${host}: ${e.message}`);
      }
    }
  }
}

(async () => {
  if (mode === 'private-qty') await privateQty();
  else if (mode === 'demerger') await demerger();
  else if (mode === 'rating-rules') await ratingRules();
  else if (mode === 'ratings-status') await ratingsStatus();
  else if (mode === 'yahoo-raw') await yahooRaw(String(rest[0] || 'RELIANCE.NS'));
  else if (mode === 'ratings-probe')
    await ratingsProbe(
      String(rest[0] || '')
        .split(';')
        .map(x => x.trim())
        .filter(Boolean)
    );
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
    console.error(
      'Usage: stocksAdmin.js list | lookup "a;b" | sectors [--apply] | private-qty [--apply] | demerger [--apply]'
    );
    process.exit(1);
  }
  process.exit(0);
})().catch(e => {
  console.error(e);
  process.exit(1);
});
