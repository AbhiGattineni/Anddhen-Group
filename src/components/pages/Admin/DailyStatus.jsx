import React, { useEffect, useState } from 'react';
import { StatusCalendar } from 'src/components/templates/StatusCalender';
import { auth } from '../../../services/Authentication/firebase';
import { useStatusCalendar } from 'src/react-query/useStatusCalender';
import { useStatusUpdateMutation } from 'src/react-query/useStatusUpdateMutation';
import { useQueryClient } from 'react-query';
import useAuthStore from 'src/services/store/globalStore';
import {
  FormControl,
  Grid,
  InputLabel,
  MenuItem,
  Select,
  TextField,
  FormHelperText,
  Autocomplete,
  Chip,
} from '@mui/material';
import { STAGES, subscribeMyTickets } from 'src/services/jira/jiraBoard';
import { ensureMyAlias, createTrade, cleanUrl } from 'src/services/stocks/tradeJournal';
import { getCachedCompanies } from 'src/services/stocks/companySearch';
import { useLivePrices } from 'src/services/stocks/livePrices';
import { formatAtiTradesSummary } from 'src/services/stocks/atiPayout';
import AtiTradeSection, {
  createBlankAtiTrade,
  validateAtiTrades,
} from 'src/components/SuperAdmin/Timesheet/AtiTradeSection';
import AtiPayoutSummary from 'src/components/SuperAdmin/Timesheet/AtiPayoutSummary';
import StatusTable from '../../generalComponents/StatusTable';
import useGetSubsidiaries from 'src/react-query/useGetSubsidiaries';

const initialFormState = {
  user_id: auth?.currentUser?.uid || '',
  user_name: '',
  subsidary: '',
  date: '',
  endDate: '',
  leave: false,
  description: '',
  tickets: [],
  AMS: { source: '' },
  ACS: {
    studentName: '',
    whatsappId: '',
    applicationsAppliedSearched: 0,
    applicationsAppliedSaved: 0,
    easyApply: 0,
    recruiterDirectMessages: '',
    connectMessages: '',
    reason: '',
  },
  ASS: {},
  ATI: {
    account_name: '',
    stock_name: '',
    stock_quantity: 0,
    stock_value: 0.0,
    transaction_type: '',
    total_current_amount: 0.0,
  },
  ANS: {
    pickup_location: '',
    pickup_contact: '',
    dropoff_location: '',
    dropoff_contact: '',
    distance_travelled: 0.0,
    whatsapp_group_number: '',
  },
};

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

const isAtiSubsidiary = name =>
  String(name || '')
    .trim()
    .toUpperCase() === 'ATI';

/**
 * Remodeled Daily Status & ATI Trade Logger — clean card layout pairing the
 * submission form (with full ATI India/US trade logging synced to Stocks) with
 * the status calendar, personal ATI P&L/payout card, and submission history.
 */
