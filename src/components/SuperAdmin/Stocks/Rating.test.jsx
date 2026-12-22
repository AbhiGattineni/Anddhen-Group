import React from 'react';
import { render, screen } from '@testing-library/react';
import { rateStock } from 'src/services/stocks/ratings';
import { RatingBadge, RatingBreakdown } from './Rating';

jest.mock('src/services/connector/functions', () => ({ callFunction: jest.fn() }));

const PARAMS = [
  { key: 'revenue', name: 'Revenue', unit: '%', higherIsBetter: true },
  { key: 'netProfit', name: 'Net Profit', unit: '%', higherIsBetter: true },
  { key: 'debt', name: 'Total Debt', unit: 'Cr', higherIsBetter: false },
  { key: 'totalAssets', name: 'Total Assets', unit: '%', higherIsBetter: true },
  { key: 'roe', name: 'Return on Equity', unit: '%', higherIsBetter: true },
  { key: 'eps', name: 'EPS', unit: '₹', higherIsBetter: true },
  { key: 'peRatio', name: 'P/E Ratio', unit: 'x', higherIsBetter: false },
  { key: 'debtToEquity', name: 'Debt-to-Equity', unit: 'x', higherIsBetter: false },
];

describe('Anddhen rating missing-data reasons', () => {
  it('surfaces backend recent-IPO reason on hover badge and inside the modal', () => {
    const metrics = {
      empty: true,
      reason: {
        code: 'recent_ipo',
        listedOn: '2026-12-10',
        text: "Recently listed (Dec 10, 2026) — Yahoo Finance hasn't published financial statements yet.",
      },
    };
    const result = rateStock(metrics, PARAMS, 'Pharma & Healthcare');
    expect(result.score).toBeNull();
    expect(result.reason).toContain('Recently listed (Dec 10, 2026)');

    const { rerender } = render(<RatingBadge score={result.score} reason={result.reason} />);
    const badge = screen.getByText('—');
    expect(badge).toHaveAttribute('title', result.reason);

    rerender(<RatingBreakdown result={result} loading={false} />);
    expect(screen.getByText(result.reason)).toBeInTheDocument();
  });

  it('explains ETFs & Funds even when Yahoo lacks statements', () => {
    const result = rateStock({ empty: true }, PARAMS, 'ETFs & Funds');
    expect(result.score).toBeNull();
    expect(result.reason).toMatch(/ETF \/ fund/i);
  });

  it('shows loss-making reason specifically on the P/E Ratio row', () => {
    const metrics = {
      revenueYoY: { value: 20, basis: 'quarter' },
      netProfitYoY: { value: -10, basis: 'quarter' },
      epsYoY: { value: -10, basis: 'quarter' },
      assetsYoY: { value: 12, basis: 'quarter' },
      debtToProfit: { value: 999 },
      roe: { value: -5 },
      pe: null,
      peReason: 'Loss-making (negative TTM EPS)',
      de: { value: 0.4 },
    };
    const result = rateStock(metrics, PARAMS, 'IT & Tech');
    expect(result.score).not.toBeNull();
    const peRow = result.checks.find(c => c.param.key === 'peRatio');
    expect(peRow.why).toBe('Loss-making (negative TTM EPS)');
  });
});
