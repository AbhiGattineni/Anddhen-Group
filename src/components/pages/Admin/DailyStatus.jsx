import React, { useEffect, useMemo, useState } from 'react';
import { StatusCalendar } from 'src/components/templates/StatusCalender';
import { auth } from '../../../services/Authentication/firebase';
import { useStatusCalendar } from 'src/react-query/useStatusCalender';
import { useStatusUpdateMutation } from 'src/react-query/useStatusUpdateMutation';
import { useQueryClient } from 'react-query';
import useAuthStore from 'src/services/store/globalStore';
import { STAGES, subscribeMyTickets } from 'src/services/jira/jiraBoard';
import { ensureMyAlias, createTrade, cleanUrl } from 'src/services/stocks/tradeJournal';
import { getCachedCompanies } from 'src/services/stocks/companySearch';
import { useLivePrices } from 'src/services/stocks/livePrices';
import { formatAtiTradesSummary } from 'src/services/stocks/atiPayout';
import { extractStudentSuggestions, formatAcsAppsSummary } from 'src/services/timesheet/acsPayout';
import { getPayoutRatesConfig, resolveAtiRates } from 'src/services/timesheet/payoutRates';
import AtiTradeSection, {
  createBlankAtiTrade,
  validateAtiTrades,
} from 'src/components/SuperAdmin/Timesheet/AtiTradeSection';
import AtiPayoutSummary from 'src/components/SuperAdmin/Timesheet/AtiPayoutSummary';
import AcsApplicationSection, {
  createBlankAcsEntry,
  validateAcsEntries,
} from 'src/components/SuperAdmin/Timesheet/AcsApplicationSection';
import AcsPayoutSummary from 'src/components/SuperAdmin/Timesheet/AcsPayoutSummary';
import StatusTable from '../../generalComponents/StatusTable';
import useGetSubsidiaries from 'src/react-query/useGetSubsidiaries';

const TABS = [
  { id: 'log', label: 'Log Work', icon: 'bi-pencil-square' },
  { id: 'payouts', label: 'My Payouts', icon: 'bi-wallet2' },
  { id: 'history', label: 'History & Calendar', icon: 'bi-clock-history' },
];

const SUB_META = {
  ACS: { icon: 'bi-briefcase', hint: 'Job Applications' },
  ATI: { icon: 'bi-graph-up-arrow', hint: 'Stock Trades' },
  ASS: { icon: 'bi-code-square', hint: 'Software' },
  ANS: { icon: 'bi-geo-alt', hint: 'Services' },
  AMS: { icon: 'bi-megaphone', hint: 'Marketing' },
};

const FALLBACK_SUBSIDIARIES = [
  { subName: 'ACS', id: 'acs' },
  { subName: 'ATI', id: 'ati' },
  { subName: 'ASS', id: 'ass' },
  { subName: 'ANS', id: 'ans' },
  { subName: 'AMS', id: 'ams' },
];

