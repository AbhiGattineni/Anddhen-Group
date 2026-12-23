/**
 * ATI (Anddhen Trading & Investment) profit, 15% tax, and 20% employee payout
 * calculation for trades logged through the Timesheet.
 *
 * Payout formula (per user policy):
 *   - Tax on positive profits: 15%
 *   - After-tax profit:        grossProfit × (1 − 0.15) = 0.85 × grossProfit
 *   - Employee payout:         20% of after-tax profit  = 0.17 × grossProfit
 *   - On losses (profit ≤ 0):  tax = 0, payout = 0
 *
 * Designed so future paid Transactions can pass `paidByCurrency` (e.g. { INR: 5000 })
 * and automatically reduce `balanceDue = max(0, payout − paid)`.
 */

export const ATI_TAX_RATE = 0.15;
export const ATI_PAYOUT_RATE = 0.2;

const r2 = v => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);

/** Compute tax, after-tax profit, employee payout, and balance due (defaults: 15% tax, 20% payout). */
export function calcTaxAndPayout(grossProfit, paidAmount = 0, options = {}) {
  const taxRate =
    Number.isFinite(Number(options?.taxRate)) && Number(options.taxRate) >= 0
      ? Number(options.taxRate)
      : ATI_TAX_RATE;
  const payoutRate =
    Number.isFinite(Number(options?.payoutRate)) && Number(options.payoutRate) >= 0
      ? Number(options.payoutRate)
      : ATI_PAYOUT_RATE;
  const gross = r2(Number(grossProfit) || 0);
  const paid = r2(Math.max(0, Number(paidAmount) || 0));
  if (gross <= 0) {
    return {
      grossProfit: gross,
      tax: 0,
      afterTaxProfit: gross,
      payout: 0,
      paid,
      balanceDue: 0,
    };
  }
  const tax = r2(gross * taxRate);
  const afterTaxProfit = r2(gross - tax);
  const payout = r2(afterTaxProfit * payoutRate);
  const balanceDue = r2(Math.max(0, payout - paid));
  return { grossProfit: gross, tax, afterTaxProfit, payout, paid, balanceDue };
}

/** Resolve the live price (LTP) for an ATI trade from the livePrices map. */
export function livePriceForAtiTrade(live, trade) {
  if (!live || !live.prices || !trade?.ticker) return null;
  const ticker = String(trade.ticker).trim().toUpperCase();
  const market = String(trade.market || 'IN').toUpperCase();
  const tradeKey = `${market}:${ticker}`;
  const mappedSym = live.tradeKeys?.[tradeKey];
  if (mappedSym && live.prices[mappedSym]?.price != null) return live.prices[mappedSym].price;
  if (live.prices[ticker]?.price != null) return live.prices[ticker].price;
  if (market === 'IN') {
    if (live.prices[`${ticker}.NS`]?.price != null) return live.prices[`${ticker}.NS`].price;
    if (live.prices[`${ticker}.BO`]?.price != null) return live.prices[`${ticker}.BO`].price;
  }
  return null;
}

/**
 * Compute per-currency realized & unrealized P&L, 15% tax, and 20% post-tax payout
 * across a list of ATI trades using chronological weighted-average cost basis.
 *
 * Returns an array of currency summaries: [{ currency, tradeCount, buyCount, sellCount,
 * openPositions, invested, currentValue, realized, unrealized, total, positions }].
 */
