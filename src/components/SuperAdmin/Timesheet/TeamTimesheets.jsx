import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  listStatuses,
  listTimesheetPeople,
  workingDays,
  dayStr,
  addDays,
} from 'src/services/timesheet/teamStatus';
import { useAuth } from 'src/hooks/useAuth';
import { useRole } from 'src/services/roles/RoleContext';
import { useLivePrices } from 'src/services/stocks/livePrices';
import {
  computeAtiSummary,
  extractAtiTradesFromStatuses,
  formatAtiTradesSummary,
} from 'src/services/stocks/atiPayout';
import {
  computeAcsSummary,
  extractAcsLogsFromStatuses,
  extractStudentSuggestions,
  formatAcsAppsSummary,
} from 'src/services/timesheet/acsPayout';
import { getPayoutRatesConfig, resolveAtiRates } from 'src/services/timesheet/payoutRates';
import AtiPayoutSummary from './AtiPayoutSummary';
import PayoutRatesPanel from './PayoutRatesPanel';
import './Timesheet.css';

const RANGES = [
  ['Today', 0],
  ['Last 7 days', 6],
  ['Last 30 days', 29],
];

const TABS = [
  { id: 'overview', label: 'Overview & Entries', icon: 'bi-list-check' },
  { id: 'payments', label: 'Payments & Payouts', icon: 'bi-cash-coin' },
  { id: 'rates', label: 'Custom Rates & Students', icon: 'bi-sliders' },
];

const fmtDay = d => {
  if (!d) return '—';
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(y, m - 1, dd).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
};

const SYM = { INR: '₹', USD: '$' };
const fmtMoney = (val, cur = 'INR', signed = false) => {
  const n = Number(val) || 0;
  const sym = SYM[cur] || `${cur} `;
  const abs = Math.abs(n).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (n < 0) return `−${sym}${abs}`;
  if (signed && n > 0) return `+${sym}${abs}`;
  return `${sym}${abs}`;
};

const csvCell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;

/**
 * Merged Team Timesheets + Status Updates admin console:
 *   - Overview & Entries: daily status feed across all subsidiaries (Jira, ACS, ATI)
 *   - Payments & Payouts: ACS job application payouts + ATI post-tax trading payouts
 *     calculated with each part-timer's (and student's) custom rates
 *   - Custom Rates & Students: fully customizable per-subsidiary / per-part-timer /
 *     per-student payout rates and student directory
 */
