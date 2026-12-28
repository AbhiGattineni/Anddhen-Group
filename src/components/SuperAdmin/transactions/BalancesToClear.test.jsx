import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import BalancesToClear from './BalancesToClear';

jest.mock('src/services/connector/firebase', () => ({ db: {}, storage: {} }));

const SAMPLE_STATUSES = [
  {
    id: 'st-1',
    uid: 'u-priya',
    name: 'Priya Nair',
    date: '2026-12-20',
    subsidiary: 'ACS',
    acsApplications: [
      {
        studentName: 'Rahul Sharma',
        whatsappGroup: 'Rahul - US Java',
        directApplications: 100,
        easyApply: 50,
      },
    ],
  },
  {
    id: 'st-2',
    uid: 'u-ananya',
    name: 'Ananya Rao',
    date: '2026-12-19',
    subsidiary: 'ACS',
    acsApplications: [
      {
        studentName: 'Meera Iyer',
        whatsappGroup: 'Meera-WA',
        directApplications: 50,
        easyApply: 0,
      },
    ],
  },
];

const SAMPLE_TXS = [
  {
    id: 'tx-1',
    transaction_type: 'debit',
    debited_amount: 400,
    currency: 'INR',
    receiver_name: 'Priya Nair',
    subsidiary: 'ACS',
    payment_type: 'UPI',
    transaction_datetime: '2026-12-21T10:00:00',
    description: 'Priya partial payout',
    deleted: false,
  },
  {
    id: 'tx-2',
    transaction_type: 'debit',
    debited_amount: 400,
    currency: 'INR',
    receiver_name: 'Ananya Rao',
    subsidiary: 'ACS',
    payment_type: 'UPI',
    transaction_datetime: '2026-12-21T12:00:00',
    description: 'Ananya full settlement',
    deleted: false,
  },
];

describe('BalancesToClear component', () => {
  it('shows pending summary rows by default, toggles All People, opens person detail drawer, and triggers pre-filled Pay Now', () => {
    const onPayNow = jest.fn();
    render(
      <BalancesToClear statuses={SAMPLE_STATUSES} transactions={SAMPLE_TXS} onPayNow={onPayNow} />
    );

    // Pending Only default: Priya (₹600 due) shown, Ananya (cleared) hidden
    expect(screen.getByText('Priya Nair')).toBeInTheDocument();
    expect(screen.queryByText('Ananya Rao')).not.toBeInTheDocument();

    // Switch to All People -> Ananya appears as Cleared
    fireEvent.click(screen.getByRole('tab', { name: /All People/i }));
    expect(screen.getByText('Ananya Rao')).toBeInTheDocument();
    expect(screen.getByText('Cleared')).toBeInTheDocument();

    // Click Priya's row -> detail drawer opens with student breakdown & paid history
    fireEvent.click(
      screen.getByRole('button', { name: /View pending and paid details for Priya Nair/i })
    );
    expect(
      screen.getByRole('dialog', { name: /Payout details for Priya Nair/i })
    ).toBeInTheDocument();
    expect(screen.getByText('Rahul Sharma')).toBeInTheDocument();
    expect(screen.getByText('Priya partial payout')).toBeInTheDocument();

    // Click Record Payment in drawer -> passes prefill payload
    fireEvent.click(screen.getByRole('button', { name: /Record Payment/i }));
    expect(onPayNow).toHaveBeenCalledWith(
      expect.objectContaining({
        employee_uid: 'u-priya',
        receiver_name: 'Priya Nair',
        subsidiary: 'ACS',
        currency: 'INR',
        amount: 600,
        transaction_type: 'debit',
      })
    );
  });
});
