import React, { useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from 'react-query';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useRole } from 'src/services/roles/RoleContext';
import { ROLES } from 'src/services/roles/roles';
import {
  ANALYTICS_RANGES,
  fetchWebsiteAnalytics,
  setProjectProperty,
  visibleProjects,
} from 'src/services/analytics/projects';
import './WebsiteAnalytics.css';

const fmtInt = n => Math.round(n || 0).toLocaleString();
const fmtDuration = secs => {
  const s = Math.round(secs || 0);
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
};
const fmtPct = r => `${((r || 0) * 100).toFixed(1)}%`;
const fmtDay = iso =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

// `lowerIsBetter` flips the good/bad reading of a change (bounce rate).
const KPIS = [
  { key: 'activeUsers', label: 'Users', fmt: fmtInt },
  { key: 'newUsers', label: 'New users', fmt: fmtInt },
  { key: 'sessions', label: 'Sessions', fmt: fmtInt },
  { key: 'screenPageViews', label: 'Page views', fmt: fmtInt },
  { key: 'averageSessionDuration', label: 'Avg. session', fmt: fmtDuration },
  { key: 'bounceRate', label: 'Bounce rate', fmt: fmtPct, lowerIsBetter: true },
];

function Delta({ current, previous, lowerIsBetter }) {
  if (!previous) return <span className="wa-delta wa-delta-flat">No prior data</span>;
  const change = (current - previous) / previous;
  if (Math.abs(change) < 0.005) return <span className="wa-delta wa-delta-flat">— no change</span>;
  const up = change > 0;
  const good = lowerIsBetter ? !up : up;
  return (
    <span className={`wa-delta ${good ? 'wa-delta-good' : 'wa-delta-bad'}`}>
      <i className={`bi ${up ? 'bi-arrow-up-right' : 'bi-arrow-down-right'}`}></i>{' '}
      {Math.abs(change * 100).toFixed(1)}% vs prior
    </span>
  );
}

Delta.propTypes = {
  current: PropTypes.number,
  previous: PropTypes.number,
  lowerIsBetter: PropTypes.bool,
};

