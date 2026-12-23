import {
  computeAcsSummary,
  extractAcsLogsFromStatuses,
  extractStudentSuggestions,
  formatAcsAppsSummary,
} from './acsPayout';
import { normalizeStudentKey } from './payoutRates';

jest.mock('../connector/firebase', () => ({ db: {} }));

describe('acsPayout service', () => {
  it('extracts both structured acsApplications and legacy flat ACS rows, ignoring leave rows', () => {
    const statuses = [
      {
        id: 's1',
        uid: 'u1',
        name: 'Alice',
        date: '2026-12-22',
        subsidiary: 'ACS',
        leave: false,
        acsApplications: [
          {
            studentName: 'Rahul Sharma',
            whatsappGroup: 'Rahul - US Java',
            directApplications: 10,
            easyApply: 20,
          },
        ],
      },
      {
        id: 's2',
        uid: 'u2',
        name: 'Bob',
        date: '2026-12-21',
        subsidiary: 'ACS',
        leave: false,
        studentName: 'Priya',
        whatsappId: 'Priya-WA',
        applicationsAppliedSearched: 5,
        applicationsAppliedSaved: 2,
        easyApply: 10,
      },
      {
        id: 's3',
        uid: 'u1',
        name: 'Alice',
        date: '2026-12-20',
        subsidiary: 'ACS',
        leave: true,
        acsApplications: [{ studentName: 'Ignored', directApplications: 5, easyApply: 5 }],
      },
    ];

    const logs = extractAcsLogsFromStatuses(statuses);
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({
      uid: 'u1',
      studentName: 'Rahul Sharma',
      whatsappGroup: 'Rahul - US Java',
      directApplications: 10,
      easyApply: 20,
    });
    expect(logs[1]).toMatchObject({
      uid: 'u2',
      studentName: 'Priya',
      whatsappGroup: 'Priya-WA',
      directApplications: 7,
      easyApply: 10,
    });
  });

  it('computes default ₹8/₹4 and custom per-part-timer / per-student payouts with balance due', () => {
    const logs = [
      {
        uid: 'u1',
        employeeName: 'Alice',
        studentName: 'Rahul Sharma',
        whatsappGroup: 'Rahul-WA',
        directApplications: 10,
        easyApply: 5,
      },
      {
        uid: 'u2',
        employeeName: 'Bob',
        studentName: 'Priya',
        whatsappGroup: 'Priya-WA',
        directApplications: 10,
        easyApply: 5,
      },
    ];

    const rateConfig = {
      defaults: { ACS: { directRate: 8, easyApplyRate: 4, currency: 'INR' } },
      overrides: {
        ACS: {
          u1: {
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
      },
    };

    // Alice on Rahul: 10*12 + 5*6 = 150. Bob on Priya (default): 10*8 + 5*4 = 100.
    const summary = computeAcsSummary(logs, rateConfig, { u1: 50 });
    expect(summary.totalPayout).toBe(250);
    expect(summary.paid).toBe(50);
    expect(summary.balanceDue).toBe(200);
    expect(summary.byEmployee).toHaveLength(2);
    expect(summary.byEmployee[0]).toMatchObject({
      name: 'Alice',
      totalPayout: 150,
      paid: 50,
      balanceDue: 100,
      hasCustomRate: true,
    });
    expect(summary.byEmployee[1]).toMatchObject({
      name: 'Bob',
      totalPayout: 100,
      paid: 0,
      balanceDue: 100,
      hasCustomRate: false,
    });
  });

  it('deduplicates student suggestions from config and statuses and formats compact summary', () => {
    const suggestions = extractStudentSuggestions(
      [
        {
          subsidiary: 'ACS',
          acsApplications: [
            { studentName: 'Rahul', whatsappGroup: 'Rahul-WA', directApplications: 1 },
          ],
        },
      ],
      { acsStudents: [{ studentName: 'Ananya', whatsappGroup: 'Ananya-WA' }] }
    );
    expect(suggestions).toEqual([
      { studentName: 'Ananya', whatsappGroup: 'Ananya-WA' },
      { studentName: 'Rahul', whatsappGroup: 'Rahul-WA' },
    ]);

    expect(
      formatAcsAppsSummary([
        { studentName: 'Rahul', whatsappGroup: 'Rahul-WA', directApplications: 12, easyApply: 8 },
      ])
    ).toBe('Rahul (Rahul-WA): 12 direct, 8 easy');
  });
});
