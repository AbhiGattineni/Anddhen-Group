import React from 'react';
import { render, screen } from '@testing-library/react';
import CompanyAnalysis from './CompanyAnalysis';
import GrahamPanel from './GrahamPanel';
import { callFunction } from 'src/services/connector/functions';
import { useAuth } from 'src/hooks/useAuth';
import { useLivePrices, priceForCompany, fmtAsOf } from 'src/services/stocks/livePrices';
import { subscribeTrades, getMyAlias, getNotes } from 'src/services/stocks/tradeJournal';
import { subscribeWatchlist } from 'src/services/stocks/watchlist';
import { subscribeCompanyLogs } from 'src/services/stocks/companyLogs';
import { useRatings } from 'src/services/stocks/ratings';

jest.mock('src/hooks/useAuth', () => ({ useAuth: jest.fn() }));
jest.mock('src/services/stocks/stocks', () => ({ saveCompany: jest.fn() }));
jest.mock('src/services/connector/functions', () => ({ callFunction: jest.fn() }));
jest.mock('src/services/stocks/livePrices', () => ({
  useLivePrices: jest.fn(),
  priceForCompany: jest.fn(),
  fmtAsOf: jest.fn(),
}));
jest.mock('src/services/stocks/tradeJournal', () => ({
  subscribeTrades: jest.fn(),
  getMyAlias: jest.fn(),
  getNotes: jest.fn(),
  marketLabel: m => m,
  NOTE_KINDS: [],
  cleanUrl: () => '',
}));
jest.mock('src/services/stocks/watchlist', () => ({
  subscribeWatchlist: jest.fn(),
  addToWatchlist: jest.fn(),
}));
jest.mock('src/services/stocks/companyLogs', () => ({
  subscribeCompanyLogs: jest.fn(),
  addCompanyLog: jest.fn(),
  deleteCompanyLog: jest.fn(),
}));
jest.mock('src/services/stocks/ratings', () => ({
  ...jest.requireActual('src/services/stocks/ratings'),
  useRatings: jest.fn(),
}));

beforeEach(() => {
  useAuth.mockReturnValue({ user: { uid: 'u1' } });
  useLivePrices.mockReturnValue({
    prices: {
      'RELIANCE.NS': { price: 1235.5, currency: 'INR', changePct: 0.85 },
    },
    tradeKeys: {},
    companyKeys: { c1: 'RELIANCE.NS' },
    fetchedAt: 1797881874453,
    loading: false,
    error: '',
    refresh: jest.fn(),
  });
  priceForCompany.mockImplementation((live, c) =>
    c ? live.prices[live.companyKeys[c.id]] || null : null
  );
  fmtAsOf.mockReturnValue('Dec 29, 3:05 PM');
  subscribeTrades.mockImplementation(cb => {
    cb([]);
    return () => {};
  });
  getMyAlias.mockResolvedValue(null);
  getNotes.mockResolvedValue([]);
  subscribeWatchlist.mockImplementation(cb => {
    cb({});
    return () => {};
  });
  subscribeCompanyLogs.mockImplementation((_id, cb) => {
    cb([]);
    return () => {};
  });
  useRatings.mockReturnValue({ ratings: {}, loading: false });
  callFunction.mockResolvedValue({
    symbol: 'RELIANCE.NS',
    usedSymbol: 'RELIANCE.NS',
    day: '2026-12-29',
    market: 'IN',
    currency: 'INR',
    price: 1235.5,
    eps: 60,
    epsSource: 'TTM (Yahoo)',
    bvps: 400,
    bvpsSource: 'Yahoo',
    growthPct: 12,
    rawGrowthPct: 12,
    growthCapped: false,
    growthSource: 'Analyst 5Y EPS est. (Yahoo)',
    bondYield: { value: 7.4, source: 'India 10Y AAA benchmark', asOf: '2026-12-29' },
    empty: false,
  });
});

describe('CompanyAnalysis modal LTP ribbon placement and clean GrahamPanel', () => {
  const companies = [
    {
      id: 'c1',
      name: 'Reliance Industries',
      ticker: 'RELIANCE.NS',
      exchange: 'NSE',
      sector: 'Energy',
    },
  ];
  const parameters = [{ key: 'revenue', name: 'Revenue', unit: 'Cr', higherIsBetter: true }];

  it('places the Live prices (LTP) ribbon and Refresh LTP button directly after Latest price at the top of the modal', async () => {
    render(
      <CompanyAnalysis
        target={{ companyId: 'c1' }}
        onHide={jest.fn()}
        companies={companies}
        parameters={parameters}
        onCompaniesChange={jest.fn()}
        canEdit={false}
      />
    );

    const quoteEl = screen.getByText('Latest price (LTP)').closest('.ca-quote');
    const ltpBarEl = screen.getByRole('button', { name: /Refresh LTP/i }).closest('.ltp-bar');
    const ratingHeading = screen.getByText('Anddhen rating');
    const grahamHeading = await screen.findByText('Benjamin Graham valuation');

    expect(quoteEl).toBeInTheDocument();
    expect(ltpBarEl).toBeInTheDocument();
    expect(screen.getByText(/Dec 29, 3:05 PM/)).toBeInTheDocument();

    // LtpBar is directly after .ca-quote and appears before Anddhen rating and Graham valuation
    expect(quoteEl.nextElementSibling).toBe(ltpBarEl);
    expect(
      ltpBarEl.compareDocumentPosition(ratingHeading) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(
      ltpBarEl.compareDocumentPosition(grahamHeading) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('omits the explanatory footer paragraph in GrahamPanel', async () => {
    render(
      <GrahamPanel
        symbol="RELIANCE.NS"
        quote={{ price: 1235.5, currency: 'INR' }}
        fallbackCurrency="INR"
        canRefresh
      />
    );

    expect(await screen.findByText('Benjamin Graham valuation')).toBeInTheDocument();
    expect(screen.queryByText(/Graham Number sets a defensive ceiling/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Revised Intrinsic Value scales by expected 5-year EPS growth/i)
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/A screening aid, not investment advice/i)).not.toBeInTheDocument();
  });
});
