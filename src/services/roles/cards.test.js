import { CARD_CATALOG, CARD_KEYS, normalizeCards } from './cards';

jest.mock('../connector/firebase', () => ({ db: {} }));

describe('Dashboard card catalog cleanup & legacy aliasing', () => {
  it('merges Status Updates into Team Timesheets and removes Part-timer Portal', () => {
    expect(CARD_KEYS).toContain('teamtimesheets');
    expect(CARD_KEYS).not.toContain('status');
    expect(CARD_KEYS).not.toContain('jobapplication/parttimerportal');
    expect(CARD_CATALOG.some(c => c.label === 'Status Updates')).toBe(false);
    expect(CARD_CATALOG.some(c => c.label === 'Part-timer Portal')).toBe(false);
  });

  it('aliases legacy status grants to teamtimesheets without duplicates', () => {
    expect(normalizeCards(['status'])).toEqual(['teamtimesheets']);
    expect(normalizeCards(['status', 'teamtimesheets', 'timesheet'])).toEqual([
      'teamtimesheets',
      'timesheet',
    ]);
    expect(normalizeCards(['jobapplication/parttimerportal', 'timesheet'])).toEqual(['timesheet']);
  });
});
