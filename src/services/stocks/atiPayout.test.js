import {
  ATI_TAX_RATE,
  ATI_PAYOUT_RATE,
  calcTaxAndPayout,
  computeAtiSummary,
  extractAtiTradesFromStatuses,
  formatAtiTradesSummary,
} from './atiPayout';

describe('ATI profit, 15% tax, and 20% post-tax payout', () => {
  it('calculates 15% tax and 20% employee payout on positive profits', () => {
    expect(ATI_TAX_RATE).toBe(0.15);
    expect(ATI_PAYOUT_RATE).toBe(0.2);
    // Gross 10,000 -> 15% tax = 1,500 -> after-tax = 8,500 -> 20% payout = 1,700
    expect(calcTaxAndPayout(10000)).toEqual({
      grossProfit: 10000,
      tax: 1500,
      afterTaxProfit: 8500,
      payout: 1700,
      paid: 0,
      balanceDue: 1700,
    });
  });

  it('deducts previously paid amounts from balanceDue without going negative', () => {
    expect(calcTaxAndPayout(10000, 700)).toEqual({
      grossProfit: 10000,
      tax: 1500,
      afterTaxProfit: 8500,
      payout: 1700,
      paid: 700,
      balanceDue: 1000,
    });
    expect(calcTaxAndPayout(10000, 2500).balanceDue).toBe(0);
  });

  it('returns zero tax and zero payout on losses or zero profit', () => {
    expect(calcTaxAndPayout(-4000)).toEqual({
      grossProfit: -4000,
      tax: 0,
      afterTaxProfit: -4000,
      payout: 0,
      paid: 0,
      balanceDue: 0,
    });
    expect(calcTaxAndPayout(0).payout).toBe(0);
  });

  it('computes realized and unrealized P&L separately per currency using weighted average cost', () => {
    const trades = [
      {
        side: 'buy',
        market: 'IN',
        ticker: 'RELIANCE',
        companyName: 'Reliance Industries',
        price: 1000,
        quantity: 10,
        currency: 'INR',
        tradeDate: '2026-12-01',
      },
      {
        side: 'sell',
        market: 'IN',
        ticker: 'RELIANCE',
        companyName: 'Reliance Industries',
        price: 1200,
        quantity: 4,
        currency: 'INR',
        tradeDate: '2026-12-10',
      },
      {
        side: 'buy',
        market: 'US',
        ticker: 'AAPL',
        companyName: 'Apple Inc.',
        price: 200,
        quantity: 5,
        currency: 'USD',
        tradeDate: '2026-12-05',
      },
    ];
    const live = {
      prices: {
        'RELIANCE.NS': { price: 1250, currency: 'INR' },
        AAPL: { price: 220, currency: 'USD' },
      },
      tradeKeys: { 'IN:RELIANCE': 'RELIANCE.NS', 'US:AAPL': 'AAPL' },
    };

    const summaries = computeAtiSummary(trades, live, { INR: 50 });
    expect(summaries).toHaveLength(2);

    const inr = summaries.find(s => s.currency === 'INR');
    // Realized: 4 × (1200 - 1000) = 800 -> tax 120 -> afterTax 680 -> payout 136 -> paid 50 -> due 86
    expect(inr.realized).toEqual({
      grossProfit: 800,
      tax: 120,
      afterTaxProfit: 680,
      payout: 136,
      paid: 50,
      balanceDue: 86,
    });
    // Unrealized: 6 open shares × (1250 - 1000) = 1500
    expect(inr.unrealized.grossProfit).toBe(1500);
    expect(inr.total.grossProfit).toBe(2300);

    const usd = summaries.find(s => s.currency === 'USD');
    expect(usd.realized.grossProfit).toBe(0);
    // Unrealized: 5 × (220 - 200) = 100 -> payout 17
    expect(usd.unrealized.grossProfit).toBe(100);
    expect(usd.total.payout).toBe(17);
  });

  it('extracts ATI trades from status rows and formats readable summaries', () => {
    const extracted = extractAtiTradesFromStatuses([
      {
        uid: 'u1',
        name: 'Asha',
        date: '2026-12-22',
        atiTrades: [
          { side: 'buy', ticker: 'TCS', quantity: 2, price: 3500, currency: 'INR', market: 'IN' },
        ],
      },
    ]);
    expect(extracted).toHaveLength(1);
    expect(extracted[0].employeeName).toBe('Asha');
    expect(extracted[0].tradeDate).toBe('2026-12-22');
    expect(formatAtiTradesSummary(extracted)).toBe('BUY 2 TCS @ INR 3,500');
  });
});
