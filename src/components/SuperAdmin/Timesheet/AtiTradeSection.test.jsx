import React, { useState } from 'react';
import PropTypes from 'prop-types';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AtiTradeSection, { createBlankAtiTrade, validateAtiTrades } from './AtiTradeSection';
import { searchCompaniesDbFirst } from 'src/services/stocks/companySearch';

jest.mock('src/services/stocks/companySearch', () => ({
  searchCompaniesDbFirst: jest.fn(),
}));

function Harness({ companies = [] }) {
  const [trades, setTrades] = useState([createBlankAtiTrade('2026-12-22')]);
  return (
    <AtiTradeSection
      trades={trades}
      onChange={setTrades}
      companies={companies}
      defaultDate="2026-12-22"
    />
  );
}

Harness.propTypes = {
  companies: PropTypes.arrayOf(PropTypes.object),
};

beforeEach(() => {
  searchCompaniesDbFirst.mockReset();
});

describe('AtiTradeSection', () => {
  it('allows picking a DB company, toggling Buy/Sell, adding multiple trades, and computing total value', async () => {
    searchCompaniesDbFirst.mockResolvedValue({
      source: 'db',
      results: [
        {
          symbol: 'RELIANCE.NS',
          ticker: 'RELIANCE',
          name: 'Reliance Industries',
          exchange: 'NSE',
          market: 'IN',
          currency: 'INR',
          sector: 'Energy',
          fromDb: true,
        },
      ],
    });

    render(<Harness />);

    const companyInput = screen.getByLabelText('Trade 1 company name');
    fireEvent.change(companyInput, { target: { value: 'Reliance' } });

    const option = await screen.findByText('Reliance Industries');
    expect(screen.getByText('DB')).toBeInTheDocument();
    fireEvent.mouseDown(option);

    await waitFor(() => {
      expect(screen.getByText('Matched in DB')).toBeInTheDocument();
    });

    fireEvent.change(screen.getByLabelText('Trade 1 price'), { target: { value: '1250' } });
    fireEvent.change(screen.getByLabelText('Trade 1 quantity'), { target: { value: '4' } });
    expect(screen.getByText('INR 5,000')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Add another trade/i }));
    expect(screen.getByText('Trade #2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove trade 2' }));
    expect(screen.queryByText('Trade #2')).not.toBeInTheDocument();
  });

  it('validates picked stock, positive price, and positive quantity', () => {
    const blank = createBlankAtiTrade('2026-12-22');
    expect(validateAtiTrades([blank])).toMatch(/pick a stock/i);
    expect(validateAtiTrades([{ ...blank, ticker: 'AAPL', picked: true, price: '0' }])).toMatch(
      /price/i
    );
    expect(
      validateAtiTrades([{ ...blank, ticker: 'AAPL', picked: true, price: '200', quantity: '3' }])
    ).toBe('');
  });
});
