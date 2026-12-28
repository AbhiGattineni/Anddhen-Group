import { computeEmployeeBalances } from './payoutBalances';

jest.mock('../connector/firebase', () => ({ db: {}, storage: {} }));

describe('payoutBalances service', () => {
  it('computes ACS + ATI realized-only balances and matches paid debits by uid or receiver name (ignoring voided/credits)', () => {
    const statuses = [
      {
        id: 'st-1',
        uid: 'u-priya',
        name: 'Priya Nair',
        date: '2026-12-20',
        subsidiary: 'ACS',
        leave: false,
        acsApplications: [
          {
            studentName: 'Rahul Sharma',
            whatsappGroup: 'Rahul-WA',
            directApplications: 100, // 100 * 8 = 800
            easyApply: 50, // 50 * 4 = 200  => total 1000
          },
        ],
      },
      {
        id: 'st-2',
        uid: 'u-kiran',
        name: 'Kiran Reddy',
        date: '2026-12-21',
        subsidiary: 'ATI',
        leave: false,
        atiTrades: [
          // Closed profitable round-trip: buy 10 @ 100, sell 10 @ 200 => +1000 realized
          // 15% tax = 150, after-tax = 850, 20% payout = 170
          {
            market: 'IN',
            ticker: 'RELIANCE',
            companyName: 'Reliance Industries',
            side: 'buy',
            price: 100,
            quantity: 10,
            currency: 'INR',
            tradeDate: '2026-12-18',
          },
          {
            market: 'IN',
            ticker: 'RELIANCE',
            companyName: 'Reliance Industries',
            side: 'sell',
            price: 200,
            quantity: 10,
            currency: 'INR',
            tradeDate: '2026-12-21',
          },
          // Open unrealized buy-only position (MUST NOT contribute to balance due)
          {
            market: 'IN',
            ticker: 'INFY',
            companyName: 'Infosys',
            side: 'buy',
            price: 1500,
            quantity: 5,
            currency: 'INR',
            tradeDate: '2026-12-21',
          },
        ],
      },
    ];

    const transactions = [
      // Matched via receiver_name fallback (case-insensitive)
      {
        id: 'tx-1',
        transaction_type: 'debit',
        debited_amount: 400,
        currency: 'INR',
        receiver_name: 'priya nair',
        subsidiary: 'ACS',
        payment_type: 'UPI',
        transaction_datetime: '2026-12-22T10:00:00',
        description: 'Part 1 payout',
        deleted: false,
      },
      // Voided debit must NOT reduce Priya's balance
      {
        id: 'tx-2',
        transaction_type: 'debit',
        debited_amount: 600,
        currency: 'INR',
        receiver_name: 'Priya Nair',
        transaction_datetime: '2026-12-23T10:00:00',
        deleted: true,
      },
      // Credit transaction must NOT count as paid
      {
        id: 'tx-3',
        transaction_type: 'credit',
        credited_amount: 1000,
        currency: 'INR',
        receiver_name: 'Priya Nair',
        transaction_datetime: '2026-12-23T12:00:00',
        deleted: false,
      },
      // Matched via explicit employee_uid even if receiver_name differs slightly
      {
        id: 'tx-4',
        transaction_type: 'debit',
        debited_amount: 70,
        currency: 'INR',
        employee_uid: 'u-kiran',
        receiver_name: 'Kiran R.',
        subsidiary: 'ATI',
        payment_type: 'UPI',
        transaction_datetime: '2026-12-24T11:00:00',
        description: 'ATI partial payout',
        deleted: false,
      },
    ];

    const { rows, totalsByCurrency } = computeEmployeeBalances({
      statuses,
      transactions,
    });

    expect(rows).toHaveLength(2);
    // Sorted by balanceDue descending: Priya (600) then Kiran (100)
    expect(rows[0]).toMatchObject({
      uid: 'u-priya',
      name: 'Priya Nair',
      totalEarned: 1000,
      totalPaid: 400,
      balanceDue: 600,
    });
    expect(rows[0].paidTransactions).toHaveLength(1);
    expect(rows[0].paidTransactions[0].matchedBy).toBe('name');

    expect(rows[1]).toMatchObject({
      uid: 'u-kiran',
      name: 'Kiran Reddy',
      totalEarned: 170,
      totalPaid: 70,
      balanceDue: 100,
    });
    expect(rows[1].ati.realizedProfit).toBe(1000);
    expect(rows[1].paidTransactions[0].matchedBy).toBe('uid');

    expect(totalsByCurrency.INR).toMatchObject({
      earned: 1170,
      paid: 470,
      balanceDue: 700,
      pendingCount: 2,
    });
  });

  it('supports optional date range filtering and keeps INR and USD separate', () => {
    const statuses = [
      {
        id: 's-nov',
        uid: 'u-1',
        name: 'Alice',
        date: '2026-11-15',
        subsidiary: 'ACS',
        acsApplications: [{ studentName: 'Stu', directApplications: 10, easyApply: 0 }],
      },
      {
        id: 's-dec',
        uid: 'u-1',
        name: 'Alice',
        date: '2026-12-10',
        subsidiary: 'ATI',
        atiTrades: [
          {
            market: 'US',
            ticker: 'AAPL',
            side: 'buy',
            price: 100,
            quantity: 10,
            currency: 'USD',
            tradeDate: '2026-12-01',
          },
          {
            market: 'US',
            ticker: 'AAPL',
            side: 'sell',
            price: 200,
            quantity: 10,
            currency: 'USD',
            tradeDate: '2026-12-10',
          },
        ],
      },
    ];

    const allTime = computeEmployeeBalances({ statuses, transactions: [] });
    expect(allTime.rows).toHaveLength(2);
    expect(allTime.totalsByCurrency.INR.balanceDue).toBe(80);
    expect(allTime.totalsByCurrency.USD.balanceDue).toBe(170);

    const decOnly = computeEmployeeBalances({
      statuses,
      transactions: [],
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
    });
    expect(decOnly.rows).toHaveLength(1);
    expect(decOnly.rows[0].currency).toBe('USD');
    expect(decOnly.rows[0].balanceDue).toBe(170);
  });
});
