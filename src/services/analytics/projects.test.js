import { normalizeProjects, visibleProjects } from './projects';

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
