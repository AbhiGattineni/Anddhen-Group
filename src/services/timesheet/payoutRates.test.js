import {
  DEFAULT_PAYOUT_CONFIG,
  normalizeStudentKey,
  resolveAcsRates,
  resolveAtiRates,
} from './payoutRates';
import { calcTaxAndPayout } from '../stocks/atiPayout';

jest.mock('../connector/firebase', () => ({ db: {} }));

describe('payoutRates cascading resolution', () => {
  it('returns default ACS rates (₹8 direct / ₹4 easy apply) when no overrides exist', () => {
    const res = resolveAcsRates(null, 'emp-1', 'Rahul Sharma');
    expect(res).toEqual({
      directRate: 8,
      easyApplyRate: 4,
      currency: 'INR',
      source: 'default',
    });
  });

  it('cascades ACS rates: subsidiary default -> student default -> part-timer -> part-timer + student', () => {
    const config = {
      ...DEFAULT_PAYOUT_CONFIG,
      defaults: {
        ACS: { directRate: 8, easyApplyRate: 4, currency: 'INR' },
        ATI: { taxRatePct: 15, payoutRatePct: 20 },
      },
      acsStudents: [
        {
          studentName: 'Rahul Sharma',
          whatsappGroup: 'Rahul - US Java',
          defaultDirectRate: 9,
          defaultEasyApplyRate: 4.5,
        },
      ],
      overrides: {
        ACS: {
          'emp-1': {
            employeeName: 'Alice',
            directRate: 10,
            easyApplyRate: 5,
            students: {
              [normalizeStudentKey('Rahul Sharma')]: {
                studentName: 'Rahul Sharma',
                directRate: 12,
                easyApplyRate: 6,
              },
            },
          },
        },
        ATI: {
          'emp-2': {
            employeeName: 'Bob',
            taxRatePct: 10,
            payoutRatePct: 25,
          },
        },
      },
    };

    // Unlisted employee on student with directory default
    expect(resolveAcsRates(config, 'emp-other', 'Rahul Sharma')).toMatchObject({
      directRate: 9,
      easyApplyRate: 4.5,
      source: 'student-default',
    });

    // Part-timer with custom rate on generic student
    expect(resolveAcsRates(config, 'emp-1', 'Priya Patel')).toMatchObject({
      directRate: 10,
      easyApplyRate: 5,
      source: 'parttimer',
    });

    // Part-timer + student override wins over everything
    expect(resolveAcsRates(config, 'emp-1', 'Rahul Sharma')).toMatchObject({
      directRate: 12,
      easyApplyRate: 6,
      source: 'parttimer-student',
    });

    // ATI default vs part-timer override
    expect(resolveAtiRates(config, 'emp-1')).toMatchObject({
      taxRatePct: 15,
      payoutRatePct: 20,
      source: 'default',
    });
    const customAti = resolveAtiRates(config, 'emp-2');
    expect(customAti).toMatchObject({
      taxRatePct: 10,
      payoutRatePct: 25,
      taxRate: 0.1,
      payoutRate: 0.25,
      source: 'parttimer',
    });

    // Custom ATI rate applies cleanly in calcTaxAndPayout (10% tax -> 900 after tax -> 25% = 225)
    expect(
      calcTaxAndPayout(1000, 0, { taxRate: customAti.taxRate, payoutRate: customAti.payoutRate })
    ).toEqual({
      grossProfit: 1000,
      tax: 100,
      afterTaxProfit: 900,
      payout: 225,
      paid: 0,
      balanceDue: 225,
    });
  });
});
