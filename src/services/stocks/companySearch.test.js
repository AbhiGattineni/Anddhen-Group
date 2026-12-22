import {
  searchCompaniesInDb,
  searchCompaniesDbFirst,
  clearCompanySearchCache,
} from './companySearch';
import { callFunction } from 'src/services/connector/functions';

jest.mock('src/services/connector/functions', () => ({ callFunction: jest.fn() }));
jest.mock('src/services/stocks/stocks', () => ({
  listCompanies: jest.fn(() => Promise.resolve([])),
}));
jest.mock('src/services/stocks/symbolSearch', () => ({
  searchSymbols: jest.fn(() => Promise.resolve([])),
}));

const DB_COMPANIES = [
  {
    id: 'c1',
    name: 'Reliance Industries',
    ticker: 'RELIANCE.NS',
    exchange: 'NSE',
    sector: 'Energy',
  },
  { id: 'c2', name: 'Apple Inc.', ticker: 'AAPL', exchange: 'NASDAQ', sector: 'IT & Tech' },
  { id: 'c3', name: 'Siemens AG', ticker: 'SIE.DE', exchange: 'XETRA', sector: 'Industrials' },
];

beforeEach(() => {
  callFunction.mockReset();
  clearCompanySearchCache();
});

describe('DB-first company search', () => {
  it('returns matching DB companies without calling the Yahoo API', async () => {
    const res = await searchCompaniesDbFirst('Reliance', {
      companies: DB_COMPANIES,
      markets: ['IN', 'US'],
    });
    expect(res.source).toBe('db');
    expect(res.results).toHaveLength(1);
    expect(res.results[0]).toMatchObject({
      ticker: 'RELIANCE',
      symbol: 'RELIANCE.NS',
      market: 'IN',
      currency: 'INR',
      fromDb: true,
    });
    expect(callFunction).not.toHaveBeenCalled();
  });

  it('falls back to searchSymbols API when company is not in DB and filters to India/US', async () => {
    callFunction.mockResolvedValue({
      results: [
        {
          symbol: 'NVDA',
          ticker: 'NVDA',
          name: 'NVIDIA Corporation',
          exchange: 'NASDAQ',
          market: 'US',
          currency: 'USD',
        },
        {
          symbol: 'NVDA.DE',
          ticker: 'NVDA',
          name: 'NVIDIA Euro',
          exchange: 'XETRA',
          market: 'OTHER',
          currency: '',
        },
      ],
    });

    const res = await searchCompaniesDbFirst('NVIDIA', {
      companies: DB_COMPANIES,
      markets: ['IN', 'US'],
    });
    expect(callFunction).toHaveBeenCalledWith('searchSymbols', { query: 'NVIDIA' });
    expect(res.source).toBe('api');
    expect(res.results).toHaveLength(1);
    expect(res.results[0]).toMatchObject({
      ticker: 'NVDA',
      market: 'US',
      currency: 'USD',
      fromDb: false,
    });
  });

  it('filters DB matches by allowed markets', () => {
    expect(searchCompaniesInDb('Siemens', DB_COMPANIES, ['IN', 'US'])).toEqual([]);
    expect(searchCompaniesInDb('Apple', DB_COMPANIES, ['IN', 'US'])).toHaveLength(1);
  });
});
