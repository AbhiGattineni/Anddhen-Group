import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import GrahamPanel from './GrahamPanel';
import { callFunction } from 'src/services/connector/functions';

jest.mock('src/services/connector/functions', () => ({ callFunction: jest.fn() }));

beforeEach(() => {
  callFunction.mockReset();
});

it('loads daily Graham data, displays both formulas, and supports what-if edits with reset', async () => {
  callFunction.mockResolvedValue({
    symbol: 'TESTCO.NS',
    usedSymbol: 'TESTCO.NS',
    day: '2026-12-21',
    market: 'IN',
    currency: 'INR',
    price: 400,
    eps: 40,
    epsSource: 'TTM (Yahoo)',
    bvps: 200,
    bvpsSource: 'Yahoo',
    growthPct: 12,
    rawGrowthPct: 12,
    growthCapped: false,
    growthSource: 'Analyst 5Y EPS est. (Yahoo)',
    bondYield: {
      value: 7.4,
      source: 'India 10Y G-Sec + 0.60% AAA spread (FRED)',
      asOf: '2026-12-21',
    },
    empty: false,
  });

  render(
    <GrahamPanel
      symbol="TESTCO.NS"
      quote={{ price: 400, currency: 'INR' }}
      fallbackCurrency="INR"
      canRefresh
    />
  );

  // Graham Number: √(22.5 × 40 × 200) = 424.26
  expect(await screen.findByText('₹424.26')).toBeInTheDocument();
  // Revised Intrinsic Value: 40 × (8.5 + 24) × 4.4 ÷ 7.4 = 772.97
  expect(screen.getByText('₹772.97')).toBeInTheDocument();
  expect(screen.getByText('Near fair value')).toBeInTheDocument();
  expect(screen.getByText('Undervalued')).toBeInTheDocument();

  // What-if edit on growth rate g -> updates Revised Intrinsic Value immediately and reveals Reset
  const growthInput = screen.getByLabelText(/Growth rate g/i);
  fireEvent.change(growthInput, { target: { value: '0' } });
  // 40 × 8.5 × 4.4 ÷ 7.4 = 202.16
  expect(screen.getByText('₹202.16')).toBeInTheDocument();
  expect(screen.getByText('Overvalued')).toBeInTheDocument();

  const resetBtn = screen.getByRole('button', { name: /Reset/i });
  fireEvent.click(resetBtn);
  expect(screen.getByText('₹772.97')).toBeInTheDocument();
});

it('handles stocks with no Yahoo fundamentals gracefully and lets users compute manually', async () => {
  callFunction.mockResolvedValue({
    symbol: 'VAML.NS',
    usedSymbol: 'VAML.NS',
    day: '2026-12-21',
    market: 'IN',
    currency: 'INR',
    price: null,
    eps: null,
    epsSource: null,
    bvps: null,
    bvpsSource: null,
    growthPct: null,
    rawGrowthPct: null,
    growthCapped: false,
    growthSource: null,
    bondYield: { value: 7.4, source: 'India 10Y AAA benchmark fallback', asOf: '2026-12-21' },
    empty: true,
  });

  render(<GrahamPanel symbol="VAML.NS" quote={null} fallbackCurrency="INR" canRefresh={false} />);

  expect(await screen.findByText(/Needs EPS and Book Value per share/i)).toBeInTheDocument();

  // Manual entry allows on-the-spot calculation even when Yahoo has no data
  fireEvent.change(screen.getByLabelText(/EPS \(TTM\)/i), { target: { value: '10' } });
  fireEvent.change(screen.getByLabelText(/Book Value/i), { target: { value: '40' } });
  expect(screen.getByText('₹94.87')).toBeInTheDocument();
});
