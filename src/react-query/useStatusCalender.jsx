import { useQuery } from 'react-query';
import connector from '../services/connector';
import { formatAtiTradesSummary } from '../services/stocks/atiPayout';
import { extractAcsLogsFromStatuses, formatAcsAppsSummary } from '../services/timesheet/acsPayout';

/**
 * Rows from Firestore can carry values the status views can't render as text:
 * Timestamps (createdAt/updatedAt), tickets worked on, ATI trades, and ACS
 * job applications. Drop timestamps and raw arrays, showing readable summaries
 * for StatusTable.
 */
const normalizeRow = ({ createdAt, updatedAt, tickets, atiTrades, acsApplications, ...row }) => ({
  ...row,
  ...(Array.isArray(tickets) && tickets.length
    ? { tickets: tickets.map(t => `${t.key} · ${t.title}`).join(', ') }
    : {}),
  ...(Array.isArray(atiTrades) && atiTrades.length
    ? { trades: formatAtiTradesSummary(atiTrades) }
    : {}),
  ...(Array.isArray(acsApplications) && acsApplications.length
    ? { applications: formatAcsAppsSummary(acsApplications) }
    : {}),
});

// Migrated to the connector. Django: GET /get_status_by_id/:id returns
// { user_name, status_updates: [...] }. Firebase: where('user_id','==',id) on
// `Status_updates` returns the rows themselves — wrapped here into the same
// shape, which every consumer reads.
export const useStatusCalendar = firebaseId => {
  return useQuery(
    ['calendarData', firebaseId],
    async () => {
      const data = await connector.byField('statusUpdates', 'user_id', firebaseId);
      if (!Array.isArray(data)) return data;
      const rows = data.map(normalizeRow);
      const atiTrades = [];
      data.forEach(d => {
        if (Array.isArray(d.atiTrades)) {
          d.atiTrades.forEach(t => {
            atiTrades.push({ ...t, tradeDate: t.tradeDate || d.date || '' });
          });
        }
      });
      const acsApplications = extractAcsLogsFromStatuses(data);
      return {
        user_name: rows.find(r => r.user_name)?.user_name || '',
        status_updates: rows,
        raw_statuses: data,
        ati_trades: atiTrades,
        acs_applications: acsApplications,
      };
    },
    {
      enabled: !!firebaseId, // API will only be called if firebaseId is truthy
    }
  );
};