export function computeAtiSummary(trades, livePrices = null, paidByCurrency = {}, options = {}) {
  const byCurrency = new Map();

  // Sort chronologically; on the same date process buys before sells so intraday
  // round-trips match cleanly against their buy cost.
  const ordered = [...(trades || [])]
    .filter(t => t && t.ticker && Number(t.price) > 0 && Number(t.quantity) > 0)
    .sort((a, b) => {
      const d = String(a.tradeDate || '').localeCompare(String(b.tradeDate || ''));
      if (d !== 0) return d;
      if (a.side === b.side) return 0;
      return a.side === 'buy' ? -1 : 1;
    });

  ordered.forEach(t => {
    const currency = String(t.currency || (t.market === 'US' ? 'USD' : 'INR')).toUpperCase();
    const ticker = String(t.ticker).trim().toUpperCase();
    const market = String(t.market || (currency === 'USD' ? 'US' : 'IN')).toUpperCase();
    const qty = Number(t.quantity);
    const price = Number(t.price);

    let bucket = byCurrency.get(currency);
    if (!bucket) {
      bucket = {
        currency,
        tradeCount: 0,
        buyCount: 0,
        sellCount: 0,
        lots: new Map(),
      };
      byCurrency.set(currency, bucket);
    }

    bucket.tradeCount += 1;
    const lotKey = `${market}:${ticker}`;
    let lot = bucket.lots.get(lotKey);
    if (!lot) {
      lot = {
        market,
        ticker,
        companyName: t.companyName || ticker,
        currency,
        openQty: 0,
        openCost: 0,
        realizedPnl: 0,
        buyCount: 0,
        sellCount: 0,
      };
      bucket.lots.set(lotKey, lot);
    }
    if (!lot.companyName && t.companyName) lot.companyName = t.companyName;

    if (t.side === 'buy') {
      bucket.buyCount += 1;
      lot.buyCount += 1;
      lot.openQty += qty;
      lot.openCost += qty * price;
    } else if (t.side === 'sell') {
      bucket.sellCount += 1;
      lot.sellCount += 1;
      if (lot.openQty > 0) {
        const avgCost = lot.openCost / lot.openQty;
        const matched = Math.min(qty, lot.openQty);
        lot.realizedPnl += (price - avgCost) * matched;
        lot.openQty -= matched;
        lot.openCost = lot.openQty > 0 ? lot.openQty * avgCost : 0;
      }
    }
  });

  const summaries = [];
  byCurrency.forEach(bucket => {
    let realizedProfit = 0;
    let unrealizedProfit = 0;
    let invested = 0;
    let currentValue = 0;
    let openPositions = 0;
    const positions = [];

    bucket.lots.forEach(lot => {
      realizedProfit += lot.realizedPnl;
      const avgCost = lot.openQty > 0 ? lot.openCost / lot.openQty : null;
      const ltp = lot.openQty > 0 ? livePriceForAtiTrade(livePrices, lot) : null;
      let unrealizedPnl = null;
      if (lot.openQty > 0) {
        openPositions += 1;
        invested += lot.openCost;
        if (ltp != null) {
          currentValue += ltp * lot.openQty;
          unrealizedPnl = (ltp - avgCost) * lot.openQty;
          unrealizedProfit += unrealizedPnl;
        }
      }
      positions.push({
        market: lot.market,
        ticker: lot.ticker,
        companyName: lot.companyName,
        openQty: r2(lot.openQty),
        avgCost: avgCost != null ? r2(avgCost) : null,
        ltp: ltp != null ? r2(ltp) : null,
        realizedPnl: r2(lot.realizedPnl),
        unrealizedPnl: unrealizedPnl != null ? r2(unrealizedPnl) : null,
      });
    });

    const paid = Number(paidByCurrency[bucket.currency]) || 0;
    const realized = calcTaxAndPayout(realizedProfit, paid, options);
    const unrealized = calcTaxAndPayout(unrealizedProfit, 0, options);
    const total = calcTaxAndPayout(realizedProfit + unrealizedProfit, paid, options);

    summaries.push({
      currency: bucket.currency,
      tradeCount: bucket.tradeCount,
      buyCount: bucket.buyCount,
      sellCount: bucket.sellCount,
      openPositions,
      invested: r2(invested),
      currentValue: r2(currentValue),
      realized,
      unrealized,
      total,
      positions: positions.sort((a, b) => a.ticker.localeCompare(b.ticker)),
    });
  });

  return summaries.sort((a, b) => a.currency.localeCompare(b.currency));
}

/** Extract all ATI trades from an array of Status_updates rows. */
export function extractAtiTradesFromStatuses(statuses) {
  const out = [];
  (statuses || []).forEach(s => {
    const list = Array.isArray(s?.atiTrades) ? s.atiTrades : [];
    list.forEach(t => {
      out.push({
        ...t,
        tradeDate: t.tradeDate || s.date || '',
        uid: s.uid || s.user_id || '',
        employeeName: s.name || s.user_name || '',
      });
    });
  });
  return out;
}

/** Format a compact human-readable description from a list of ATI trades. */
export function formatAtiTradesSummary(trades) {
  return (trades || [])
    .filter(t => t && t.ticker)
    .map(t => {
      const side = String(t.side || 'buy').toUpperCase();
      const qty = Number(t.quantity) || 1;
      const ticker = String(t.ticker).trim().toUpperCase();
      const cur = String(t.currency || (t.market === 'US' ? 'USD' : 'INR')).toUpperCase();
      const price = Number(t.price);
      const priceStr = Number.isFinite(price)
        ? `${cur} ${price.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
        : '';
      return `${side} ${qty} ${ticker}${priceStr ? ` @ ${priceStr}` : ''}`;
    })
    .join('; ');
}