export default function TeamTimesheets() {
  const { user } = useAuth();
  const roleCtx = useRole();
  const canEditRates = !!roleCtx && !roleCtx.loading && roleCtx.isAtLeast('admin');

  const today = dayStr();
  const [tab, setTab] = useState('overview');
  const [paySubFilter, setPaySubFilter] = useState('ALL');
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const [subsidiaryFilter, setSubsidiaryFilter] = useState('');
  const [person, setPerson] = useState('');
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState(null);
  const [people, setPeople] = useState([]);
  const [rateConfig, setRateConfig] = useState(null);
  const [expandedAcsEmp, setExpandedAcsEmp] = useState('');
  const [rateFocus, setRateFocus] = useState({ uid: '', sub: 'ACS' });
  const [error, setError] = useState('');
  const livePrices = useLivePrices();

  const load = useCallback(async () => {
    if (!from || !to || from > to) return;
    setRows(null);
    setError('');
    try {
      setRows(await listStatuses(from, to));
    } catch (err) {
      setError(
        err?.code === 'permission-denied'
          ? 'You need the Team Timesheets card to see the team’s timesheets.'
          : err?.message || 'Could not load timesheets.'
      );
      setRows([]);
    }
  }, [from, to]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    listTimesheetPeople()
      .then(setPeople)
      .catch(() => setPeople([]));
    getPayoutRatesConfig()
      .then(setRateConfig)
      .catch(() => {});
  }, []);

  const everyone = useMemo(() => {
    const map = new Map(people.map(p => [p.uid, { ...p, expected: true }]));
    (rows || []).forEach(r => {
      if (r.uid && !map.has(r.uid)) map.set(r.uid, { uid: r.uid, name: r.name || 'Unknown' });
    });
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [people, rows]);

  const subsidiaryOptions = useMemo(() => {
    const set = new Set(['ACS', 'ATI', 'ASS', 'ANS', 'AMS']);
    (rows || []).forEach(r => {
      if (r.subsidiary) set.add(r.subsidiary);
    });
    return [...set].sort();
  }, [rows]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows || []).filter(r => {
      if (person && r.uid !== person) return false;
      if (subsidiaryFilter && r.subsidiary.toUpperCase() !== subsidiaryFilter.toUpperCase()) {
        return false;
      }
      if (!q) return true;
      return (
        r.description.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.subsidiary.toLowerCase().includes(q) ||
        r.tickets.some(t => `${t.key} ${t.title}`.toLowerCase().includes(q)) ||
        (r.atiTrades || []).some(t =>
          `${t.ticker} ${t.companyName || ''}`.toLowerCase().includes(q)
        ) ||
        (r.acsApplications || []).some(a =>
          `${a.studentName || ''} ${a.whatsappGroup || ''}`.toLowerCase().includes(q)
        ) ||
        `${r.studentName || ''} ${r.whatsappId || ''}`.toLowerCase().includes(q)
      );
    });
  }, [rows, person, subsidiaryFilter, search]);

  const days = useMemo(() => (from <= to ? workingDays(from, to) : []), [from, to]);

  const summary = useMemo(
    () =>
      everyone
        .filter(p => !person || p.uid === person)
        .map(p => {
          const mine = (rows || []).filter(r => r.uid === p.uid);
          const filed = new Set(mine.map(r => r.date));
          const tickets = new Set(mine.flatMap(r => r.tickets.map(t => t.key)));
          const atiTradeCount = mine.reduce((n, r) => n + (r.atiTrades?.length || 0), 0);
          const acsLogs = extractAcsLogsFromStatuses(mine);
          const acsAppCount = acsLogs.reduce(
            (n, l) => n + (l.directApplications || 0) + (l.easyApply || 0),
            0
          );
          return {
            ...p,
            worked: new Set(mine.filter(r => !r.leave).map(r => r.date)).size,
            leave: new Set(mine.filter(r => r.leave).map(r => r.date)).size,
            tickets: tickets.size,
            acsAppCount,
            atiTradeCount,
            last: mine[0]?.date || '',
            missing: p.expected ? days.filter(d => !filed.has(d)) : [],
          };
        }),
    [everyone, rows, days, person]
  );

  // ACS Job Applications Payouts (using cascading rateConfig)
  const acsSummary = useMemo(
    () => computeAcsSummary(extractAcsLogsFromStatuses(shown), rateConfig),
    [shown, rateConfig]
  );

  // ATI Trader P&L & Payout grouped by real employee name (using per-trader custom rates)
  const atiByTrader = useMemo(() => {
    const trades = extractAtiTradesFromStatuses(shown);
    const byUid = new Map();
    trades.forEach(t => {
      const key = t.uid || t.employeeName || 'unknown';
      const entry = byUid.get(key) || {
        uid: t.uid || key,
        name: t.employeeName || 'Unknown',
        trades: [],
      };
      entry.trades.push(t);
      byUid.set(key, entry);
    });
    return [...byUid.values()]
      .map(entry => {
        const rates = resolveAtiRates(rateConfig, entry.uid);
        return {
          ...entry,
          rates,
          summaries: computeAtiSummary(
            entry.trades,
            livePrices,
            {},
            {
              taxRate: rates.taxRate,
              payoutRate: rates.payoutRate,
            }
          ),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [shown, livePrices, rateConfig]);

  const selectedPersonTrades = useMemo(
    () => (person ? extractAtiTradesFromStatuses(shown) : []),
    [person, shown]
  );

  const selectedPersonAtiRates = useMemo(
    () => (person ? resolveAtiRates(rateConfig, person) : null),
    [person, rateConfig]
  );

  const knownStudents = useMemo(
    () => extractStudentSuggestions(rows || [], rateConfig),
    [rows, rateConfig]
  );

  const missingToday =
    to === today && days.includes(today)
      ? summary.filter(p => p.expected && p.missing.includes(today))
      : [];

  const jumpToEditRates = (uid, sub) => {
    setRateFocus({ uid, sub });
    setTab('rates');
  };

  const downloadCsv = () => {
    const lines = [
      [
        'Date',
        'Employee',
        'Subsidiary',
        'Type',
        'Tickets',
        'ACS Applications',
        'ATI Trades',
        'Description',
      ]
        .map(csvCell)
        .join(','),
      ...shown.map(r => {
        const acsLogs = extractAcsLogsFromStatuses([r]);
        return [
          r.date,
          r.name,
          r.subsidiary,
          r.leave ? 'Leave' : 'Work',
          r.tickets.map(t => `${t.key} ${t.title}`).join('; '),
          formatAcsAppsSummary(acsLogs),
          formatAtiTradesSummary(r.atiTrades),
          r.description,
        ]
          .map(csvCell)
          .join(',');
      }),
    ];
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `team_timesheets_${from}_to_${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="tsh-wrap container-fluid px-3 px-md-4">
      {/* Header matching Stocks & Timesheet */}
      <header className="tsh-header">
        <span className="tsh-header-icon">
          <i className="bi bi-people-fill" />
        </span>
        <div className="flex-grow-1">
          <h1 className="tsh-title">Team Timesheets</h1>
          <p className="tsh-subtitle">
            Unified daily statuses, ACS job-application payouts, ATI trading payouts, and custom
            part-timer rate controls.
          </p>
        </div>
        <div className="tsh-kpis">
          <span className="tsh-kpi">
            <strong>{shown.length}</strong> entries
          </span>
          {acsSummary.totalPayout > 0 && (
            <span className="tsh-kpi accent">
              ACS Due <strong>{fmtMoney(acsSummary.balanceDue, 'INR')}</strong>
            </span>
          )}
          {atiByTrader.length > 0 && (
            <span className="tsh-kpi accent">
              <strong>{atiByTrader.length}</strong> ATI trader{atiByTrader.length === 1 ? '' : 's'}
            </span>
          )}
        </div>
      </header>

      {/* Segmented Tabs */}
      <nav className="tsh-tabs" role="tablist" aria-label="Team Timesheets views">
        {TABS.map(t => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`tsh-tab ${tab === t.id ? 'active' : ''}`}
            onClick={() => setTab(t.id)}
          >
            <i className={`bi ${t.icon}`} />
            <span>{t.label}</span>
            {t.id === 'payments' && acsSummary.byEmployee.length + atiByTrader.length > 0 && (
              <span className="tsh-tab-count">
                {acsSummary.byEmployee.length + atiByTrader.length}
              </span>
            )}
          </button>
        ))}
      </nav>

      {/* Shared Date & Filter Bar (for Overview and Payments) */}
      {tab !== 'rates' && (
        <div className="tt-filters">
          <div className="tsh-seg-inline" role="group" aria-label="Quick range">
            {RANGES.map(([label, back]) => {
              const active = from === addDays(today, -back) && to === today;
              return (
                <button
                  key={label}
                  type="button"
                  className={`tsh-seg-btn ${active ? 'active' : ''}`}
                  onClick={() => {
                    setFrom(addDays(today, -back));
                    setTo(today);
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <label className="tt-field">
            From
            <input
              type="date"
              className="form-control form-control-sm"
              value={from}
              max={to}
              onChange={e => setFrom(e.target.value)}
            />
          </label>
          <label className="tt-field">
            To
            <input
              type="date"
              className="form-control form-control-sm"
              value={to}
              min={from}
              max={today}
              onChange={e => setTo(e.target.value)}
            />
          </label>
          <select
            className="form-select form-select-sm"
            style={{ maxWidth: 150 }}
            value={subsidiaryFilter}
            onChange={e => setSubsidiaryFilter(e.target.value)}
            aria-label="Subsidiary"
          >
            <option value="">All subsidiaries</option>
            {subsidiaryOptions.map(s => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            className="form-select form-select-sm"
            style={{ maxWidth: 200 }}
            value={person}
            onChange={e => setPerson(e.target.value)}
            aria-label="Employee"
          >
            <option value="">All employees</option>
            {everyone.map(p => (
              <option key={p.uid} value={p.uid}>
                {p.name}
              </option>
            ))}
          </select>
          <input
            className="form-control form-control-sm"
            style={{ maxWidth: 220 }}
            placeholder="Search work, student, stock…"
            value={search}
            onChange={e => setSearch(e.target.value)}
            aria-label="Search"
          />
          <button
            type="button"
            className="tsh-btn tsh-btn-ghost btn-xs ms-auto"
            onClick={downloadCsv}
            disabled={!shown.length}
          >
            <i className="bi bi-download me-1" />
            Export CSV
          </button>
        </div>
      )}

      {error && <div className="tsh-alert tsh-alert-warning mb-3">{error}</div>}

      {/* TAB 1: OVERVIEW & ENTRIES */}
      {tab === 'overview' && (
        <>
          {missingToday.length > 0 && (
            <div className="tsh-alert tsh-alert-warning mb-3" role="status">
              <i className="bi bi-exclamation-triangle me-2" />
              <span>
                <strong>Not submitted today:</strong> {missingToday.map(p => p.name).join(', ')}
              </span>
            </div>
          )}

          {rows === null ? (
            <div className="tsh-card text-muted">Loading team timesheets…</div>
          ) : (
            <>
              <div className="tsh-card">
                <div className="tsh-card-head">
                  <div>
                    <h2 className="tsh-card-title">Team Attendance &amp; Activity Summary</h2>
                    <p className="tsh-card-sub">
                      Click any employee name to filter entries for that person.
                    </p>
                  </div>
                </div>
                <div className="table-responsive">
                  <table className="table table-sm align-middle mb-0 tsh-table">
                    <thead>
                      <tr>
                        <th>Employee</th>
                        <th className="text-end">Days worked</th>
                        <th className="text-end">Leave</th>
                        <th className="text-end">Tickets</th>
                        <th className="text-end">ACS Apps</th>
                        <th className="text-end">ATI Trades</th>
                        <th>Last submitted</th>
                        <th>Missing (Mon–Fri)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.length === 0 && (
                        <tr>
                          <td colSpan={8} className="text-muted">
                            Nobody has submitted a timesheet in this range.
                          </td>
                        </tr>
                      )}
                      {summary.map(p => (
                        <tr key={p.uid}>
                          <td>
                            <button
                              type="button"
                              className="btn btn-link btn-sm p-0 fw-semibold text-decoration-none"
                              onClick={() => setPerson(person === p.uid ? '' : p.uid)}
                            >
                              {p.name}
                            </button>
                          </td>
                          <td className="text-end tabular-nums">{p.worked}</td>
                          <td className="text-end tabular-nums">{p.leave}</td>
                          <td className="text-end tabular-nums">{p.tickets || '—'}</td>
                          <td className="text-end tabular-nums">{p.acsAppCount || '—'}</td>
                          <td className="text-end tabular-nums">{p.atiTradeCount || '—'}</td>
                          <td>{p.last ? fmtDay(p.last) : <span className="text-muted">—</span>}</td>
                          <td>
                            {!p.expected ? (
                              <span className="text-muted small">not on Timesheet</span>
                            ) : p.missing.length === 0 ? (
                              <span className="text-success small fw-semibold">none</span>
                            ) : (
                              <span
                                className="text-danger small fw-semibold"
                                title={p.missing.map(fmtDay).join(', ')}
                              >
                                {p.missing.length} day{p.missing.length === 1 ? '' : 's'}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="tsh-card mb-0">
                <div className="tsh-card-head">
                  <h2 className="tsh-card-title">
                    Entries <span className="text-muted fw-normal">({shown.length})</span>
                  </h2>
                </div>
                {shown.length === 0 ? (
                  <p className="text-muted mb-0">No timesheets match the current filters.</p>
                ) : (
                  <div className="table-responsive">
                    <table className="table table-sm mb-0 tsh-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Employee</th>
                          <th>Subsidiary</th>
                          <th>Tickets / ACS Apps / ATI Trades</th>
                          <th>Work Done</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map(r => {
                          const acsLogs = extractAcsLogsFromStatuses([r]);
                          return (
                            <tr key={r.id}>
                              <td className="text-nowrap">{fmtDay(r.date)}</td>
                              <td className="text-nowrap fw-semibold">{r.name}</td>
                              <td>
                                <span className="tsh-pill-tag">{r.subsidiary || '—'}</span>
                              </td>
                              <td>
                                {r.leave ? (
                                  <span className="badge bg-secondary">Leave</span>
                                ) : (
                                  <div className="tt-tickets">
                                    {r.tickets.map(t => (
                                      <span
                                        key={t.id || t.key}
                                        className="tt-ticket"
                                        title={t.title}
                                      >
                                        <strong>{t.key}</strong> {t.title}
                                      </span>
                                    ))}
                                    {acsLogs.map((a, i) => (
                                      <span
                                        key={`${a.studentName}-${i}`}
                                        className="tt-acs-pill"
                                        title={a.whatsappGroup ? `WA: ${a.whatsappGroup}` : ''}
                                      >
                                        <i className="bi bi-briefcase" />
                                        {a.studentName}: {a.directApplications} direct,{' '}
                                        {a.easyApply} easy
                                      </span>
                                    ))}
                                    {(r.atiTrades || []).map((t, i) => (
                                      <span
                                        key={t.tradeId || `${t.ticker}-${i}`}
                                        className={`tt-trade-pill ${t.side === 'sell' ? 'sell' : 'buy'}`}
                                        title={t.companyName || t.ticker}
                                      >
                                        {String(t.side || 'buy').toUpperCase()} {t.quantity}{' '}
                                        {t.ticker} @ {t.currency} {t.price}
                                      </span>
                                    ))}
                                    {!r.tickets.length &&
                                      !acsLogs.length &&
                                      !(r.atiTrades && r.atiTrades.length) &&
                                      (/^https?:\/\//i.test(r.ticketLink) ? (
                                        <a
                                          href={r.ticketLink}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                        >
                                          link
                                        </a>
                                      ) : (
                                        <span className="text-muted small">—</span>
                                      ))}
                                  </div>
                                )}
                              </td>
                              <td className="tt-desc">{r.description}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}

      {/* TAB 2: PAYMENTS & PAYOUTS */}
      {tab === 'payments' && (
        <>
          <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
            <div className="tsh-seg-inline" role="tablist" aria-label="Payout subsidiary filter">
              {[
                ['ALL', 'All Subsidiaries'],
                ['ACS', 'ACS · Job Applications'],
                ['ATI', 'ATI · Stock Trading'],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={paySubFilter === id}
                  className={`tsh-seg-btn ${paySubFilter === id ? 'active' : ''}`}
                  onClick={() => setPaySubFilter(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            {canEditRates && (
              <button
                type="button"
                className="tsh-btn tsh-btn-ghost btn-xs"
                onClick={() => setTab('rates')}
              >
                <i className="bi bi-sliders me-1" />
                Customize Rates
              </button>
            )}
          </div>

          {rows === null ? (
            <div className="tsh-card text-muted">Loading payment calculations…</div>
          ) : (
            <>
              {/* ACS Job Application Payments */}
              {(paySubFilter === 'ALL' || paySubFilter === 'ACS') && (
                <div className="tsh-card">
                  <div className="tsh-card-head">
                    <div>
                      <h2 className="tsh-card-title">
                        <i className="bi bi-briefcase-fill me-2 text-indigo" />
                        ACS Part-Timer Payouts (Job Applications)
                      </h2>
                      <p className="tsh-card-sub">
                        Calculated using subsidiary defaults (₹
                        {rateConfig?.defaults?.ACS?.directRate ?? 8} direct / ₹
                        {rateConfig?.defaults?.ACS?.easyApplyRate ?? 4} easy) overridden by any
                        custom part-timer or student rate.
                      </p>
                    </div>
                    {acsSummary.totalPayout > 0 && (
                      <span className="tsh-kpi accent">
                        Total Due <strong>{fmtMoney(acsSummary.balanceDue, 'INR')}</strong>
                      </span>
                    )}
                  </div>

                  {acsSummary.byEmployee.length === 0 ? (
                    <p className="text-muted small mb-0">
                      No ACS job application entries in the selected date range.
                    </p>
                  ) : (
                    <div className="table-responsive">
                      <table className="table table-sm align-middle mb-0 tsh-table">
                        <thead>
                          <tr>
                            <th>Part-Timer</th>
                            <th className="text-end">Students</th>
                            <th className="text-end">Direct</th>
                            <th className="text-end">Easy Apply</th>
                            <th>Applied Rates</th>
                            <th className="text-end">Total Payout</th>
                            <th className="text-end">Paid</th>
                            <th className="text-end">Balance Due</th>
                            <th className="text-end">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {acsSummary.byEmployee.map(emp => {
                            const isOpen = expandedAcsEmp === (emp.uid || emp.name);
                            return (
                              <React.Fragment key={emp.uid || emp.name}>
                                <tr>
                                  <td className="fw-semibold">{emp.name}</td>
                                  <td className="text-end tabular-nums">{emp.students.length}</td>
                                  <td className="text-end tabular-nums">{emp.directCount}</td>
                                  <td className="text-end tabular-nums">{emp.easyApplyCount}</td>
                                  <td>
                                    <span
                                      className={`tsh-rate-pill ${emp.hasCustomRate ? 'custom' : ''}`}
                                    >
                                      ₹{emp.baseRates.directRate} / ₹{emp.baseRates.easyApplyRate}
                                      {emp.hasCustomRate ? ' · Custom' : ''}
                                    </span>
                                  </td>
                                  <td className="text-end tabular-nums fw-semibold text-indigo">
                                    {fmtMoney(emp.totalPayout, emp.currency)}
                                  </td>
                                  <td className="text-end tabular-nums text-muted">
                                    {fmtMoney(emp.paid, emp.currency)}
                                  </td>
                                  <td className="text-end tabular-nums fw-bold">
                                    {fmtMoney(emp.balanceDue, emp.currency)}
                                  </td>
                                  <td className="text-end text-nowrap">
                                    <button
                                      type="button"
                                      className="tsh-btn tsh-btn-ghost btn-xs me-1"
                                      onClick={() =>
                                        setExpandedAcsEmp(isOpen ? '' : emp.uid || emp.name)
                                      }
                                    >
                                      {isOpen ? 'Hide' : 'Students'}
                                    </button>
                                    {canEditRates && emp.uid && (
                                      <button
                                        type="button"
                                        className="tsh-btn tsh-btn-ghost btn-xs"
                                        onClick={() => jumpToEditRates(emp.uid, 'ACS')}
                                      >
                                        Edit Rates
                                      </button>
                                    )}
                                  </td>
                                </tr>
                                {isOpen && (
                                  <tr>
                                    <td colSpan={9} className="bg-light p-3">
                                      <div className="small fw-bold mb-2">
                                        Student Breakdown · {emp.name}
                                      </div>
                                      <table className="table table-sm mb-0 tsh-table bg-white rounded">
                                        <thead>
                                          <tr>
                                            <th>Student</th>
                                            <th>WhatsApp Group</th>
                                            <th className="text-end">Direct</th>
                                            <th className="text-end">Easy Apply</th>
                                            <th>Rates</th>
                                            <th className="text-end">Subtotal</th>
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {emp.students.map(st => (
                                            <tr key={st.studentKey}>
                                              <td className="fw-semibold">{st.studentName}</td>
                                              <td className="text-muted small">
                                                {st.whatsappGroup || '—'}
                                              </td>
                                              <td className="text-end tabular-nums">
                                                {st.directCount}
                                              </td>
                                              <td className="text-end tabular-nums">
                                                {st.easyApplyCount}
                                              </td>
                                              <td>
                                                <span
                                                  className={`tsh-rate-pill ${
                                                    st.rateSource !== 'default' ? 'custom' : ''
                                                  }`}
                                                >
                                                  ₹{st.directRate} / ₹{st.easyApplyRate}
                                                </span>
                                              </td>
                                              <td className="text-end tabular-nums fw-semibold">
                                                {fmtMoney(st.totalPayout, emp.currency)}
                                              </td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* ATI Stock Trading Payouts */}
              {(paySubFilter === 'ALL' || paySubFilter === 'ATI') && (
                <div className="tsh-card">
                  <div className="tsh-card-head">
                    <div>
                      <h2 className="tsh-card-title">
                        <i className="bi bi-graph-up-arrow me-2 text-indigo" />
                        ATI Trader Performance &amp; Payouts
                      </h2>
                      <p className="tsh-card-sub">
                        Tracked under each part-timer&apos;s real name (public Stocks page stays
                        under aliases). Default {rateConfig?.defaults?.ATI?.payoutRatePct ?? 20}%
                        payout after {rateConfig?.defaults?.ATI?.taxRatePct ?? 15}% tax, overridden
                        by any per-trader custom rates.
                      </p>
                    </div>
                  </div>

                  {atiByTrader.length === 0 ? (
                    <p className="text-muted small mb-0">
                      No ATI trade entries in the selected date range.
                    </p>
                  ) : (
                    <div className="table-responsive">
                      <table className="table table-sm align-middle mb-0 tsh-table">
                        <thead>
                          <tr>
                            <th>Trader</th>
                            <th>Currency</th>
                            <th>Rate Plan</th>
                            <th className="text-end">Trades</th>
                            <th className="text-end">Realized P&amp;L</th>
                            <th className="text-end">Unrealized P&amp;L</th>
                            <th className="text-end">Tax</th>
                            <th className="text-end">Realized Payout</th>
                            <th className="text-end">Paid</th>
                            <th className="text-end">Balance Due</th>
                            {canEditRates && <th className="text-end">Rates</th>}
                          </tr>
                        </thead>
                        <tbody>
                          {atiByTrader.flatMap(trader =>
                            trader.summaries.map(s => (
                              <tr key={`${trader.uid}-${s.currency}`}>
                                <td>
                                  <button
                                    type="button"
                                    className="btn btn-link btn-sm p-0 fw-semibold text-decoration-none"
                                    onClick={() =>
                                      setPerson(person === trader.uid ? '' : trader.uid)
                                    }
                                  >
                                    {trader.name}
                                  </button>
                                </td>
                                <td>
                                  <span className="tsh-pill-tag">{s.currency}</span>
                                </td>
                                <td>
                                  <span
                                    className={`tsh-rate-pill ${
                                      trader.rates.source !== 'default' ? 'custom' : ''
                                    }`}
                                  >
                                    {trader.rates.payoutRatePct}% after {trader.rates.taxRatePct}%
                                  </span>
                                </td>
                                <td className="text-end tabular-nums">{s.tradeCount}</td>
                                <td
                                  className={`text-end tabular-nums ${
                                    s.realized.grossProfit > 0
                                      ? 'text-success'
                                      : s.realized.grossProfit < 0
                                        ? 'text-danger'
                                        : ''
                                  }`}
                                >
                                  {fmtMoney(s.realized.grossProfit, s.currency, true)}
                                </td>
                                <td
                                  className={`text-end tabular-nums ${
                                    s.unrealized.grossProfit > 0
                                      ? 'text-success'
                                      : s.unrealized.grossProfit < 0
                                        ? 'text-danger'
                                        : ''
                                  }`}
                                >
                                  {fmtMoney(s.unrealized.grossProfit, s.currency, true)}
                                </td>
                                <td className="text-end tabular-nums">
                                  {fmtMoney(s.realized.tax, s.currency)}
                                </td>
                                <td className="text-end tabular-nums fw-semibold text-indigo">
                                  {fmtMoney(s.realized.payout, s.currency)}
                                </td>
                                <td className="text-end tabular-nums text-muted">
                                  {fmtMoney(s.realized.paid, s.currency)}
                                </td>
                                <td className="text-end tabular-nums fw-bold">
                                  {fmtMoney(s.realized.balanceDue, s.currency)}
                                </td>
                                {canEditRates && (
                                  <td className="text-end">
                                    <button
                                      type="button"
                                      className="tsh-btn tsh-btn-ghost btn-xs"
                                      onClick={() => jumpToEditRates(trader.uid, 'ATI')}
                                    >
                                      Edit
                                    </button>
                                  </td>
                                )}
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {person && selectedPersonTrades.length > 0 && (
                <AtiPayoutSummary
                  trades={selectedPersonTrades}
                  livePrices={livePrices}
                  rateOptions={selectedPersonAtiRates}
                  title={`ATI Position Breakdown · ${
                    everyone.find(p => p.uid === person)?.name || 'Employee'
                  }`}
                />
              )}
            </>
          )}
        </>
      )}

      {/* TAB 3: CUSTOM RATES & STUDENTS */}
      {tab === 'rates' && (
        <PayoutRatesPanel
          config={rateConfig}
          onChange={setRateConfig}
          employees={everyone}
          knownStudents={knownStudents}
          canEdit={canEditRates}
          updatedBy={user?.displayName || user?.email || ''}
          focusEmployeeUid={rateFocus.uid}
          focusSubsidiary={rateFocus.sub}
        />
      )}
    </div>
  );
}
