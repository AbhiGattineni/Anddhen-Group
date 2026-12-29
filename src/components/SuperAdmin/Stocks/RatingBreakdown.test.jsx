import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { badRuleText, rateStock, ruleFor } from 'src/services/stocks/ratings';
import { RatingBreakdown } from './Rating';

const PARAMS = [
  { key: 'revenue', name: 'Revenue', unit: 'Cr', higherIsBetter: true },
  { key: 'netProfit', name: 'Net Profit', unit: 'Cr', higherIsBetter: true },
  { key: 'debt', name: 'Total Debt', unit: 'Cr', higherIsBetter: false },
  { key: 'roe', name: 'Return on Equity', unit: '%', higherIsBetter: true },
  { key: 'peRatio', name: 'P/E Ratio', unit: 'x', higherIsBetter: false },
];

const METRICS = {
  revenueYoY: { value: 24.06, basis: 'year' },
  netProfitYoY: { value: 18.5, basis: 'TTM' },
  debtToProfit: { value: 1.4, basis: 'quarter' },
  roe: { value: 19.2 },
  pe: { value: 22.1 },
};

describe('badRuleText', () => {
  it('formats opposite strict bounds for yoy, xProfit, and level rules', () => {
    const revRule = ruleFor(PARAMS[0]);
    expect(badRuleText(PARAMS[0], revRule)).toBe('< +5% YoY');

    const debtRule = ruleFor(PARAMS[2]);
    expect(badRuleText(PARAMS[2], debtRule)).toBe('> 3× net profit');

    const roeRule = ruleFor(PARAMS[3]);
    expect(badRuleText(PARAMS[3], roeRule)).toBe('< 10%');

    const peRule = ruleFor(PARAMS[4]);
    expect(badRuleText(PARAMS[4], peRule)).toBe('> 35×');
  });

  it('falls back to target when okay threshold is absent', () => {
    expect(
      badRuleText(
        { key: 'peRatio', unit: 'x' },
        { basis: 'level', target: 25, okay: null, higher: false }
      )
    ).toBe('> 25×');
  });
});

describe('RatingBreakdown clean modal layout', () => {
  it('shows only parameter names without explanatory notes and omits the footer paragraph', () => {
    const result = rateStock(METRICS, PARAMS, 'IT');
    render(<RatingBreakdown result={result} loading={false} />);

    expect(screen.getByText('Revenue')).toBeInTheDocument();
    expect(screen.getByText('Net Profit')).toBeInTheDocument();
    expect(screen.getByText('Total Debt')).toBeInTheDocument();
    expect(screen.getByText('Return on Equity')).toBeInTheDocument();
    expect(screen.getByText('P/E Ratio')).toBeInTheDocument();

    // Explanatory notes per parameter must not be rendered
    expect(screen.queryByText(/Company size changes/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Profit should grow faster/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Debt should be falling/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Standard for India and value stocks/i)).not.toBeInTheDocument();

    // Bottom footer explanation must not be rendered
    expect(
      screen.queryByText(/1 point when a parameter meets its target/i)
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/A screening aid, not investment advice/i)).not.toBeInTheDocument();
  });

  it('shows only the metric value without comparison basis sub-labels in the Value column', () => {
    const result = rateStock(METRICS, PARAMS, 'IT');
    render(<RatingBreakdown result={result} loading={false} />);

    expect(screen.getByText('+24.06% YoY')).toBeInTheDocument();
    expect(screen.getByText('+18.5% YoY')).toBeInTheDocument();
    expect(screen.queryByText('FY vs previous FY')).not.toBeInTheDocument();
    expect(screen.queryByText('12 months vs prior 12')).not.toBeInTheDocument();
    expect(screen.queryByText('vs same quarter last year')).not.toBeInTheDocument();
  });

  it('displays good, okay, and bad thresholds in the Target column', () => {
    const result = rateStock(METRICS, PARAMS, 'IT');
    render(<RatingBreakdown result={result} loading={false} />);

    const rows = screen.getAllByRole('row');
    // Row 1 is Revenue
    const revCells = within(rows[1]).getAllByRole('cell');
    expect(revCells[2]).toHaveTextContent('good ≥ +10% YoY');
    expect(revCells[2]).toHaveTextContent('okay ≥ +5% YoY');
    expect(revCells[2]).toHaveTextContent('bad < +5% YoY');

    // Row 3 is Total Debt
    const debtCells = within(rows[3]).getAllByRole('cell');
    expect(debtCells[2]).toHaveTextContent('good ≤ 2× net profit');
    expect(debtCells[2]).toHaveTextContent('okay ≤ 3× net profit');
    expect(debtCells[2]).toHaveTextContent('bad > 3× net profit');

    // Row 5 is P/E Ratio
    const peCells = within(rows[5]).getAllByRole('cell');
    expect(peCells[2]).toHaveTextContent('good ≤ 25×');
    expect(peCells[2]).toHaveTextContent('okay ≤ 35×');
    expect(peCells[2]).toHaveTextContent('bad > 35×');
  });
});
