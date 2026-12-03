import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { listUsersWithRoles, ROLE_LABELS, ROLES } from 'src/services/roles/roles';
import { hasAllCards, normalizeCards } from 'src/services/roles/cards';
import {
  ANALYTICS_CARD,
  ANALYTICS_PROJECTS,
  normalizeProjects,
  setAnalyticsAccess,
} from 'src/services/analytics/projects';

const savedState = u => ({
  enabled: normalizeCards(u.cardAccess).includes(ANALYTICS_CARD),
  projects: normalizeProjects(u.analyticsProjects),
});

const sameSet = (a, b) => a.length === b.length && a.every(k => b.includes(k));

/**
 * Admin view inside the Website Analytics card: choose who can open the card
 * and which projects (sites) each person sees. Writes the same fields as
 * Roles & Access → Card Access (User.cardAccess + User.analyticsProjects), so
 * both screens always agree. Admins and above already see everything.
 */
const AnalyticsAccessManager = () => {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [savingId, setSavingId] = useState(null);
  const [query, setQuery] = useState('');
  const [onlyWithAccess, setOnlyWithAccess] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setUsers(await listUsersWithRoles());
      setDrafts({});
    } catch (e) {
      setError(e.message || 'Failed to load users.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const admins = useMemo(() => users.filter(u => hasAllCards(u.role)), [users]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (
      users
        .filter(u => !hasAllCards(u.role))
        .map(u => ({ user: u, state: drafts[u.id] || savedState(u) }))
        .filter(({ state }) => !onlyWithAccess || state.enabled)
        .filter(
          ({ user }) =>
            !q ||
            (user.full_name || '').toLowerCase().includes(q) ||
            (user.email_id || '').toLowerCase().includes(q)
        )
        // Sort on the SAVED state so a row doesn't jump while it's being edited.
        .sort((a, b) => Number(savedState(b.user).enabled) - Number(savedState(a.user).enabled))
    );
  }, [users, drafts, query, onlyWithAccess]);

  const edit = (u, change) => {
    setNotice(null);
    setDrafts(prev => {
      const cur = prev[u.id] || savedState(u);
      const next = { ...cur, ...change };
      // Granting the card with nothing picked would show an empty card; start
      // them on every project and let the admin narrow it down.
      if (change.enabled && !cur.enabled && next.projects.length === 0) {
        next.projects = ANALYTICS_PROJECTS.map(p => p.key);
      }
      return { ...prev, [u.id]: next };
    });
  };

  const toggleProject = (u, state, key) =>
    edit(u, {
      projects: state.projects.includes(key)
        ? state.projects.filter(k => k !== key)
        : [...state.projects, key],
    });

  const isDirty = (u, state) => {
    const saved = savedState(u);
    return (
      saved.enabled !== state.enabled || (state.enabled && !sameSet(saved.projects, state.projects))
    );
  };

  const save = async (u, state) => {
    setSavingId(u.id);
    setError(null);
    try {
      await setAnalyticsAccess(u.id, u.cardAccess, state.enabled, state.projects);
      const name = u.full_name || u.email_id || u.id;
      setNotice(
        state.enabled
          ? `Saved — ${name} can see ${state.projects.length} project${
              state.projects.length === 1 ? '' : 's'
            }.`
          : `Saved — ${name} no longer has Website Analytics.`
      );
      await load();
    } catch (e) {
      setError(`Could not save: ${e.message || e}`);
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="wa-card">
      <div className="d-flex flex-wrap justify-content-between align-items-end gap-2 mb-3">
        <div>
          <h2 className="wa-title">Who can see Website Analytics</h2>
          <p className="wa-muted small mb-0">
            Turn the card on for a person and pick the projects they should see.{' '}
            {admins.length > 0 &&
              `Admins and Super Admins (${admins.length}) always see every project.`}
          </p>
        </div>
        <div className="d-flex flex-wrap align-items-center gap-2">
          <div className="form-check form-switch mb-0">
            <input
              className="form-check-input"
              type="checkbox"
              id="wa-only-access"
              checked={onlyWithAccess}
              onChange={e => setOnlyWithAccess(e.target.checked)}
            />
            <label className="form-check-label small" htmlFor="wa-only-access">
              Only people with access
            </label>
          </div>
          <input
            type="search"
            className="form-control form-control-sm"
            style={{ maxWidth: 240 }}
            placeholder="Search name or email"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </div>
      </div>

      {error && <div className="alert alert-danger py-2">{error}</div>}
      {notice && <div className="alert alert-success py-2">{notice}</div>}

      {loading ? (
        <div className="wa-empty">Loading users…</div>
      ) : (
        <div className="table-responsive">
          <table className="table align-middle rt-stack mb-0">
            <thead>
              <tr>
                <th>Person</th>
                <th>Access</th>
                <th>Projects</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="text-center wa-muted py-4">
                    {onlyWithAccess ? 'Nobody has been given access yet.' : 'No users found.'}
                  </td>
                </tr>
              )}
              {rows.map(({ user: u, state }) => {
                const role = u.role || ROLES.USER;
                const dirty = isDirty(u, state);
                const saving = savingId === u.id;
                return (
                  <tr key={u.id}>
                    <td data-label="Person">
                      <div className="fw-semibold">{u.full_name || u.email_id || u.id}</div>
                      <div className="wa-muted small">
                        {u.email_id}{' '}
                        <span className="badge bg-light text-dark border">
                          {ROLE_LABELS[role] || role}
                        </span>
                      </div>
                      {state.enabled && role === ROLES.USER && (
                        <div className="text-warning small">
                          Role is User — set them to Employee so they can open the dashboard.
                        </div>
                      )}
                    </td>
                    <td data-label="Access">
                      <div className="form-check form-switch mb-0">
                        <input
                          className="form-check-input"
                          type="checkbox"
                          role="switch"
                          id={`wa-access-${u.id}`}
                          aria-label={`Website Analytics access for ${u.full_name || u.email_id}`}
                          checked={state.enabled}
                          onChange={e => edit(u, { enabled: e.target.checked })}
                          disabled={saving}
                        />
                      </div>
                    </td>
                    <td data-label="Projects">
                      {ANALYTICS_PROJECTS.map(p => (
                        <div className="form-check form-check-inline" key={p.key}>
                          <input
                            className="form-check-input"
                            type="checkbox"
                            id={`wa-${u.id}-${p.key}`}
                            checked={state.enabled && state.projects.includes(p.key)}
                            onChange={() => toggleProject(u, state, p.key)}
                            disabled={!state.enabled || saving}
                          />
                          <label className="form-check-label" htmlFor={`wa-${u.id}-${p.key}`}>
                            {p.label}
                          </label>
                        </div>
                      ))}
                      {state.enabled && state.projects.length === 0 && (
                        <div className="text-warning small">Pick at least one project.</div>
                      )}
                    </td>
                    <td data-label="" className="text-end">
                      {dirty && (
                        <div className="d-flex gap-1 justify-content-end">
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => save(u, state)}
                            disabled={saving}
                          >
                            {saving ? 'Saving…' : 'Save'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-link"
                            onClick={() =>
                              setDrafts(prev => {
                                const next = { ...prev };
                                delete next[u.id];
                                return next;
                              })
                            }
                            disabled={saving}
                          >
                            Undo
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default AnalyticsAccessManager;