function getCurrentAvailableDate() {
  const now = new Date();
  const utcYear = now.getUTCFullYear();
  const utcMonth = now.getUTCMonth();
  const utcDay = now.getUTCDate();
  const cutoffTimeUTC = new Date(Date.UTC(utcYear, utcMonth, utcDay, 3, 30, 0, 0));

  if (now < cutoffTimeUTC) {
    const yesterdayUTC = new Date(Date.UTC(utcYear, utcMonth, utcDay - 1));
    const y = yesterdayUTC.getUTCFullYear();
    const m = String(yesterdayUTC.getUTCMonth() + 1).padStart(2, '0');
    const d = String(yesterdayUTC.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return `${utcYear}-${String(utcMonth + 1).padStart(2, '0')}-${String(utcDay).padStart(2, '0')}`;
}

function formatDateYmd(date) {
  if (!date) return '';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getLocalCutoffTimeDisplay(dateStr) {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  d.setUTCHours(3, 30, 0, 0);
  return d.toLocaleString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    day: 'numeric',
    month: 'short',
  });
}

function generateDateRange(startDate, endDate) {
  if (!startDate) return [];
  if (!endDate || endDate === startDate) return [startDate];
  const dates = [];
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (end < start) return [];
  const cur = new Date(start);
  while (cur <= end) {
    dates.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
    if (dates.length > 90) break;
  }
  return dates;
}

const isSub = (name, code) =>
  String(name || '')
    .trim()
    .toUpperCase() === code;

/**
 * Redesigned Timesheet workspace matching the Stocks page aesthetic:
 *   - Unified header with icon badge & KPI pills
 *   - Segmented tabs: Log Work | My Payouts | History & Calendar
 *   - Subsidiary selector pills (ACS, ATI, ASS, ANS, AMS…)
 *   - Embedded ACS multi-student application logger with live ₹ payout
 *   - Embedded ATI multi-trade stock logger auto-synced to Stocks under alias
 *   - Native searchable Jira ticket picker (zero MUI form clutter)
 */
export default function DailyStatus() {
  const uid = auth.currentUser?.uid || '';
  const { data: statusUpdates } = useStatusCalendar(uid);
  const fullName = statusUpdates?.user_name || auth?.currentUser?.displayName || '';
  const todayAvail = getCurrentAvailableDate();

  const [tab, setTab] = useState('log');
  const [subsidary, setSubsidary] = useState('');
  const [selectedSubObj, setSelectedSubObj] = useState(null);
  const [date, setDate] = useState(todayAvail);
  const [endDate, setEndDate] = useState('');
  const [leave, setLeave] = useState(false);
  const [description, setDescription] = useState('');
  const [pickedTickets, setPickedTickets] = useState([]);
  const [ticketQuery, setTicketQuery] = useState('');
  const [ticketMenuOpen, setTicketMenuOpen] = useState(false);

  // Subsidiary-specific structured entries
  const [atiTrades, setAtiTrades] = useState(() => [createBlankAtiTrade(todayAvail)]);
  const [atiError, setAtiError] = useState('');
  const [acsEntries, setAcsEntries] = useState(() => [createBlankAcsEntry(todayAvail)]);
  const [acsError, setAcsError] = useState('');

  // Reference data
  const [dbCompanies, setDbCompanies] = useState([]);
  const [rateConfig, setRateConfig] = useState(null);
  const [myTickets, setMyTickets] = useState(null);
  const [ticketsError, setTicketsError] = useState('');

  // Status feedback
  const [msg, setMsg] = useState(null); // { variant, text }
  const [fieldErrors, setFieldErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [calendarDate, setCalendarDate] = useState(new Date());
  const selectedAcsStatusDate = useAuthStore(state => state.selectedAcsStatusDate);

  const queryClient = useQueryClient();
  const { statusMutation, updateMutation } = useStatusUpdateMutation();
  const livePrices = useLivePrices();
  const { data: subsidiariesData } = useGetSubsidiaries();

  const userTimezone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);

  const availableSubsidiaries = useMemo(() => {
    const active = Array.isArray(subsidiariesData)
      ? subsidiariesData.filter(s => s.active === true || s.active === 'Yes')
      : [];
    return active.length > 0 ? active : FALLBACK_SUBSIDIARIES;
  }, [subsidiariesData]);

  // Default to the user's most recent subsidiary (or first available) on first load
  useEffect(() => {
    if (subsidary || !availableSubsidiaries.length) return;
    const lastSub = statusUpdates?.status_updates?.[0]?.subsidary;
    const match =
      availableSubsidiaries.find(s => s.subName === lastSub) || availableSubsidiaries[0];
    if (match) {
      setSubsidary(match.subName);
      setSelectedSubObj(match);
    }
  }, [availableSubsidiaries, statusUpdates, subsidary]);

  useEffect(() => {
    useAuthStore.setState({ selectedAcsStatusDate: calendarDate });
  }, [calendarDate]);

  useEffect(() => {
    if (!uid) return undefined;
    return subscribeMyTickets(uid, setMyTickets, setTicketsError);
  }, [uid]);

  useEffect(() => {
    let alive = true;
    getCachedCompanies()
      .then(list => alive && setDbCompanies(list))
      .catch(() => {});
    getPayoutRatesConfig()
      .then(cfg => alive && setRateConfig(cfg))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Calendar click updates form date (keeping within editable window)
  useEffect(() => {
    const clicked = formatDateYmd(selectedAcsStatusDate);
    if (clicked && clicked >= todayAvail) {
      setDate(clicked);
    }
  }, [selectedAcsStatusDate, todayAvail]);

  const isAtiWork = isSub(subsidary, 'ATI') && !leave;
  const isAcsWork = isSub(subsidary, 'ACS') && !leave;
  const isStructuredMulti = isAtiWork || isAcsWork;

  const isUpdateAllowed = selectedDate => {
    if (!selectedDate) return false;
    const currentAvailableDate = getCurrentAvailableDate();
    const sel = new Date(`${String(selectedDate).slice(0, 10)}T00:00:00`);
    const avail = new Date(`${currentAvailableDate}T00:00:00`);
    if (Number.isNaN(sel.getTime()) || sel.getTime() !== avail.getTime()) return false;
    const cutoff = new Date(`${String(selectedDate).slice(0, 10)}T00:00:00Z`);
    cutoff.setUTCDate(cutoff.getUTCDate() + 1);
    cutoff.setUTCHours(3, 30, 0, 0);
    return new Date() <= cutoff;
  };

  const existingSameDay = useMemo(() => {
    const list = statusUpdates?.status_updates || [];
    return list.filter(s => s.date === date && s.subsidary === subsidary);
  }, [statusUpdates, date, subsidary]);

  const alreadyBlockedToday =
    !leave &&
    !isStructuredMulti &&
    selectedSubObj?.parttimer_multi_status !== true &&
    selectedSubObj?.parttimer_multi_status !== 'Yes' &&
    existingSameDay.length > 0;

  const hasFiledToday = useMemo(() => {
    const list = statusUpdates?.status_updates || [];
    return list.some(s => s.date === todayAvail);
  }, [statusUpdates, todayAvail]);

  const calendarMarks = useMemo(
    () => (statusUpdates?.status_updates || []).map(item => [item.date, item.leave]),
    [statusUpdates]
  );

  const studentSuggestions = useMemo(
    () => extractStudentSuggestions(statusUpdates?.raw_statuses || [], rateConfig),
    [statusUpdates, rateConfig]
  );

  const myAtiTrades = statusUpdates?.ati_trades || [];
  const myAcsLogs = statusUpdates?.acs_applications || [];
  const myAtiRates = useMemo(() => resolveAtiRates(rateConfig, uid), [rateConfig, uid]);

  const filteredTickets = useMemo(() => {
    const q = ticketQuery.trim().toLowerCase();
    const pickedIds = new Set(pickedTickets.map(t => t.id));
    return (myTickets || []).filter(
      t =>
        !pickedIds.has(t.id) && (!q || `${t.key} ${t.title} ${t.status}`.toLowerCase().includes(q))
    );
  }, [myTickets, pickedTickets, ticketQuery]);

  const toggleTicket = ticket => {
    setPickedTickets(prev => {
      const exists = prev.some(t => t.id === ticket.id);
      return exists ? prev.filter(t => t.id !== ticket.id) : [...prev, ticket];
    });
    setFieldErrors(prev => ({ ...prev, tickets: undefined }));
  };

  const selectSubsidiary = sub => {
    setSubsidary(sub.subName);
    setSelectedSubObj(sub);
    setFieldErrors({});
    setAtiError('');
    setAcsError('');
    setMsg(null);
  };

  const resetAfterSubmit = () => {
    const nextDate = getCurrentAvailableDate();
    setDate(nextDate);
    setEndDate('');
    setLeave(false);
    setDescription('');
    setPickedTickets([]);
    setAtiTrades([createBlankAtiTrade(nextDate)]);
    setAcsEntries([createBlankAcsEntry(nextDate)]);
    setAtiError('');
    setAcsError('');
    setFieldErrors({});
  };

  const handleSubmit = async e => {
    e.preventDefault();
    if (isSubmitting) return;
    setMsg(null);

    const errs = {};
    if (!subsidary) errs.subsidary = 'Pick a subsidiary.';
    if (!date) errs.date = 'Select a date.';
    if (date && date < getCurrentAvailableDate()) {
      errs.date = 'Cannot submit for past dates (cutoff is 3:30 AM UTC / 9:00 AM IST).';
    }
    if (leave && endDate && endDate < date) {
      errs.endDate = 'End date must be on or after start date.';
    }

    if (isAcsWork) {
      const err = validateAcsEntries(acsEntries);
      if (err) {
        setAcsError(err);
        return;
      }
    } else if (isAtiWork) {
      const err = validateAtiTrades(atiTrades);
      if (err) {
        setAtiError(err);
        return;
      }
    } else {
      if (!description.trim()) {
        errs.description = leave
          ? 'Please provide a reason for leave.'
          : 'Describe what you worked on.';
      }
      if (!leave && pickedTickets.length === 0) {
        errs.tickets = 'Pick at least one Jira ticket you worked on.';
      }
    }

    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      return;
    }

    setIsSubmitting(true);
    try {
      // Multi-day or single-day Leave
      if (leave) {
        const leaveDates = generateDateRange(date, endDate);
        if (!leaveDates.length) {
          setMsg({ variant: 'danger', text: 'Invalid leave date range.' });
          return;
        }
        const existingSet = new Set(
          (statusUpdates?.status_updates || [])
            .filter(s => s.subsidary === subsidary)
            .map(s => s.date)
        );
        const conflicts = leaveDates.filter(d => existingSet.has(d));
        if (conflicts.length) {
          setMsg({
            variant: 'warning',
            text: `A status already exists for ${subsidary} on: ${conflicts.join(', ')}.`,
          });
          return;
        }
        for (const d of leaveDates) {
          await statusMutation.mutateAsync({
            user_id: uid,
            user_name: fullName,
            subsidary,
            date: d,
            leave: true,
            description: description.trim(),
            tickets: [],
          });
        }
        setMsg({
          variant: 'success',
          text:
            leaveDates.length > 1
              ? `Submitted leave for ${leaveDates.length} days (${date} to ${endDate}).`
              : `Submitted leave for ${date}.`,
        });
        resetAfterSubmit();
        await queryClient.invalidateQueries(['calendarData']);
        return;
      }

      if (alreadyBlockedToday) {
        setMsg({
          variant: 'warning',
          text: `You already submitted a status for ${subsidary} on ${date}. Edit it from the History tab.`,
        });
        return;
      }

      const cleanTickets = pickedTickets.map(t => ({
        id: t.id,
        key: t.key,
        title: t.title,
      }));

      // ACS Job Applications submission
      if (isAcsWork) {
        const cleanApps = acsEntries.map(row => ({
          studentName: String(row.studentName || '').trim(),
          whatsappGroup: String(row.whatsappGroup || '').trim(),
          date: row.date || date,
          directApplications: Math.max(0, Math.floor(Number(row.directApplications) || 0)),
          easyApply: Math.max(0, Math.floor(Number(row.easyApply) || 0)),
          notes: String(row.notes || '').trim(),
        }));
        const totalDirect = cleanApps.reduce((s, r) => s + r.directApplications, 0);
        const totalEasy = cleanApps.reduce((s, r) => s + r.easyApply, 0);
        const first = cleanApps[0];
        const summaryDesc = description.trim() || formatAcsAppsSummary(cleanApps);

        await statusMutation.mutateAsync({
          user_id: uid,
          user_name: fullName,
          subsidary,
          date,
          leave: false,
          description: summaryDesc,
          tickets: cleanTickets,
          acsApplications: cleanApps,
          studentName: first.studentName,
          whatsappId: first.whatsappGroup,
          applicationsAppliedSearched: totalDirect,
          applicationsAppliedSaved: 0,
          easyApply: totalEasy,
        });
        setMsg({
          variant: 'success',
          text: `Logged ACS job applications for ${cleanApps.length} student${
            cleanApps.length === 1 ? '' : 's'
          } (${totalDirect} direct, ${totalEasy} easy apply).`,
        });
        resetAfterSubmit();
        await queryClient.invalidateQueries(['calendarData']);
        return;
      }

      // ATI Stock Trades submission (syncs each trade to Stocks under user's alias)
      if (isAtiWork) {
        if (!uid) throw new Error('Sign in required to log ATI trades.');
        const me = await ensureMyAlias(uid);
        const synced = [];
        for (const t of atiTrades) {
          const cleanTrade = {
            market: t.market,
            ticker: String(t.ticker).trim().toUpperCase(),
            companyName: String(t.companyName || t.ticker).trim(),
            side: t.side,
            price: Number(t.price),
            quantity: Number(t.quantity),
            currency: String(t.currency || (t.market === 'US' ? 'USD' : 'INR')).toUpperCase(),
            tradeDate: t.tradeDate || date,
            sector: t.sector || 'Other',
            description: String(t.description || description || '').trim(),
            sourceUrl: cleanUrl(t.sourceUrl),
          };
          const tradeId = await createTrade(uid, me, cleanTrade);
          synced.push({ ...cleanTrade, tradeId });
        }
        const first = synced[0];
        const finalDesc = description.trim() || formatAtiTradesSummary(synced);

        await statusMutation.mutateAsync({
          user_id: uid,
          user_name: fullName,
          subsidary,
          date,
          leave: false,
          description: finalDesc,
          tickets: cleanTickets,
          atiTrades: synced,
          account_name: fullName,
          stock_name: first?.ticker || '',
          stock_quantity: first?.quantity || 0,
          stock_value: first?.price || 0,
          transaction_type: first?.side || '',
          total_current_amount: first ? first.price * first.quantity : 0,
        });
        setMsg({
          variant: 'success',
          text: `Submitted ATI timesheet & synced ${synced.length} trade${
            synced.length === 1 ? '' : 's'
          } to Stocks under your alias.`,
        });
        resetAfterSubmit();
        await queryClient.invalidateQueries(['calendarData']);
        return;
      }

      // Standard working-day status
      await statusMutation.mutateAsync({
        user_id: uid,
        user_name: fullName,
        subsidary,
        date,
        leave: false,
        description: description.trim(),
        tickets: cleanTickets,
      });
      setMsg({ variant: 'success', text: `Submitted daily status for ${subsidary} (${date}).` });
      resetAfterSubmit();
      await queryClient.invalidateQueries(['calendarData']);
    } catch (error) {
      setMsg({
        variant: 'danger',
        text: error?.message || 'Could not submit status. Please try again.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const totalDaysLogged = new Set((statusUpdates?.status_updates || []).map(s => s.date)).size;
  const totalAcsAppsCount = myAcsLogs.reduce(
    (sum, l) => sum + (l.directApplications || 0) + (l.easyApply || 0),
    0
  );
  const hasAnyPayoutData = myAcsLogs.length > 0 || myAtiTrades.length > 0;

  return (
    <div>
      {/* Header matching Stocks page */}
      <header className="tsh-header">
        <span className="tsh-header-icon">
          <i className="bi bi-calendar2-check" />
        </span>
        <div className="flex-grow-1">
          <h1 className="tsh-title">Timesheet</h1>
          <p className="tsh-subtitle">
            Log daily work, ACS job applications, and ATI stock trades — with live payout tracking.
          </p>
        </div>
        <div className="tsh-kpis">
          <span className="tsh-kpi">
            <strong>{totalDaysLogged}</strong> days logged
          </span>
          {totalAcsAppsCount > 0 && (
            <span className="tsh-kpi accent">
              <strong>{totalAcsAppsCount}</strong> ACS apps
            </span>
          )}
          {myAtiTrades.length > 0 && (
            <span className="tsh-kpi accent">
              <strong>{myAtiTrades.length}</strong> ATI trades
            </span>
          )}
          <span className="tsh-kpi" title={`Cutoff timezone: ${userTimezone}`}>
            <i className="bi bi-clock text-indigo" />
            Cutoff <strong>{getLocalCutoffTimeDisplay(todayAvail)}</strong>
          </span>
        </div>
      </header>

      {/* Segmented Tabs */}
      <nav className="tsh-tabs" role="tablist" aria-label="Timesheet sections">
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
            {t.id === 'payouts' && hasAnyPayoutData && (
              <span className="tsh-tab-count">
                {(myAcsLogs.length > 0 ? 1 : 0) + (myAtiTrades.length > 0 ? 1 : 0)}
              </span>
            )}
            {t.id === 'history' && totalDaysLogged > 0 && (
              <span className="tsh-tab-count">{statusUpdates?.status_updates?.length || 0}</span>
            )}
          </button>
        ))}
      </nav>

      {msg && (
        <div className={`tsh-alert tsh-alert-${msg.variant} mb-3`} role="alert">
          <i
            className={`bi me-2 ${
              msg.variant === 'success'
                ? 'bi-check-circle-fill'
                : msg.variant === 'danger'
                  ? 'bi-exclamation-octagon-fill'
                  : 'bi-exclamation-triangle-fill'
            }`}
          />
          <span>{msg.text}</span>
          <button
            type="button"
            className="btn-close ms-auto"
            style={{ fontSize: '0.7rem' }}
            aria-label="Close alert"
            onClick={() => setMsg(null)}
          />
        </div>
      )}

      {/* TAB 1: LOG WORK */}
      {tab === 'log' && (
        <div className="tsh-work-grid">
          <div className="tsh-card mb-0">
            <form onSubmit={handleSubmit}>
              {/* 1. Subsidiary Selector Pills */}
              <div className="mb-3">
                <div className="d-flex justify-content-between align-items-center mb-2">
                  <span className="tsh-label mb-0">1. Choose Subsidiary</span>
                  {fullName && (
                    <span className="small text-muted">
                      Logging as <strong className="text-dark">{fullName}</strong>
                    </span>
                  )}
                </div>
                <div className="tsh-sub-pills" role="radiogroup" aria-label="Subsidiary">
                  {availableSubsidiaries.map(sub => {
                    const code = String(sub.subName || '').toUpperCase();
                    const meta = SUB_META[code] || { icon: 'bi-building', hint: '' };
                    const active = subsidary === sub.subName;
                    return (
                      <button
                        key={sub.id || sub.subName}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        className={`tsh-sub-pill ${active ? 'active' : ''}`}
                        onClick={() => selectSubsidiary(sub)}
                      >
                        <i className={`bi ${meta.icon}`} />
                        <span>{sub.subName}</span>
                        {meta.hint && <span className="tsh-sub-pill-hint">· {meta.hint}</span>}
                      </button>
                    );
                  })}
                </div>
                {fieldErrors.subsidary && (
                  <div className="text-danger small mt-1">{fieldErrors.subsidary}</div>
                )}
              </div>

              {/* 2. Mode (Work vs Leave) & Date */}
              <div className="row g-3 align-items-end mb-3">
                <div className="col-12 col-sm-auto">
                  <span className="tsh-label">Entry Type</span>
                  <div className="tsh-seg-inline" role="tablist" aria-label="Entry type">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={!leave}
                      className={`tsh-seg-btn ${!leave ? 'active' : ''}`}
                      onClick={() => {
                        setLeave(false);
                        setEndDate('');
                        setFieldErrors({});
                      }}
                    >
                      <i className="bi bi-check2-circle me-1" />
                      Working Day
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={leave}
                      className={`tsh-seg-btn ${leave ? 'active' : ''}`}
                      onClick={() => {
                        setLeave(true);
                        setFieldErrors({});
                      }}
                    >
                      <i className="bi bi-calendar-x me-1" />
                      Leave
                    </button>
                  </div>
                </div>

                <div className="col-6 col-sm">
                  <label className="tsh-label" htmlFor="tsh-date">
                    {leave ? 'Start Date' : 'Date'}
                  </label>
                  <input
                    id="tsh-date"
                    type="date"
                    className={`form-control form-control-sm ${fieldErrors.date ? 'is-invalid' : ''}`}
                    value={date}
                    min={todayAvail}
                    onChange={e => {
                      setDate(e.target.value);
                      setFieldErrors(prev => ({ ...prev, date: undefined }));
                    }}
                  />
                  {fieldErrors.date && <div className="invalid-feedback">{fieldErrors.date}</div>}
                </div>

                {leave && (
                  <div className="col-6 col-sm">
                    <label className="tsh-label" htmlFor="tsh-end-date">
                      End Date (Optional)
                    </label>
                    <input
                      id="tsh-end-date"
                      type="date"
                      className={`form-control form-control-sm ${
                        fieldErrors.endDate ? 'is-invalid' : ''
                      }`}
                      value={endDate}
                      min={date || todayAvail}
                      onChange={e => {
                        setEndDate(e.target.value);
                        setFieldErrors(prev => ({ ...prev, endDate: undefined }));
                      }}
                    />
                    {fieldErrors.endDate && (
                      <div className="invalid-feedback">{fieldErrors.endDate}</div>
                    )}
                  </div>
                )}
              </div>

              {alreadyBlockedToday && (
                <div className="tsh-alert tsh-alert-warning mb-3" role="alert">
                  <i className="bi bi-info-circle me-2" />
                  <span>
                    You already submitted a status for <strong>{subsidary}</strong> on{' '}
                    <strong>{date}</strong>. Switch to <strong>History &amp; Calendar</strong> to
                    edit it.
                  </span>
                </div>
              )}

              {/* 3. Subsidiary-specific logger (ACS / ATI) */}
              {isAcsWork && (
                <div className="mb-3">
                  <AcsApplicationSection
                    entries={acsEntries}
                    onChange={next => {
                      setAcsEntries(next);
                      if (acsError) setAcsError('');
                    }}
                    suggestions={studentSuggestions}
                    rateConfig={rateConfig}
                    employeeUid={uid}
                    defaultDate={date || todayAvail}
                    error={acsError}
                  />
                </div>
              )}

              {isAtiWork && (
                <div className="mb-3">
                  <AtiTradeSection
                    trades={atiTrades}
                    onChange={next => {
                      setAtiTrades(next);
                      if (atiError) setAtiError('');
                    }}
                    companies={dbCompanies}
                    defaultDate={date || todayAvail}
                    error={atiError}
                  />
                </div>
              )}

              {/* 4. Jira Tickets (Native chip picker — required for non-ACS/ATI work, optional for ACS/ATI) */}
              {!leave && (
                <div className="mb-3">
                  <label className="tsh-label" htmlFor="tsh-ticket-search">
                    Jira Tickets Worked On{' '}
                    {isStructuredMulti ? (
                      <span className="fw-normal text-lowercase">(optional for {subsidary})</span>
                    ) : (
                      <span className="text-danger">*</span>
                    )}
                  </label>
                  <div className="tsh-ticket-box">
                    {pickedTickets.length > 0 && (
                      <div className="tsh-ticket-chips">
                        {pickedTickets.map(t => (
                          <span key={t.id} className="tsh-ticket-chip">
                            <strong>{t.key}</strong> {t.title}
                            <button
                              type="button"
                              onClick={() => toggleTicket(t)}
                              aria-label={`Remove ${t.key}`}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <input
                      id="tsh-ticket-search"
                      className="form-control form-control-sm border-0 p-0 shadow-none"
                      placeholder={
                        myTickets === null && !ticketsError
                          ? 'Loading your assigned tickets…'
                          : 'Search or pick tickets assigned to you…'
                      }
                      value={ticketQuery}
                      onFocus={() => setTicketMenuOpen(true)}
                      onBlur={() => setTimeout(() => setTicketMenuOpen(false), 160)}
                      onChange={e => {
                        setTicketQuery(e.target.value);
                        setTicketMenuOpen(true);
                      }}
                    />
                    {ticketMenuOpen && (
                      <div className="tsh-ticket-list">
                        {filteredTickets.length === 0 ? (
                          <div className="small text-muted px-2 py-1">
                            {ticketsError
                              ? `Could not load tickets (${ticketsError})`
                              : myTickets && myTickets.length === 0
                                ? 'No tickets assigned to you on the Jira board.'
                                : 'No more matching tickets.'}
                          </div>
                        ) : (
                          filteredTickets.slice(0, 10).map(t => (
                            <button
                              key={t.id}
                              type="button"
                              className="tsh-ticket-opt"
                              onMouseDown={ev => {
                                ev.preventDefault();
                                toggleTicket(t);
                                setTicketQuery('');
                              }}
                            >
                              <span className="text-truncate">
                                <strong className="me-2">{t.key}</strong>
                                {t.title}
                              </span>
                              <span className="small text-muted ms-2 text-nowrap">
                                {STAGES.find(s => s.id === t.status)?.label || t.status}
                              </span>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                  {fieldErrors.tickets && (
                    <div className="text-danger small mt-1">{fieldErrors.tickets}</div>
                  )}
                </div>
              )}

              {/* 5. Work Summary / Notes */}
              <div className="mb-3">
                <label className="tsh-label" htmlFor="tsh-desc">
                  {leave
                    ? 'Leave Reason *'
                    : isStructuredMulti
                      ? 'Additional Notes (Optional — auto-summarized from entries)'
                      : 'Work Summary *'}
                </label>
                <textarea
                  id="tsh-desc"
                  rows={isStructuredMulti ? 2 : 4}
                  className={`form-control ${fieldErrors.description ? 'is-invalid' : ''}`}
                  value={description}
                  onChange={e => {
                    setDescription(e.target.value);
                    setFieldErrors(prev => ({ ...prev, description: undefined }));
                  }}
                  placeholder={
                    leave
                      ? 'Briefly explain your leave reason…'
                      : isAcsWork
                        ? 'Optional extra notes (leave blank to auto-summarize students & counts)…'
                        : isAtiWork
                          ? 'Optional extra notes (leave blank to auto-summarize trades)…'
                          : 'Summarize what you accomplished today…'
                  }
                />
                {fieldErrors.description && (
                  <div className="invalid-feedback">{fieldErrors.description}</div>
                )}
              </div>

              <div className="d-flex justify-content-end gap-2">
                <button
                  type="submit"
                  className="tsh-btn tsh-btn-primary"
                  disabled={isSubmitting || alreadyBlockedToday}
                >
                  {isSubmitting ? (
                    <>Submitting…</>
                  ) : leave ? (
                    <>
                      <i className="bi bi-calendar-check me-1" />
                      Submit Leave
                    </>
                  ) : isAcsWork ? (
                    <>
                      <i className="bi bi-send me-1" />
                      Submit ACS Log ({acsEntries.length}{' '}
                      {acsEntries.length === 1 ? 'student' : 'students'})
                    </>
                  ) : isAtiWork ? (
                    <>
                      <i className="bi bi-send me-1" />
                      Submit ATI Trades ({atiTrades.length}) &amp; Sync to Stocks
                    </>
                  ) : (
                    <>
                      <i className="bi bi-send me-1" />
                      Submit Daily Status
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>

          {/* Right Compact Sidebar: Today's Status + Mini Calendar */}
          <div className="d-flex flex-column gap-3">
            <div className="tsh-card mb-0">
              <div className="d-flex align-items-center justify-content-between mb-2">
                <span className="tsh-card-title">Today&apos;s Status</span>
                <span className="d-inline-flex align-items-center gap-2 small fw-semibold">
                  <span className={`tsh-status-dot ${hasFiledToday ? 'done' : 'pending'}`} />
                  {hasFiledToday ? 'Submitted' : 'Pending'}
                </span>
              </div>
              <p className="tsh-card-sub mb-2">
                Window for <strong>{todayAvail}</strong> closes at{' '}
                <strong>{getLocalCutoffTimeDisplay(todayAvail)}</strong> (3:30 AM UTC / 9:00 AM
                IST).
              </p>
              <div className="small text-muted">
                Timezone: <span className="fw-semibold text-dark">{userTimezone}</span>
              </div>
            </div>

            <div className="tsh-card mb-0">
              <div className="mb-2">
                <h6 className="tsh-card-title">Attendance Calendar</h6>
                <p className="tsh-card-sub mb-0">Green = logged · Click to switch date.</p>
              </div>
              <StatusCalendar
                data={calendarMarks}
                empName=""
                selectedDate={calendarDate}
                onDateChange={setCalendarDate}
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: MY PAYOUTS */}
      {tab === 'payouts' && (
        <div>
          {!hasAnyPayoutData ? (
            <div className="tsh-card tsh-empty">
              <i className="bi bi-wallet2" />
              <div className="fw-semibold text-dark mb-1">No ACS or ATI payout entries yet</div>
              <p className="small mb-3">
                Log ACS job applications or ATI stock trades under <strong>Log Work</strong> to see
                your live earnings and payout breakdown here.
              </p>
              <button
                type="button"
                className="tsh-btn tsh-btn-primary"
                onClick={() => setTab('log')}
              >
                Go to Log Work
              </button>
            </div>
          ) : (
            <>
              {myAcsLogs.length > 0 && (
                <AcsPayoutSummary
                  logs={myAcsLogs}
                  rateConfig={rateConfig}
                  title={`My ACS Job Applications Payout${fullName ? ` · ${fullName}` : ''}`}
                />
              )}
              {myAtiTrades.length > 0 && (
                <AtiPayoutSummary
                  trades={myAtiTrades}
                  livePrices={livePrices}
                  rateOptions={myAtiRates}
                  title={`My ATI Trading P&L & Payout${fullName ? ` · ${fullName}` : ''}`}
                />
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 3: HISTORY & CALENDAR */}
      {tab === 'history' && (
        <div className="tsh-card mb-0">
          <div className="tsh-card-head">
            <div>
              <h5 className="tsh-card-title">My Submitted Timesheets</h5>
              <p className="tsh-card-sub">
                Full history of daily statuses, ACS job applications, ATI stock trades, and Jira
                tickets. Same-day entries can be edited before cutoff.
              </p>
            </div>
          </div>
          <StatusTable
            statusUpdates={statusUpdates?.status_updates || []}
            isUpdateAllowed={isUpdateAllowed}
            userTimezone={userTimezone}
            updateMutation={updateMutation}
            subsidaryOptions={availableSubsidiaries.map(sub => sub.subName)}
          />
        </div>
      )}
    </div>
  );
}
