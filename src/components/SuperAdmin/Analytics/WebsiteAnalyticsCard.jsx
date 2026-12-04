import React, { useEffect, useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { useQuery, useQueryClient } from 'react-query';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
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
  iso
    ? new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    : '';
const rangeLabel = d => (d === 1 ? 'Yesterday & today' : `Last ${d} days`);

// `lowerIsBetter` flips the good/bad reading of a change (bounce rate).
const KPIS = [
  { key: 'activeUsers', label: 'Users', fmt: fmtInt },
  { key: 'newUsers', label: 'New users', fmt: fmtInt },
  { key: 'sessions', label: 'Sessions', fmt: fmtInt },
  { key: 'screenPageViews', label: 'Page views', fmt: fmtInt },
  { key: 'averageSessionDuration', label: 'Avg. session', fmt: fmtDuration },
  { key: 'bounceRate', label: 'Bounce rate', fmt: fmtPct, lowerIsBetter: true },
];

const CHART_METRICS = [
  { key: 'users', label: 'Users' },
  { key: 'newUsers', label: 'New users' },
  { key: 'sessions', label: 'Sessions' },
  { key: 'views', label: 'Page views' },
];

// Breakdown panels. `filter` = which filter a row click applies.
const SECTIONS = [
  {
    key: 'topPages',
    title: 'Top pages',
    labelKey: 'path',
    valueKey: 'views',
    unit: 'views',
    filter: 'page',
  },
  {
    key: 'landingPages',
    title: 'Landing pages',
    labelKey: 'path',
    valueKey: 'sessions',
    unit: 'sessions',
    filter: 'page',
  },
  {
    key: 'topSources',
    title: 'Traffic sources',
    labelKey: 'channel',
    valueKey: 'sessions',
    unit: 'sessions',
    filter: 'channel',
  },
  {
    key: 'countries',
    title: 'Countries',
    labelKey: 'country',
    valueKey: 'users',
    unit: 'users',
    filter: 'country',
  },
  {
    key: 'devices',
    title: 'Devices',
    labelKey: 'device',
    valueKey: 'users',
    unit: 'users',
    filter: 'device',
  },
  {
    key: 'browsers',
    title: 'Browsers',
    labelKey: 'browser',
    valueKey: 'users',
    unit: 'users',
    filter: 'browser',
  },
  { key: 'events', title: 'Events', labelKey: 'event', valueKey: 'count', unit: 'events' },
];

const FILTERS = [
  { key: 'channel', label: 'Channel', source: 'topSources', labelKey: 'channel' },
  { key: 'country', label: 'Country', source: 'countries', labelKey: 'country' },
  { key: 'device', label: 'Device', source: 'devices', labelKey: 'device' },
  { key: 'browser', label: 'Browser', source: 'browsers', labelKey: 'browser' },
];

const EMPTY_FILTERS = { channel: '', country: '', device: '', browser: '', page: '' };

const PREFS_KEY = 'wa.prefs.v1';
const DEFAULT_PREFS = {
  chartMetrics: ['users'],
  chartType: 'line',
  compare: true,
  limit: 10,
  hidden: [],
};
const loadPrefs = () => {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
  } catch (e) {
    return DEFAULT_PREFS;
  }
};

const LINE_COLORS = {
  users: '#3b82f6',
  newUsers: '#10b981',
  sessions: '#f59e0b',
  views: '#8b5cf6',
};
const todayIso = () => new Date().toISOString().slice(0, 10);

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