const DailyStatus = () => {
  const empName = '';
  const { data: statusUpdates } = useStatusCalendar(auth.currentUser?.uid);
  const fullName = statusUpdates?.user_name || auth?.currentUser?.displayName || '';
  const [formValues, setFormValues] = useState({
    ...initialFormState,
    date: getCurrentAvailableDate(),
    user_name: fullName,
  });
  const [atiTrades, setAtiTrades] = useState(() => [
    createBlankAtiTrade(getCurrentAvailableDate()),
  ]);
  const [atiError, setAtiError] = useState('');
  const [dbCompanies, setDbCompanies] = useState([]);
  const [msgResponse, setMsgResponse] = useState(null);
  const [msgVariant, setMsgVariant] = useState('info');
  const [disableInputs, setDisableInputs] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const queryClient = useQueryClient();
  const { statusMutation, updateMutation } = useStatusUpdateMutation();
  const [userSubsidaries, setUserSubsidaries] = useState([]);
  const [userTimezone, setUserTimezone] = useState('UTC');

  // Jira tickets assigned to the employee (required for non-ATI working days).
  const [myTickets, setMyTickets] = useState(null);
  const [ticketsError, setTicketsError] = useState('');
  const pickedTickets = Array.isArray(formValues.tickets) ? formValues.tickets : [];

  // Live LTP for ATI P&L / payout display.
  const livePrices = useLivePrices();

  useEffect(() => {
    const uid = auth.currentUser?.uid;
    if (!uid) return undefined;
    return subscribeMyTickets(uid, setMyTickets, setTicketsError);
  }, []);

  // Load saved Firestore companies once for DB-first ATI company lookup.
  useEffect(() => {
    let alive = true;
    getCachedCompanies()
      .then(list => {
        if (alive) setDbCompanies(list);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const [calendarSelectedDate, setCalendarSelectedDate] = useState(new Date());
  const selectedAcsStatusDate = useAuthStore(state => state.selectedAcsStatusDate);

  useEffect(() => {
    useAuthStore.setState({ selectedAcsStatusDate: calendarSelectedDate });
  }, [calendarSelectedDate]);

  const formattedData = statusUpdates
    ? statusUpdates?.status_updates?.map(item => [item.date, item.leave])
    : [];

  const { data: subsidiariesData, isLoading: isSubsidiariesLoading } = useGetSubsidiaries();
  const activeSubsidiaries = Array.isArray(subsidiariesData)
    ? subsidiariesData.filter(sub => sub.active === true || sub.active === 'Yes')
    : [];

  const fallbackSubsidiaries = [
    { subName: 'ACS', id: 'acs' },
    { subName: 'ASS', id: 'ass' },
    { subName: 'ATI', id: 'ati' },
    { subName: 'ANS', id: 'ans' },
    { subName: 'AMS', id: 'ams' },
  ];

  const availableSubsidiaries =
    activeSubsidiaries.length > 0 ? activeSubsidiaries : fallbackSubsidiaries;

  const isAtiWork = isAtiSubsidiary(formValues.subsidary) && !formValues.leave;

  const isUpdateAllowed = selectedDate => {
    if (!selectedDate) return false;
    const currentAvailableDate = getCurrentAvailableDate();
    const selectedDateLocal = new Date(selectedDate);
    const nowLocal = new Date();

    const selectedDateStart = new Date(selectedDateLocal);
    selectedDateStart.setHours(0, 0, 0, 0);

    const availableDateStart = new Date(currentAvailableDate);
    availableDateStart.setHours(0, 0, 0, 0);

    if (selectedDateStart.getTime() !== availableDateStart.getTime()) {
      return false;
    }

    const cutoffTime = new Date(selectedDateLocal);
    cutoffTime.setDate(cutoffTime.getDate() + 1);
    cutoffTime.setUTCHours(3, 30, 0, 0);
    return nowLocal <= cutoffTime;
  };

  const isTodayOrPast = selectedDate => {
    if (!selectedDate) return false;
    return selectedDate === getCurrentAvailableDate();
  };

  const getLocalCutoffTimeDisplay = dateString => {
    if (!dateString) return '';
    let inputDate;
    if (typeof dateString === 'string' && dateString.includes('-')) {
      const [year, month, day] = dateString.split('-');
      inputDate = new Date(parseInt(year, 10), parseInt(month, 10) - 1, parseInt(day, 10));
    } else {
      inputDate = new Date(dateString);
    }

    const cutoff = new Date(inputDate);
    cutoff.setDate(cutoff.getDate() + 1);
    cutoff.setUTCHours(3, 30, 0, 0);

    return cutoff.toLocaleString('en-US', {
      timeZone: userTimezone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    });
  };

  const validateField = (fieldName, value) => {
    switch (fieldName) {
      case 'date':
        if (!value) return 'Date is required';
        if (!formValues.leave && !isTodayOrPast(value))
          return 'You can only submit status for the current available date';
        if (!formValues.leave && !isUpdateAllowed(value))
          return `Status updates are only allowed until ${getLocalCutoffTimeDisplay(value)} (your local time)`;
        return '';

      case 'endDate':
        if (formValues.leave && value && value < formValues.date) {
          return 'End date must be after or equal to start date';
        }
        return '';

      case 'subsidary':
        if (!value) return 'Subsidiary is required';
        return '';

      case 'description':
        // Optional for ATI trade submissions (auto-summarized from trades if blank).
        if (!isAtiWork && !value?.trim()) {
          return 'Description is required';
        }
        if (value && value.length > 500) {
          return 'Description must not exceed 500 characters';
        }
        return '';

      default:
        return '';
    }
  };

  const validateForm = () => {
    const errors = {};
    const dateError = validateField('date', formValues.date);
    if (dateError) errors.date = dateError;

    const subsidaryError = validateField('subsidary', formValues.subsidary);
    if (subsidaryError) errors.subsidary = subsidaryError;

    const descriptionError = validateField('description', formValues.description);
    if (descriptionError) errors.description = descriptionError;

    if (!formValues.leave && !isAtiWork && !pickedTickets.length) {
      errors.tickets = 'Pick at least one ticket you worked on.';
    }

    if (formValues.leave && formValues.endDate) {
      const endDateError = validateField('endDate', formValues.endDate);
      if (endDateError) errors.endDate = endDateError;
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const canSubmit = () => {
    if (isSubmitting) return false;
    if (!formValues.date || !formValues.subsidary) return false;

    if (isAtiWork) {
      if (!isTodayOrPast(formValues.date) || !isUpdateAllowed(formValues.date)) return false;
      return !validateAtiTrades(atiTrades);
    }

    if (!formValues.description?.trim()) return false;
    if (!formValues.leave && !pickedTickets.length) return false;

    if (!formValues.leave) {
      if (!isTodayOrPast(formValues.date) || !isUpdateAllowed(formValues.date)) return false;
      return true;
    }

    if (formValues.endDate && formValues.endDate < formValues.date) return false;
    return true;
  };

  useEffect(() => {
    try {
      const detectedTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      setUserTimezone(detectedTimezone || 'UTC');
    } catch (e) {
      setUserTimezone('UTC');
    }
  }, []);

  useEffect(() => {
    if (formValues.date || formValues.subsidary) {
      validateForm();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    formValues.date,
    formValues.subsidary,
    formValues.description,
    formValues.leave,
    formValues.endDate,
  ]);

  const resetForm = () => {
    const curDate = getCurrentAvailableDate();
    setFormValues({
      ...initialFormState,
      date: curDate,
      user_id: auth.currentUser?.uid || '',
      user_name: statusUpdates?.user_name || auth.currentUser?.displayName || '',
    });
    setAtiTrades([createBlankAtiTrade(curDate)]);
    setAtiError('');
    setFieldErrors({});
    setMsgResponse(null);
    setShowEdit(false);
    setDisableInputs(false);
  };

  useEffect(() => {
    if (auth.currentUser && auth.currentUser.displayName) {
      resetForm();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.currentUser]);

  const formatDate = date => {
    if (!date) return '';
    const inputDate = new Date(date);
    const year = inputDate.getFullYear();
    const month = String(inputDate.getMonth() + 1).padStart(2, '0');
    const day = String(inputDate.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  function restructureObject(flatObj) {
    return {
      user_id: flatObj.user_id || '',
      user_name: flatObj.user_name || '',
      subsidary: flatObj.subsidary || '',
      date: flatObj.date || '',
      leave: flatObj.leave || false,
      description: flatObj.description || null,
      AMS: { source: flatObj.source || null },
      ACS: {
        studentName: flatObj.studentName || null,
        whatsappId: flatObj.whatsappId || null,
        applicationsAppliedSearched: flatObj.applicationsAppliedSearched || 0,
        applicationsAppliedSaved: flatObj.applicationsAppliedSaved || 0,
        easyApply: flatObj.easyApply || 0,
        recruiterDirectMessages: flatObj.recruiterDirectMessages || null,
        connectMessages: flatObj.connectMessages || null,
        reason: flatObj.reason || null,
      },
      ASS: {
        ticket_link: flatObj.ticket_link || null,
        github_link: flatObj.github_link || null,
      },
      ATI: {
        account_name: flatObj.account_name || null,
        stock_name: flatObj.stock_name || null,
        stock_quantity: flatObj.stock_quantity || 0,
        stock_value: flatObj.stock_value || 0.0,
        transaction_type: flatObj.transaction_type || null,
        total_current_amount: flatObj.total_current_amount || 0.0,
      },
      ANS: {
        pickup_location: flatObj.pickup_location || null,
        pickup_contact: flatObj.pickup_contact || null,
        dropoff_location: flatObj.dropoff_location || null,
        dropoff_contact: flatObj.dropoff_contact || null,
        distance_travelled: flatObj.distance_travelled || 0.0,
        whatsapp_group_number: flatObj.whatsapp_group_number || null,
      },
    };
  }

  useEffect(() => {
    setFormValues(prev => ({
      ...prev,
      user_name: statusUpdates?.user_name || auth?.currentUser?.displayName || '',
    }));
    resetForm();
    const formattedSelectedDate = formatDate(selectedAcsStatusDate);
    setMsgResponse(null);
    if (statusUpdates?.status_updates && selectedAcsStatusDate) {
      const filteredStatuses = statusUpdates.status_updates?.filter(status => {
        const statusDate = new Date(status.date);
        const y = statusDate.getFullYear();
        const m = String(statusDate.getMonth() + 1).padStart(2, '0');
        const d = String(statusDate.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}` === formattedSelectedDate;
      });
      setUserSubsidaries(filteredStatuses);
      const selectedSubsidiaryObj = formValues.selectedSubsidiaryObj;
      const isMultiStatus =
        isAtiSubsidiary(formValues.subsidary) ||
        selectedSubsidiaryObj?.parttimer_multi_status === true ||
        selectedSubsidiaryObj?.parttimer_multi_status === 'Yes';
      if (!filteredStatuses?.length) {
        setDisableInputs(false);
        resetForm();
      } else if (isMultiStatus) {
        setDisableInputs(false);
      } else {
        setDisableInputs(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAcsStatusDate, statusUpdates?.status_updates, statusUpdates?.user_name]);

  const handleChange = e => {
    const { name, value } = e.target;

    if (name.includes('.')) {
      const [subsidary, field] = name.split('.');
      setFormValues(prev => ({
        ...prev,
        [subsidary]: { ...prev[subsidary], [field]: value },
      }));
    } else {
      setFormValues(prev => ({ ...prev, [name]: value }));
    }

    if (fieldErrors[name]) {
      setFieldErrors(prev => ({ ...prev, [name]: undefined }));
    }

    if (name === 'leave') {
      const leaveValue = value === 'true' || value === true;
      if (!leaveValue && fieldErrors.description) {
        setFieldErrors(prev => ({ ...prev, description: undefined }));
      }
    }

    if (name === 'subsidary' && Array.isArray(userSubsidaries)) {
      const selectedSubsidiaryObj = availableSubsidiaries.find(sub => sub.subName === value);
      const filtered = userSubsidaries?.filter(sub => sub.subsidary === value);
      const isAti = isAtiSubsidiary(value);
      const isMultiStatus =
        isAti ||
        selectedSubsidiaryObj?.parttimer_multi_status === true ||
        selectedSubsidiaryObj?.parttimer_multi_status === 'Yes';

      const pickedDate = formatDate(selectedAcsStatusDate) || getCurrentAvailableDate();
      if (isAti) {
        setAtiTrades([createBlankAtiTrade(pickedDate)]);
        setAtiError('');
      }

      if (filtered?.length > 0) {
        if (isMultiStatus) {
          setFormValues({
            ...initialFormState,
            subsidary: value,
            date: pickedDate,
            user_name: statusUpdates?.user_name || auth.currentUser?.displayName || '',
            user_id: auth.currentUser?.uid || '',
            selectedSubsidiaryObj,
            ACS: { ...initialFormState.ACS, whatsappId: '' },
          });
          setDisableInputs(false);
        } else {
          const currentStatus = restructureObject(filtered[0]);
          setFormValues({ ...currentStatus, tickets: [] });
          setDisableInputs(true);
        }
      } else {
        setDisableInputs(false);
        setFormValues({
          ...initialFormState,
          subsidary: value,
          date: pickedDate,
          user_name: statusUpdates?.user_name || auth.currentUser?.displayName || '',
          user_id: auth.currentUser?.uid || '',
          selectedSubsidiaryObj,
        });
      }

      const currentAvailableDate = getCurrentAvailableDate();
      const isSelectedDateCurrent = pickedDate === currentAvailableDate;
      const existingStatus = statusUpdates?.status_updates?.some(
        obj => obj.date === pickedDate && obj.subsidary === value
      );

      // ATI allows multiple trade submissions on the same day.
      if (
        !isMultiStatus &&
        statusUpdates?.status_updates &&
        isSelectedDateCurrent &&
        existingStatus
      ) {
        setShowEdit(true);
        setDisableInputs(true);
      } else {
        setShowEdit(false);
        setDisableInputs(false);
      }
      setFormValues(prev => ({ ...prev, selectedSubsidiaryObj }));
    }
  };

  const flattenObject = obj => {
    return Object.keys(obj).reduce((acc, key) => {
      if (typeof obj[key] === 'object' && obj[key] !== null && !Array.isArray(obj[key])) {
        return { ...acc, ...obj[key] };
      }
      acc[key] = obj[key];
      return acc;
    }, {});
  };

  const payload = values => {
    const { selectedSubsidiaryObj, ...rest } = values;
    return {
      ...rest,
      tickets: rest.leave
        ? []
        : (Array.isArray(rest.tickets) ? rest.tickets : []).map(t => ({
            id: t.id,
            key: t.key,
            title: t.title,
          })),
    };
  };

  const handleSubmit = async e => {
    e.preventDefault();

    if (!validateForm()) {
      setMsgVariant('danger');
      setMsgResponse('Please fix the validation errors before submitting.');
      return;
    }

    if (isAtiWork) {
      const tradeErr = validateAtiTrades(atiTrades);
      if (tradeErr) {
        setAtiError(tradeErr);
        setMsgVariant('danger');
        setMsgResponse(tradeErr);
        return;
      }
      setAtiError('');
    }

    setIsSubmitting(true);
    setMsgResponse(null);

    try {
      // Leave submission (single or multi-day)
      if (formValues.leave) {
        let dateArray = [];
        const startDateStr =
          typeof formValues.date === 'string' ? formValues.date : formatDate(formValues.date);
        const [startYear, startMonth, startDay] = startDateStr.split('-').map(Number);
        const startDate = new Date(startYear, startMonth - 1, startDay);

        if (formValues.endDate) {
          const endDateStr =
            typeof formValues.endDate === 'string'
              ? formValues.endDate
              : formatDate(formValues.endDate);
          const [endYear, endMonth, endDay] = endDateStr.split('-').map(Number);
          const endDate = new Date(endYear, endMonth - 1, endDay);
          const currentDate = new Date(startDate);
          while (currentDate <= endDate) {
            dateArray.push(new Date(currentDate));
            currentDate.setDate(currentDate.getDate() + 1);
          }
        } else {
          dateArray = [new Date(startDate)];
        }

        try {
          for (const date of dateArray) {
            const formattedDate = formatDate(date);
            const statusData = {
              ...payload(formValues),
              date: formattedDate,
            };
            await statusMutation.mutateAsync(statusData);
          }
          setMsgVariant('success');
          setMsgResponse(`Successfully submitted leave for ${dateArray.length} day(s).`);
          resetForm();
          await Promise.all([
            queryClient.invalidateQueries(['calendarData']),
            queryClient.invalidateQueries(['statusUpdates', auth.currentUser?.uid]),
          ]);
        } catch (error) {
          setMsgVariant('danger');
          setMsgResponse(error.message || 'An error occurred while submitting leave.');
        } finally {
          setIsSubmitting(false);
        }
        return;
      }

      // Single-day submission (enforce 1/day unless multi-status or ATI)
      const selectedSubsidiaryObj = formValues.selectedSubsidiaryObj;
      const isMultiStatus =
        isAtiWork ||
        selectedSubsidiaryObj?.parttimer_multi_status === true ||
        selectedSubsidiaryObj?.parttimer_multi_status === 'Yes';
      const currentStatuses = (statusUpdates?.status_updates || []).filter(
        s => s.subsidary === formValues.subsidary && s.date === formValues.date
      );

      if (isMultiStatus && !isAtiWork) {
        if (
          formValues.ACS?.whatsappId &&
          currentStatuses.some(s => s.whatsappId === formValues.ACS.whatsappId)
        ) {
          setMsgVariant('warning');
          setMsgResponse(
            'A status for this WhatsApp ID already exists for this subsidiary and date.'
          );
          return;
        }
      } else if (!isMultiStatus && currentStatuses.length > 0) {
        setMsgVariant('warning');
        setMsgResponse('You can only add one status for this subsidiary and date.');
        return;
      }

      // If ATI work: sync every trade to the Stocks Trade Journal under the user's alias
      let syncedAtiTrades = [];
      if (isAtiWork) {
        const uid = auth.currentUser?.uid;
        if (!uid) throw new Error('Sign in required to log ATI trades.');
        const me = await ensureMyAlias(uid);
        for (const t of atiTrades) {
          const cleanTrade = {
            market: t.market,
            ticker: String(t.ticker).trim().toUpperCase(),
            companyName: String(t.companyName || t.ticker).trim(),
            side: t.side,
            price: Number(t.price),
            quantity: Number(t.quantity),
            currency: String(t.currency || (t.market === 'US' ? 'USD' : 'INR')).toUpperCase(),
            tradeDate: t.tradeDate || formValues.date,
            sector: t.sector || 'Other',
            description: String(t.description || formValues.description || '').trim(),
            sourceUrl: cleanUrl(t.sourceUrl),
          };
          const tradeId = await createTrade(uid, me, cleanTrade);
          syncedAtiTrades.push({ ...cleanTrade, tradeId });
        }
      }

      const tradeSummaryText = isAtiWork ? formatAtiTradesSummary(syncedAtiTrades) : '';
      const finalDescription =
        isAtiWork && !formValues.description?.trim()
          ? tradeSummaryText
          : formValues.description.trim();

      const firstTrade = syncedAtiTrades[0] || null;
      const statusPayload = {
        ...formValues,
        description: finalDescription,
        ...(firstTrade
          ? {
              ATI: {
                account_name: fullName,
                stock_name: firstTrade.ticker,
                stock_quantity: firstTrade.quantity,
                stock_value: firstTrade.price,
                transaction_type: firstTrade.side,
                total_current_amount: firstTrade.price * firstTrade.quantity,
              },
            }
          : {}),
      };

      const postStatus = {
        ...flattenObject(payload(statusPayload)),
        ...(syncedAtiTrades.length ? { atiTrades: syncedAtiTrades } : {}),
      };

      try {
        const response = await statusMutation.mutateAsync(postStatus);
        setMsgVariant('success');
        setMsgResponse(
          syncedAtiTrades.length
            ? `Submitted ATI timesheet & synced ${syncedAtiTrades.length} trade${
                syncedAtiTrades.length === 1 ? '' : 's'
              } to the Stocks page.`
            : response.message
        );
        resetForm();
        await Promise.all([
          queryClient.invalidateQueries(['calendarData']),
          queryClient.invalidateQueries(['statusUpdates', auth.currentUser?.uid]),
        ]);
      } catch (error) {
        setMsgVariant('danger');
        setMsgResponse(error.message || 'An error occurred while submitting status.');
      }
    } catch (error) {
      setMsgVariant('danger');
      setMsgResponse(error.message || 'An error occurred while processing your request.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const myAtiTrades = statusUpdates?.ati_trades || [];

  return (
    <div>
      <div className="tsh-cutoff-strip">
        <div>
          <i className="bi bi-clock me-2" />
          <strong>Cutoff:</strong> Status updates for today ({formatDate(new Date())}) are open
          until <strong>{getLocalCutoffTimeDisplay(formatDate(new Date()))}</strong> (3:30 AM UTC /
          9:00 AM IST).
        </div>
        <span className="text-muted small">Timezone: {userTimezone}</span>
      </div>

      {msgResponse && (
        <div className={`alert alert-${msgVariant} py-2 mb-3`} role="alert">
          {msgResponse}
        </div>
      )}

      {showEdit && !isAtiWork && (
        <div className="alert alert-warning py-2 mb-3" role="alert">
          <strong>Status already submitted</strong> for <strong>{formValues.subsidary}</strong> on{' '}
          <strong>{formValues.date}</strong>. Use the edit icon in the table below to update it.
        </div>
      )}

      <div className="tsh-top-grid">
        <div className="tsh-card">
          <div className="mb-3">
            <h5 className="tsh-card-title mb-1">Daily Status &amp; Work Log</h5>
            <p className="tsh-card-sub mb-0">
              Select your subsidiary. Choosing <strong>ATI</strong> unlocks direct stock trade
              logging (India &amp; US) that syncs automatically to the Stocks page.
            </p>
          </div>

          <form onSubmit={handleSubmit}>
            <Grid container spacing={2}>
              <Grid item xs={12} sm={6}>
                <TextField
                  fullWidth
                  size="small"
                  label="Employee Name"
                  name="user_name"
                  value={formValues.user_name}
                  onChange={handleChange}
                  disabled
                  variant="outlined"
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <FormControl fullWidth size="small" error={!!fieldErrors.subsidary}>
                  <InputLabel>Subsidiary</InputLabel>
                  <Select
                    label="Subsidiary"
                    name="subsidary"
                    value={formValues.subsidary}
                    onChange={handleChange}
                    disabled={isSubsidiariesLoading}
                  >
                    {availableSubsidiaries.map(sub => (
                      <MenuItem
                        key={sub.id || sub.subsidiaryName || sub.subName}
                        value={sub.subName}
                      >
                        {sub.subName}
                      </MenuItem>
                    ))}
                  </Select>
                  {fieldErrors.subsidary && (
                    <FormHelperText>{fieldErrors.subsidary}</FormHelperText>
                  )}
                </FormControl>
              </Grid>

              <Grid item xs={12} sm={formValues.leave ? 4 : 6}>
                <TextField
                  fullWidth
                  size="small"
                  label={formValues.leave ? 'Start Date' : 'Date'}
                  type="date"
                  name="date"
                  value={formValues.date}
                  onChange={handleChange}
                  disabled={disableInputs}
                  InputLabelProps={{ shrink: true }}
                  variant="outlined"
                  inputProps={{ min: getCurrentAvailableDate() }}
                  error={!!fieldErrors.date}
                  helperText={
                    fieldErrors.date || (formValues.leave ? 'First day of your leave' : '')
                  }
                />
              </Grid>

              {formValues.leave && (
                <Grid item xs={12} sm={4}>
                  <TextField
                    fullWidth
                    size="small"
                    label="End Date (Optional)"
                    type="date"
                    name="endDate"
                    value={formValues.endDate}
                    onChange={handleChange}
                    disabled={disableInputs}
                    InputLabelProps={{ shrink: true }}
                    variant="outlined"
                    inputProps={{ min: formValues.date || getCurrentAvailableDate() }}
                    error={!!fieldErrors.endDate}
                    helperText={
                      fieldErrors.endDate || 'Leave empty for single day, or pick last day'
                    }
                  />
                </Grid>
              )}

              <Grid item xs={12} sm={formValues.leave ? 4 : 6}>
                <TextField
                  select
                  fullWidth
                  size="small"
                  label="Leave"
                  name="leave"
                  value={formValues.leave}
                  onChange={handleChange}
                  variant="outlined"
                >
                  <MenuItem value={true}>Yes</MenuItem>
                  <MenuItem value={false}>No</MenuItem>
                </TextField>
              </Grid>

              {isAtiWork && (
                <Grid item xs={12}>
                  <AtiTradeSection
                    trades={atiTrades}
                    onChange={next => {
                      setAtiTrades(next);
                      if (atiError) setAtiError('');
                    }}
                    companies={dbCompanies}
                    defaultDate={formValues.date || getCurrentAvailableDate()}
                    error={atiError}
                  />
                </Grid>
              )}

              {!formValues.leave && (
                <Grid item xs={12}>
                  <Autocomplete
                    multiple
                    size="small"
                    options={myTickets || []}
                    loading={myTickets === null && !ticketsError}
                    value={pickedTickets}
                    onChange={(_, value) => {
                      setFormValues(prev => ({ ...prev, tickets: value }));
                      if (fieldErrors.tickets) {
                        setFieldErrors(prev => ({ ...prev, tickets: undefined }));
                      }
                    }}
                    isOptionEqualToValue={(a, b) => a.id === b.id}
                    getOptionLabel={t => `${t.key} · ${t.title}`}
                    renderOption={(props, t) => (
                      <li {...props} key={t.id}>
                        <strong className="me-2">{t.key}</strong>
                        <span className="flex-grow-1">{t.title}</span>
                        <span className="text-muted small ms-2">
                          {STAGES.find(s => s.id === t.status)?.label || t.status}
                        </span>
                      </li>
                    )}
                    renderTags={(value, getTagProps) =>
                      value.map((t, index) => (
                        <Chip
                          {...getTagProps({ index })}
                          key={t.id}
                          size="small"
                          label={`${t.key} · ${t.title}`}
                        />
                      ))
                    }
                    noOptionsText="No tickets are assigned to you"
                    renderInput={params => (
                      <TextField
                        {...params}
                        label={
                          isAtiWork ? 'Tickets worked on (optional for ATI)' : 'Tickets worked on *'
                        }
                        placeholder={pickedTickets.length ? '' : 'Pick the tickets you worked on'}
                        error={!!fieldErrors.tickets || (!isAtiWork && !!ticketsError)}
                        helperText={
                          fieldErrors.tickets ||
                          (isAtiWork
                            ? 'Optional for ATI trade logs.'
                            : ticketsError
                              ? `Couldn't load your tickets (${ticketsError}).`
                              : myTickets && myTickets.length === 0
                                ? 'No tickets are assigned to you. Ask your lead to assign your work on the Jira board before submitting.'
                                : 'Required — tickets assigned to you that are open or finished in the last 7 days.')
                        }
                      />
                    )}
                  />
                </Grid>
              )}

              <Grid item xs={12}>
                <TextField
                  fullWidth
                  size="small"
                  label={
                    isAtiWork
                      ? 'Summary / Notes (optional — auto-filled from trades)'
                      : 'Description'
                  }
                  name="description"
                  value={formValues.description}
                  onChange={handleChange}
                  multiline
                  rows={isAtiWork ? 2 : 4}
                  variant="outlined"
                  error={!!fieldErrors.description}
                  helperText={fieldErrors.description}
                  placeholder={
                    formValues.leave
                      ? 'Please provide a reason for your leave (required)…'
                      : isAtiWork
                        ? 'Optional extra notes (leave blank to auto-summarize your trades)…'
                        : 'Describe what you worked on today (required)…'
                  }
                />
              </Grid>
            </Grid>

            <div className="d-flex justify-content-end gap-2 mt-3">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!canSubmit() || (showEdit && !isAtiWork)}
              >
                {isSubmitting
                  ? 'Submitting…'
                  : isAtiWork
                    ? `Submit ATI Trades (${atiTrades.length}) & Sync to Stocks`
                    : 'Submit Status'}
              </button>
            </div>
          </form>
        </div>

        <div className="tsh-card">
          <div className="mb-2">
            <h5 className="tsh-card-title mb-1">Attendance Calendar</h5>
            <p className="tsh-card-sub mb-0">Click a date to view or file status.</p>
          </div>
          {formattedData && (
            <StatusCalendar
              data={formattedData}
              empName={empName}
              selectedDate={calendarSelectedDate}
              onDateChange={setCalendarSelectedDate}
            />
          )}
        </div>
      </div>

      {myAtiTrades.length > 0 && (
        <AtiPayoutSummary
          trades={myAtiTrades}
          livePrices={livePrices}
          title={`My ATI Trading P&L & Payout${fullName ? ` · ${fullName}` : ''}`}
        />
      )}

      <div className="tsh-card">
        <div className="mb-3">
          <h5 className="tsh-card-title mb-1">My Submitted Timesheets</h5>
          <p className="tsh-card-sub mb-0">
            History of your daily statuses, Jira tickets, and ATI trade logs.
          </p>
        </div>
        <StatusTable
          statusUpdates={statusUpdates?.status_updates || []}
          isUpdateAllowed={isUpdateAllowed}
          userTimezone={userTimezone}
          updateMutation={updateMutation}
          subsidaryOptions={activeSubsidiaries.map(sub => sub.subName)}
        />
      </div>
    </div>
  );
};

export default DailyStatus;
