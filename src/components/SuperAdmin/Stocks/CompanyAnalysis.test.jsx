import React from 'react';
import { render, screen } from '@testing-library/react';
import CompanyAnalysis from './CompanyAnalysis';

jest.mock('src/hooks/useAuth', () => ({ useAuth: () => ({ user: null }) }));
jest.mock('src/services/stocks/stocks', () => ({ saveCompany: jest.fn() }));
jest.mock('src/services/connector/functions', () => ({ callFunction: jest.fn() }));
jest.mock('src/services/stocks/livePrices', () => ({
  useLivePrices: () => ({
    prices: {
      'VAML.NS': { price: 345.15, currency: 'INR', changePct: -1.15 },
      'RELIANCE.NS': { price: 1235.5, currency: 'INR', changePct: 0.85 },
    },
    tradeKeys: { 'IN:VAML': 'VAML.NS' },
    companyKeys: { c1: 'RELIANCE.NS' },
    fetchedAt: 1797881874453,
    loading: false,
    error: '',
    refresh: jest.fn(),
  }),
  priceForCompany: (live, c) => (c ? live.prices[live.companyKeys[c.id]] || null : null),
  fmtAsOf: () => 'Dec 22, 3:00 PM',
}));
jest.mock('src/services/stocks/tradeJournal', () => ({
  subscribeTrades: cb => {
    cb([
      {
        id: 't1',
        market: 'IN',
        ticker: 'VAML',
        companyName: 'Vedanta Aluminium Metal',
        currency: 'INR',
        side: 'buy',
        price: 8.69,
        tradeDate: '2019-10-01',
        alias: 'QuietFox72',
      },
    ]);
    return () => {};
  },
  getMyAlias: () => Promise.resolve(null),
  getNotes: () => Promise.resolve([]),
  marketLabel: m => m,
  NOTE_KINDS: [],
  cleanUrl: () => '',
}));
jest.mock('src/services/stocks/watchlist', () => ({
  subscribeWatchlist: cb => {
    cb({});
    return () => {};
  },
  addToWatchlist: jest.fn(),
}));
jest.mock('src/services/stocks/companyLogs', () => ({
  subscribeCompanyLogs: (_id, cb) => {
    cb([]);
    return () => {};
  },
  addCompanyLog: jest.fn(),
  deleteCompanyLog: jest.fn(),
}));
jest.mock('src/services/stocks/ratings', () => ({
  ...jest.requireActual('src/services/stocks/ratings'),
  useRatings: () => ({ ratings: {}, loading: false }),
}));
jest.mock(
  './GrahamPanel',
  () =>
    function MockGrahamPanel() {
      return <div data-testid="graham-panel" />;
    }
);

describe('CompanyAnalysis modal LTP display', () => {
  const companies = [
    {
      id: 'c1',
      name: 'Reliance Industries',
      ticker: 'RELIANCE.NS',
      exchange: 'NSE',
      sector: 'Energy',
    },
  ];

  it('displays Latest price (LTP) and daily change for a Trade Journal stock without a company doc', () => {
    render(
      <CompanyAnalysis
        target={{ journalKey: 'IN:VAML' }}
        onHide={jest.fn()}
        companies={companies}
        parameters={[]}
        onCompaniesChange={jest.fn()}
        canEdit={false}
      />
    );

    expect(screen.getByText('Latest price (LTP)')).toBeInTheDocument();
    expect(screen.getByText('INR 345.15')).toBeInTheDocument();
    expect(screen.getByText(/1\.15% today/)).toBeInTheDocument();
  });

  it('displays Latest price (LTP) and daily change for a tracked company', () => {
    render(
      <CompanyAnalysis
        target={{ companyId: 'c1' }}
        onHide={jest.fn()}
        companies={companies}
        parameters={[]}
        onCompaniesChange={jest.fn()}
        canEdit={false}
      />
    );

    expect(screen.getByText('Latest price (LTP)')).toBeInTheDocument();
    expect(screen.getByText('INR 1,235.5')).toBeInTheDocument();
    expect(screen.getByText(/\+0\.85% today/)).toBeInTheDocument();
  });
});