function RankedList({ title, rows, labelKey, valueKey, unit, onPick, activeValue }) {
  const max = Math.max(1, ...rows.map(r => r[valueKey]));
  const total = rows.reduce((s, r) => s + (r[valueKey] || 0), 0) || 1;
  return (
    <div className="wa-list">
      <h4 className="wa-list-title">{title}</h4>
      {rows.length === 0 ? (
        <div className="wa-muted small">No data for this period.</div>
      ) : (
        <ul className="list-unstyled mb-0">
          {rows.map(r => {
            const label = r[labelKey] || '(not set)';
            const active = activeValue && activeValue === r[labelKey];
            return (
              <li
                key={label}
                className={`wa-list-row${onPick ? ' wa-clickable' : ''}${active ? ' wa-active' : ''}`}
                title={onPick ? `Filter by ${label}` : `${label}: ${fmtInt(r[valueKey])} ${unit}`}
                onClick={onPick ? () => onPick(r[labelKey]) : undefined}
              >
                <div className="d-flex justify-content-between gap-2">
                  <span className="wa-list-label text-truncate">{label}</span>
                  <span className="wa-list-value">
                    {fmtInt(r[valueKey])}
                    <span className="wa-share">{((r[valueKey] / total) * 100).toFixed(0)}%</span>
                  </span>
                </div>
                <div className="wa-bar">
                  <span style={{ width: `${(r[valueKey] / max) * 100}%` }}></span>
                </div>
              </li>
            );
          })}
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
  onPick: PropTypes.func,
  activeValue: PropTypes.string,
};

function ChartTooltip({ active, payload }) {
  if (!active || !payload || !payload.length) return null;
  const row = payload[0].payload;
  return (
    <div className="wa-tooltip">
      <div className="fw-semibold">{fmtDay(row.date)}</div>
      {payload.map(p => (
        <div key={p.dataKey} style={{ color: p.color }}>
          {p.name}: {fmtInt(p.value)}
        </div>
      ))}
      {row.prevDate && <div className="wa-muted">Prior: {fmtDay(row.prevDate)}</div>}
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

function downloadCsv(filename, data) {
  const esc = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['Section', 'Label', 'Value', 'Users'].map(esc).join(',')];
  KPIS.forEach(k =>
    lines.push([esc('KPI'), esc(k.label), esc(data.totals[k.key]), esc('')].join(','))
  );
  (data.daily || []).forEach(d =>
    lines.push([esc('Daily'), esc(d.date), esc(d.views), esc(d.users)].join(','))
  );
  SECTIONS.forEach(s =>
    (data[s.key] || []).forEach(r =>
      lines.push([esc(s.title), esc(r[s.labelKey]), esc(r[s.valueKey]), esc(r.users)].join(','))
    )
  );
  const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Website analytics for the internal projects this person was assigned
 * (Roles & Access → Card Access). Admins see every project. Numbers come from
 * GA4 through the `websiteAnalytics` Cloud Function, which re-checks access.
 */
const WebsiteAnalyticsCard = () => {
  const { role, analyticsProjects, isAtLeast } = useRole();
  const projects = useMemo(
    () => visibleProjects(role, analyticsProjects),
    [role, analyticsProjects]
  );
  const [project, setProject] = useState(projects[0]?.key);
  const [days, setDays] = useState(28);
  const [custom, setCustom] = useState(null); // { startDate, endDate } when "custom"
  const [draftRange, setDraftRange] = useState({ startDate: '', endDate: todayIso() });
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [pageDraft, setPageDraft] = useState('');
  const [prefs, setPrefs] = useState(loadPrefs);
  const [showCustomize, setShowCustomize] = useState(false);
  const [options, setOptions] = useState({});

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (e) {
      /* storage unavailable */
    }
  }, [prefs]);
  const updatePrefs = patch => setPrefs(p => ({ ...p, ...patch }));

  // Keep the selection valid if an admin changes this person's projects live.
  useEffect(() => {
    if (!projects.some(p => p.key === project)) setProject(projects[0]?.key);
  }, [projects, project]);

  // Filter options are per-project; reset when switching.
  useEffect(() => {
    setOptions({});
    setFilters(EMPTY_FILTERS);
    setPageDraft('');
  }, [project]);

  const current = projects.find(p => p.key === project);
  const range = custom || (typeof days === 'number' ? days : 28);
  const activeFilters = useMemo(
    () => Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
    [filters]
  );
  const filterCount = Object.keys(activeFilters).length;

  const { data, isLoading, isFetching, error, refetch } = useQuery(
    ['websiteAnalytics', project, range, activeFilters, prefs.limit],
    () => fetchWebsiteAnalytics(project, range, activeFilters, prefs.limit),
    {
      enabled: !!current,
      staleTime: 5 * 60 * 1000,
      retry: 1,
      refetchOnWindowFocus: false,
      keepPreviousData: true,
    }
  );

  // Remember every value seen per dimension so dropdowns don't shrink once filtered.
  useEffect(() => {
    if (!data || !data.configured) return;
    setOptions(prev => {
      const next = { ...prev };
      FILTERS.forEach(f => {
        const seen = new Set(prev[f.key] || []);
        (data[f.source] || []).forEach(r => r[f.labelKey] && seen.add(r[f.labelKey]));
        next[f.key] = [...seen].sort();
      });
      return next;
    });
  }, [data]);

  const setFilter = (key, value) => {
    setFilters(f => ({ ...f, [key]: f[key] === value ? '' : value }));
    if (key === 'page') setPageDraft(v => (v === value ? '' : value));
  };
  const clearFilters = () => {
    setFilters(EMPTY_FILTERS);
    setPageDraft('');
  };

  const onRangeChange = value => {
    if (value === 'custom') {
      setShowCustomize(false);
      setCustom(c => c || null);
      setDraftRange(r => ({
        startDate: r.startDate || new Date(Date.now() - 27 * 864e5).toISOString().slice(0, 10),
        endDate: r.endDate || todayIso(),
      }));
      setDays('custom');
      return;
    }
    setCustom(null);
    setDays(Number(value));
  };
  const applyCustom = e => {
    e.preventDefault();
    if (draftRange.startDate && draftRange.endDate && draftRange.startDate <= draftRange.endDate) {
      setCustom({ ...draftRange });
    }
  };

  const chartData = useMemo(() => {
    if (!data?.daily) return [];
    const prev = data.previousDaily || [];
    return data.daily.map((d, i) => {
      const row = { ...d };
      if (prev[i]) {
        row.prevDate = prev[i].date;
        CHART_METRICS.forEach(m => {
          row[`prev_${m.key}`] = prev[i][m.key];
        });
      }
      return row;
    });
  }, [data]);

  const toggleMetric = key => {
    const set = new Set(prefs.chartMetrics);
    if (set.has(key)) {
      if (set.size > 1) set.delete(key);
    } else set.add(key);
    updatePrefs({ chartMetrics: CHART_METRICS.map(m => m.key).filter(k => set.has(k)) });
  };
  const toggleSection = key => {
    const hidden = new Set(prefs.hidden);
    if (hidden.has(key)) hidden.delete(key);
    else hidden.add(key);
    updatePrefs({ hidden: [...hidden] });
  };
  const visible = key => !prefs.hidden.includes(key);

  const renderSeries = () => {
    const series = [];
    prefs.chartMetrics.forEach(key => {
      const m = CHART_METRICS.find(x => x.key === key);
      const color = LINE_COLORS[key];
      const common = { key, dataKey: key, name: m.label, isAnimationActive: false };
      if (prefs.chartType === 'bar')
        series.push(<Bar {...common} fill={color} radius={[3, 3, 0, 0]} />);
      else if (prefs.chartType === 'area')
        series.push(
          <Area
            {...common}
            type="monotone"
            stroke={color}
            fill={color}
            fillOpacity={0.15}
            strokeWidth={2}
          />
        );
      else
        series.push(
          <Line
            {...common}
            type="monotone"
            stroke={color}
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 4, stroke: '#fff', strokeWidth: 2 }}
          />
        );
      if (prefs.compare && prefs.chartType !== 'bar') {
        series.push(
          <Line
            key={`prev_${key}`}
            dataKey={`prev_${key}`}
            name={`${m.label} (prior)`}
            type="monotone"
            stroke={color}
            strokeOpacity={0.45}
            strokeDasharray="4 4"
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
        );
      }
    });
    return series;
  };
  const Chart =
    prefs.chartType === 'bar' ? BarChart : prefs.chartType === 'area' ? AreaChart : LineChart;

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
              onChange={e => onRangeChange(e.target.value)}
              aria-label="Date range"
            >
              {ANALYTICS_RANGES.map(d => (
                <option key={d} value={d}>
                  {rangeLabel(d)}
                </option>
              ))}
              <option value="custom">Custom range…</option>
            </select>
            <button
              type="button"
              id="wa-customize-btn"
              className={`btn btn-sm ${showCustomize ? 'btn-primary' : 'btn-outline-secondary'}`}
              onClick={() => setShowCustomize(s => !s)}
              aria-expanded={showCustomize}
            >
              <i className="bi bi-sliders me-1"></i>Customize
            </button>
            <button
              type="button"
              id="wa-refresh-btn"
              className="btn btn-sm btn-outline-secondary"
              onClick={() => refetch()}
              title="Refresh"
              aria-label="Refresh"
            >
              <i className={`bi bi-arrow-clockwise${isFetching ? ' wa-spin' : ''}`}></i>
            </button>
            <button
              type="button"
              id="wa-export-btn"
              className="btn btn-sm btn-outline-secondary"
              disabled={!data?.configured}
              onClick={() => downloadCsv(`${project}-analytics.csv`, data)}
              title="Export CSV"
              aria-label="Export CSV"
            >
              <i className="bi bi-download"></i>
            </button>
          </div>
        )}
      </div>

      {projects.length > 0 && days === 'custom' && (
        <form className="wa-panel wa-custom-range" onSubmit={applyCustom}>
          <label className="small wa-muted" htmlFor="wa-start">
            From
          </label>
          <input
            id="wa-start"
            type="date"
            className="form-control form-control-sm"
            value={draftRange.startDate}
            max={draftRange.endDate || todayIso()}
            onChange={e => setDraftRange(r => ({ ...r, startDate: e.target.value }))}
          />
          <label className="small wa-muted" htmlFor="wa-end">
            To
          </label>
          <input
            id="wa-end"
            type="date"
            className="form-control form-control-sm"
            value={draftRange.endDate}
            min={draftRange.startDate}
            max={todayIso()}
            onChange={e => setDraftRange(r => ({ ...r, endDate: e.target.value }))}
          />
          <button type="submit" className="btn btn-sm btn-primary">
            Apply
          </button>
          {custom && (
            <span className="small wa-muted">
              Showing {fmtDay(custom.startDate)} – {fmtDay(custom.endDate)}
            </span>
          )}
        </form>
      )}

      {projects.length > 0 && (
        <div className="wa-panel wa-filters" aria-label="Filters">
          <i className="bi bi-funnel wa-muted"></i>
          {FILTERS.map(f => (
            <select
              key={f.key}
              id={`wa-filter-${f.key}`}
              className={`form-select form-select-sm wa-filter${filters[f.key] ? ' wa-filter-on' : ''}`}
              value={filters[f.key]}
              onChange={e => setFilters(x => ({ ...x, [f.key]: e.target.value }))}
              aria-label={`${f.label} filter`}
            >
              <option value="">All {f.label.toLowerCase()}s</option>
              {[...new Set([...(options[f.key] || []), filters[f.key]].filter(Boolean))].map(v => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          ))}
          <form
            className="wa-page-filter"
            onSubmit={e => {
              e.preventDefault();
              setFilters(x => ({ ...x, page: pageDraft.trim() }));
            }}
          >
            <input
              id="wa-filter-page"
              className={`form-control form-control-sm${filters.page ? ' wa-filter-on' : ''}`}
              placeholder="Page path contains…"
              value={pageDraft}
              onChange={e => setPageDraft(e.target.value)}
              onBlur={() => setFilters(x => ({ ...x, page: pageDraft.trim() }))}
              aria-label="Page path filter"
            />
          </form>
          {filterCount > 0 && (
            <button
              type="button"
              id="wa-clear-filters"
              className="btn btn-sm btn-link text-decoration-none"
              onClick={clearFilters}
            >
              Clear {filterCount} filter{filterCount > 1 ? 's' : ''}
            </button>
          )}
        </div>
      )}

      {showCustomize && projects.length > 0 && (
        <div className="wa-panel wa-customize" aria-label="Customize view">
          <div className="wa-opt">
            <div className="wa-opt-title">Chart metrics</div>
            {CHART_METRICS.map(m => (
              <label key={m.key} className="wa-check">
                <input
                  type="checkbox"
                  checked={prefs.chartMetrics.includes(m.key)}
                  onChange={() => toggleMetric(m.key)}
                />
                <span className="wa-swatch" style={{ background: LINE_COLORS[m.key] }}></span>
                {m.label}
              </label>
            ))}
          </div>
          <div className="wa-opt">
            <div className="wa-opt-title">Chart type</div>
            <div className="btn-group btn-group-sm">
              {[
                ['line', 'bi-graph-up'],
                ['area', 'bi-graph-up-arrow'],
                ['bar', 'bi-bar-chart'],
              ].map(([t, icon]) => (
                <button
                  key={t}
                  type="button"
                  className={`btn ${prefs.chartType === t ? 'btn-primary' : 'btn-outline-primary'}`}
                  onClick={() => updatePrefs({ chartType: t })}
                >
                  <i className={`bi ${icon} me-1`}></i>
                  {t[0].toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>
            <label className="wa-check mt-2">
              <input
                type="checkbox"
                checked={prefs.compare}
                onChange={e => updatePrefs({ compare: e.target.checked })}
              />
              Compare with prior period
            </label>
          </div>
          <div className="wa-opt">
            <div className="wa-opt-title">Rows per list</div>
            <select
              className="form-select form-select-sm wa-range"
              value={prefs.limit}
              onChange={e => updatePrefs({ limit: Number(e.target.value) })}
              aria-label="Rows per list"
            >
              {[5, 10, 25, 50].map(n => (
                <option key={n} value={n}>
                  Top {n}
                </option>
              ))}
            </select>
          </div>
          <div className="wa-opt wa-opt-wide">
            <div className="wa-opt-title">Show sections</div>
            <div className="wa-checks">
              {[
                { key: 'kpis', title: 'KPI tiles' },
                { key: 'chart', title: 'Trend chart' },
                ...SECTIONS,
              ].map(s => (
                <label key={s.key} className="wa-check">
                  <input
                    type="checkbox"
                    checked={visible(s.key)}
                    onChange={() => toggleSection(s.key)}
                  />
                  {s.title}
                </label>
              ))}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-link text-decoration-none align-self-end"
            onClick={() => setPrefs(DEFAULT_PREFS)}
          >
            Reset view
          </button>
        </div>
      )}

      {projects.length === 0 ? (
        <div className="wa-empty">
          No projects have been assigned to you yet. Ask an admin to grant you projects in Roles
          &amp; Access.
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
          {visible('kpis') && (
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
          )}

          {visible('chart') && (
            <div className="wa-chart mb-4">
              <h4 className="wa-list-title">
                Daily trend{prefs.compare && prefs.chartType !== 'bar' ? ' vs prior period' : ''}
              </h4>
              <div style={{ width: '100%', height: 260 }}>
                <ResponsiveContainer>
                  <Chart data={chartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid stroke="#e2e8f0" vertical={false} />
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
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {renderSeries()}
                  </Chart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="wa-grid">
            {SECTIONS.filter(s => visible(s.key)).map(s => (
              <RankedList
                key={s.key}
                title={s.title}
                rows={data[s.key] || []}
                labelKey={s.labelKey}
                valueKey={s.valueKey}
                unit={s.unit}
                onPick={s.filter ? v => setFilter(s.filter, v) : undefined}
                activeValue={s.filter ? filters[s.filter] : undefined}
              />
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
};

export default WebsiteAnalyticsCard;