function RankedList({ title, rows, labelKey, valueKey, unit }) {
  const max = Math.max(1, ...rows.map(r => r[valueKey]));
  return (
    <div className="wa-list">
      <h4 className="wa-list-title">{title}</h4>
      {rows.length === 0 ? (
        <div className="wa-muted small">No data for this period.</div>
      ) : (
        <ul className="list-unstyled mb-0">
          {rows.map(r => (
            <li
              key={r[labelKey]}
              className="wa-list-row"
              title={`${r[labelKey]}: ${fmtInt(r[valueKey])} ${unit}`}
            >
              <div className="d-flex justify-content-between gap-2">
                <span className="wa-list-label text-truncate">{r[labelKey]}</span>
                <span className="wa-list-value">{fmtInt(r[valueKey])}</span>
              </div>
              <div className="wa-bar">
                <span style={{ width: `${(r[valueKey] / max) * 100}%` }}></span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

RankedList.propTypes = {
  title: PropTypes.string.isRequired,
  rows: PropTypes.arrayOf(PropTypes.object).isRequired,
  labelKey: PropTypes.string.isRequired,
  valueKey: PropTypes.string.isRequired,
  unit: PropTypes.string.isRequired,
};

function ChartTooltip({ active, payload }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0].payload;
  return (
    <div className="wa-tooltip">
      <div className="fw-semibold">{fmtDay(row.date)}</div>
      <div>{fmtInt(row.users)} users</div>
      <div className="wa-muted">{fmtInt(row.views)} page views</div>
    </div>
  );
}

ChartTooltip.propTypes = { active: PropTypes.bool, payload: PropTypes.array };

/** Shown when a project has no GA4 property yet; admins can connect it here. */
function NotConnected({ project, label, canConfigure }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const save = async e => {
    e.preventDefault();
    if (!/^\d+$/.test(value.trim())) {
      setError('Enter the numeric GA4 property ID (Admin → Property details).');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await setProjectProperty(project, value);
      queryClient.invalidateQueries(['websiteAnalytics', project]);
    } catch (err) {
      setError(err.message || 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  if (!canConfigure) {
    return (
      <div className="wa-empty">
        {label} analytics aren&apos;t connected yet. An admin needs to link its Google Analytics
        property.
      </div>
    );
  }
  return (
    <form className="wa-empty" onSubmit={save}>
      <p className="mb-2">
        Connect <strong>{label}</strong> by entering its GA4 property ID. The Cloud Functions
        service account must also be a Viewer on that property.
      </p>
      <div className="d-flex flex-wrap gap-2 justify-content-center">
        <input
          className="form-control form-control-sm"
          style={{ maxWidth: 220 }}
          inputMode="numeric"
          placeholder="e.g. 412345678"
          value={value}
          onChange={e => setValue(e.target.value)}
          aria-label={`${label} GA4 property ID`}
        />
        <button type="submit" className="btn btn-sm btn-primary" disabled={saving}>
          {saving ? 'Saving…' : 'Connect'}
        </button>
      </div>
      {error && <div className="text-danger small mt-2">{error}</div>}
    </form>
  );
}

NotConnected.propTypes = {
  project: PropTypes.string.isRequired,
  label: PropTypes.string.isRequired,
  canConfigure: PropTypes.bool,
};

/**
 * Website analytics for the internal projects this person was assigned
 * (Roles & Access → Card Access). Admins see every project. Numbers come from
 * GA4 through the `websiteAnalytics` Cloud Function, which re-checks access.
 */
const WebsiteAnalyticsCard = ({ showOpenLink }) => {
  const { role, analyticsProjects, isAtLeast } = useRole();
  const projects = useMemo(
    () => visibleProjects(role, analyticsProjects),
    [role, analyticsProjects]
  );
  const [project, setProject] = useState(projects[0]?.key);
  const [days, setDays] = useState(28);

  // Keep the selection valid if an admin changes this person's projects live.
  useEffect(() => {
    if (!projects.some(p => p.key === project)) setProject(projects[0]?.key);
  }, [projects, project]);

  const current = projects.find(p => p.key === project);

  const { data, isLoading, isFetching, error, refetch } = useQuery(
    ['websiteAnalytics', project, days],
    () => fetchWebsiteAnalytics(project, days),
    { enabled: !!current, staleTime: 5 * 60 * 1000, retry: 1, refetchOnWindowFocus: false }
  );

  return (
    <section className="wa-card" aria-label="Website analytics">
      <div className="wa-head">
        <div className="d-flex align-items-center gap-2">
          <span className="dash-icon wa-icon">
            <i className="bi bi-bar-chart-line"></i>
          </span>
          <div>
            <h2 className="wa-title">Website Analytics</h2>
            {current && (
              <a href={current.url} target="_blank" rel="noreferrer" className="wa-muted small">
                {current.url.replace(/^https?:\/\//, '')}{' '}
                <i className="bi bi-box-arrow-up-right"></i>
              </a>
            )}
          </div>
        </div>
        {projects.length > 0 && (
          <div className="wa-controls">
            <div className="btn-group btn-group-sm" role="group" aria-label="Project">
              {projects.map(p => (
                <button
                  key={p.key}
                  type="button"
                  className={`btn ${p.key === project ? 'btn-primary' : 'btn-outline-primary'}`}
                  aria-pressed={p.key === project}
                  onClick={() => setProject(p.key)}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <select
              className="form-select form-select-sm wa-range"
              value={days}
              onChange={e => setDays(Number(e.target.value))}
              aria-label="Date range"
            >
              {ANALYTICS_RANGES.map(d => (
                <option key={d} value={d}>
                  Last {d} days
                </option>
              ))}
            </select>
            {showOpenLink && (
              <Link to="analytics" className="btn btn-sm btn-link" title="Open full page">
                <i className="bi bi-arrows-angle-expand"></i>
              </Link>
            )}
          </div>
        )}
      </div>

      {projects.length === 0 ? (
        <div className="wa-empty">
          No projects have been assigned to you yet. Ask a Super Admin to pick your projects under
          Roles &amp; Access → Card Access.
        </div>
      ) : isLoading ? (
        <div className="wa-empty">
          <span className="spinner-border spinner-border-sm me-2" role="status"></span>
          Loading {current?.label} analytics…
        </div>
      ) : error ? (
        <div className="wa-empty text-danger">
          {error.message || 'Could not load analytics.'}{' '}
          <button type="button" className="btn btn-sm btn-link" onClick={() => refetch()}>
            Retry
          </button>
        </div>
      ) : data && !data.configured ? (
        <NotConnected
          project={project}
          label={current.label}
          canConfigure={isAtLeast(ROLES.ADMIN)}
        />
      ) : data ? (
        <div className={isFetching ? 'wa-body wa-refreshing' : 'wa-body'}>
          <div className="wa-kpis">
            {KPIS.map(k => (
              <div className="wa-kpi" key={k.key}>
                <div className="wa-kpi-label">{k.label}</div>
                <div className="wa-kpi-value">{k.fmt(data.totals[k.key])}</div>
                <Delta
                  current={data.totals[k.key]}
                  previous={data.previous[k.key]}
                  lowerIsBetter={k.lowerIsBetter}
                />
              </div>
            ))}
          </div>

          <div className="wa-grid">
            <div className="wa-chart">
              <h4 className="wa-list-title">Daily users</h4>
              <div style={{ width: '100%', height: 220 }}>
                <ResponsiveContainer>
                  <LineChart data={data.daily} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid stroke="#e2e8f0" strokeDasharray="0" vertical={false} />
                    <XAxis
                      dataKey="date"
                      tickFormatter={fmtDay}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      tickLine={false}
                      axisLine={{ stroke: '#cbd5e1' }}
                      minTickGap={24}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      tickLine={false}
                      axisLine={false}
                      width={48}
                    />
                    <Tooltip
                      content={<ChartTooltip />}
                      cursor={{ stroke: '#94a3b8', strokeWidth: 1 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="users"
                      stroke="#3b82f6"
                      strokeWidth={2}
                      dot={false}
                      activeDot={{ r: 4, stroke: '#fff', strokeWidth: 2 }}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
            <RankedList
              title="Top pages"
              rows={data.topPages}
              labelKey="path"
              valueKey="views"
              unit="views"
            />
            <RankedList
              title="Traffic sources"
              rows={data.topSources}
              labelKey="channel"
              valueKey="sessions"
              unit="sessions"
            />
          </div>
        </div>
      ) : null}
    </section>
  );
};

WebsiteAnalyticsCard.propTypes = {
  showOpenLink: PropTypes.bool,
};

export default WebsiteAnalyticsCard;
