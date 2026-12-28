import React from 'react';
import { QueryClient, QueryClientProvider } from 'react-query';
import { render, screen, fireEvent } from '@testing-library/react';
import { fetchData } from 'src/react-query/useApis';
import { useUpdateData } from 'src/react-query/useFetchApis';
import { listAllStatuses } from 'src/services/timesheet/teamStatus';
import { getPayoutRatesConfig } from 'src/services/timesheet/payoutRates';
import { Transaction } from './Transaction';

jest.mock('src/react-query/useApis', () => ({
  fetchData: jest.fn(),
}));

jest.mock('src/react-query/useFetchApis', () => ({
  useUpdateData: jest.fn(),
}));

jest.mock('src/services/timesheet/teamStatus', () => ({
  listAllStatuses: jest.fn(),
}));

jest.mock('src/services/timesheet/payoutRates', () => ({
  getPayoutRatesConfig: jest.fn(),
  resolveAcsRates: () => ({ directRate: 8, easyApplyRate: 4, currency: 'INR', source: 'default' }),
  resolveAtiRates: () => ({
    taxRatePct: 15,
    payoutRatePct: 20,
    taxRate: 0.15,
    payoutRate: 0.2,
    source: 'default',
  }),
  normalizeStudentKey: s => String(s || '').toLowerCase(),
}));

jest.mock('src/components/organisms/Modal/TransactionModal', () => ({
  TransactionModal: () => null,
}));

jest.mock('src/components/organisms/Modal/ManageSubsidiariesModal', () => ({
  ManageSubsidiariesModal: () => null,
}));

jest.mock('./TransactionPDFGenerator', () => ({
  generateTransactionPDF: jest.fn(),
}));

beforeEach(() => {
  fetchData.mockResolvedValue([
    {
      id: 'tx-1',
      sender_name: 'Anddhen Group',
      receiver_name: 'Sameera',
      accountant_name: 'Anddhen Consulting',
      transaction_datetime: '2026-12-18T10:20:00',
      transaction_type: 'debit',
      debited_amount: 3200,
      credited_amount: 0,
      currency: 'INR',
      payment_type: 'upi',
      subsidiary: 'ACS',
      description: 'acs weekly payment',
      deleted: false,
    },
  ]);
  useUpdateData.mockReturnValue({ mutate: jest.fn(), isLoading: false });
  listAllStatuses.mockResolvedValue([]);
  getPayoutRatesConfig.mockResolvedValue(null);
});

describe('Transaction fluid table layout', () => {
  it('uses isolated txl-* fluid layout classes (never colliding with global .tx-card 860px cap) and supports density toggle', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <Transaction />
      </QueryClientProvider>
    );

    expect(await screen.findByText('Sameera', { exact: false })).toBeInTheDocument();

    // Must not use .tx-card (which collides with TransactionTable.css max-width: 860px)
    expect(container.querySelector('.tx-card')).toBeNull();
    expect(container.querySelector('.txl-wrap')).toBeInTheDocument();
    expect(container.querySelector('.txl-card')).toBeInTheDocument();
    expect(container.querySelector('.txl-table-scroll')).toBeInTheDocument();

    const table = container.querySelector('.txl-table');
    expect(table).toBeInTheDocument();
    expect(table).not.toHaveClass('compact');

    fireEvent.click(screen.getByRole('button', { name: 'Compact' }));
    expect(table).toHaveClass('compact');
  });
});
