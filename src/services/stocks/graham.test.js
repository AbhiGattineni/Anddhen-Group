import {
  calcGrahamNumber,
  calcGrahamIntrinsic,
  compareToPrice,
  evaluateGraham,
  formatGrahamMoney,
} from './graham';

jest.mock('src/services/connector/functions', () => ({ callFunction: jest.fn() }));

describe('Benjamin Graham valuation formulas', () => {
  it('calculates Graham Number accurately: √(22.5 × EPS × BVPS)', () => {
    // √(22.5 × 10 × 40) = √9000 = 94.8683... -> 94.87
    expect(calcGrahamNumber(10, 40)).toEqual({ value: 94.87, reason: null });
  });

  it('rejects missing or non-positive EPS / BVPS for Graham Number', () => {
    expect(calcGrahamNumber(null, 40).value).toBeNull();
    expect(calcGrahamNumber(-2, 40)).toEqual({
      value: null,
      reason: 'Requires positive EPS (loss-making)',
    });
    expect(calcGrahamNumber(10, -5)).toEqual({
      value: null,
      reason: 'Requires positive Book Value per share',
    });
  });

  it('calculates Revised Intrinsic Value (1974): EPS × (8.5 + 2g) × 4.4 ÷ Y', () => {
    // 50 × (8.5 + 2 × 12) × 4.4 ÷ 7.4 = 50 × 32.5 × 4.4 ÷ 7.4 = 7150 ÷ 7.4 = 966.216... -> 966.22
    expect(calcGrahamIntrinsic(50, 12, 7.4)).toEqual({ value: 966.22, reason: null });
    // Classic baseline: Y = 4.4 collapses to EPS × (8.5 + 2g)
    expect(calcGrahamIntrinsic(10, 10, 4.4)).toEqual({ value: 285, reason: null });
  });

  it('rejects invalid inputs for Revised Intrinsic Value', () => {
    expect(calcGrahamIntrinsic(0, 10, 5).value).toBeNull();
    expect(calcGrahamIntrinsic(10, null, 5).value).toBeNull();
    expect(calcGrahamIntrinsic(10, 10, 0).value).toBeNull();
    expect(calcGrahamIntrinsic(10, -5, 5).value).toBeNull();
  });

  it('computes Margin of Safety, Upside, and Verdict thresholds against LTP', () => {
    // Intrinsic 150 vs LTP 100 -> MoS = 33.3%, upside = +50.0% -> Undervalued
    expect(compareToPrice(150, 100)).toEqual({
      marginOfSafetyPct: 33.3,
      upsidePct: 50,
      verdict: 'undervalued',
      label: 'Undervalued',
    });
    // Intrinsic 105 vs LTP 100 -> MoS = 4.8%, upside = +5.0% -> Near fair value
    expect(compareToPrice(105, 100)).toEqual({
      marginOfSafetyPct: 4.8,
      upsidePct: 5,
      verdict: 'fair',
      label: 'Near fair value',
    });
    // Intrinsic 80 vs LTP 100 -> MoS = -25.0%, upside = -20.0% -> Overvalued
    expect(compareToPrice(80, 100)).toEqual({
      marginOfSafetyPct: -25,
      upsidePct: -20,
      verdict: 'overvalued',
      label: 'Overvalued',
    });
  });

  it('evaluates both formulas together via evaluateGraham', () => {
    const res = evaluateGraham({
      eps: 20,
      bvps: 100,
      growthPct: 10,
      bondYieldPct: 5.5,
      price: 200,
    });
    expect(res.grahamNumber.value).toBe(212.13);
    expect(res.grahamNumber.vsPrice.verdict).toBe('fair');
    // 20 × 28.5 × 4.4 / 5.5 = 456
    expect(res.intrinsicValue.value).toBe(456);
    expect(res.intrinsicValue.vsPrice.verdict).toBe('undervalued');
  });

  it('formats currencies cleanly', () => {
    expect(formatGrahamMoney(1234.5, 'INR')).toBe('₹1,234.50');
    expect(formatGrahamMoney(98.4, 'USD')).toBe('$98.40');
    expect(formatGrahamMoney(null, 'INR')).toBe('—');
  });
});
