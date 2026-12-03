import { updateDoc } from 'firebase/firestore';
import { normalizeProjects, setAnalyticsAccess, visibleProjects } from './projects';

jest.mock('firebase/firestore', () => ({
  doc: jest.fn(),
  setDoc: jest.fn(),
  updateDoc: jest.fn(() => Promise.resolve()),
  serverTimestamp: jest.fn(() => 'ts'),
}));

jest.mock('../connector/firebase', () => ({ db: {} }));
jest.mock('../connector/functions', () => ({ callFunction: jest.fn() }));

describe('analytics project access', () => {
  it('drops unknown and duplicate project keys', () => {
    expect(normalizeProjects(['indimitra', 'bogus', 'indimitra', 'anddhen'])).toEqual([
      'anddhen',
      'indimitra',
    ]);
    expect(normalizeProjects(undefined)).toEqual([]);
  });

  it('gives admins every project regardless of assignment', () => {
    expect(visibleProjects('admin', []).map(p => p.key)).toEqual(['anddhen', 'indimitra']);
    expect(visibleProjects('superadmin', undefined)).toHaveLength(2);
  });

  it('limits employees to their assigned projects', () => {
    expect(visibleProjects('employee', ['indimitra']).map(p => p.key)).toEqual(['indimitra']);
    expect(visibleProjects('employee', [])).toEqual([]);
  });
});

describe('setAnalyticsAccess', () => {
  beforeEach(() => updateDoc.mockClear());

  it('adds the card and keeps other grants', async () => {
    await setAnalyticsAccess('u1', ['jira'], true, ['indimitra']);
    expect(updateDoc).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        cardAccess: ['jira', 'analytics'],
        analyticsProjects: ['indimitra'],
      })
    );
  });

  it('removes the card and clears projects', async () => {
    await setAnalyticsAccess('u1', ['analytics', 'jira'], false, ['anddhen']);
    expect(updateDoc).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({ cardAccess: ['jira'], analyticsProjects: [] })
    );
  });
});
