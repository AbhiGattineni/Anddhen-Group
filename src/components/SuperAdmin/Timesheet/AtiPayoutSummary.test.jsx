import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import AtiPayoutSummary from './AtiPayoutSummary';

describe('AtiPayoutSummary', () => {
  it('renders Realized/Unrealized P&L, 15% tax, 20% post-tax payout, paid/balance, and stock breakdown', () => {
    const trades = [
      {
        side: 'buy',
        market: 'IN',
        ticker: 'INFY',
        companyName: 'Infosys',
        price: 1000,
        quantity: 10,
        currency: 'INR',
        tradeDate: '2026-12-01',
      },
      {
        side: 'sell',
        market: 'IN',
        ticker: 'INFY',
        companyName: 'Infosys',
        price: 1500,
        quantity: 4,
        currency: 'INR',
        tradeDate: '2026-12-15',
      },
    ];
    const livePrices = {
      prices: { 'INFY.NS': { price: 1600, currency: 'INR' } },
      tradeKeys: { 'IN:INFY': 'INFY.NS' },
    };

    render(
      <AtiPayoutSummary trades={trades} livePrices={livePrices} paidByCurrency={{ INR: 100 }} />
    );

    // Realized: 4 × 500 = +₹2,000.00; 15% tax = ₹300.00; after-tax = ₹1,700.00; 20% payout = ₹340.00; paid ₹100 -> balance ₹240.00
    expect(screen.getByText('+₹2,000.00')).toBeInTheDocument();
    expect(screen.getByText('₹340.00')).toBeInTheDocument();
    expect(screen.getByText(/Balance: ₹240\.00/)).toBeInTheDocument();

    // Expand per-stock breakdown table
    fireEvent.click(screen.getByRole('button', { name: /Show stock breakdown/i }));
    expect(screen.getByText('INFY')).toBeInTheDocument();
    expect(screen.getByText('Infosys')).toBeInTheDocument();
  });
});
