/**
 * Automated Balances to Clear calculation for the Transactions page.
 *
 * Combines:
 *   1. Timesheet earned payouts:
 *      - ACS job applications (direct & easy apply counts × cascading rates)
 *      - ATI stock trading (REALIZED P&L only from closed Buy/Sell trades logged
 *        in Timesheet — never watchlist stocks or unrealized paper gains — ×
 *        post-tax payout rate)
 *   2. Paid Transactions:
 *      - Active (non-voided) `debit` transactions matched by `employee_uid`
 *        (when recorded via "Pay Now") OR fallback matched by normalized
 *        `receiver_name` (so existing manual payments count automatically).
 *
 * Defaults to all-time cumulative balances, with optional `fromDate` / `toDate`
 * filtering (`YYYY-MM-DD`).
 */
import { computeAtiSummary, extractAtiTradesFromStatuses } from '../stocks/atiPayout';
import { computeAcsSummary, extractAcsLogsFromStatuses } from '../timesheet/acsPayout';
import { resolveAtiRates } from '../timesheet/payoutRates';

const r2 = v => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);

/** Normalize a person's name for case/whitespace-insensitive matching. */
export function normalizePersonName(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/** Extract 'YYYY-MM-DD' from a transaction datetime string/Date. */
export function txDateYmd(tx) {
  const raw = tx?.transaction_datetime || tx?.date || '';
  if (!raw) return '';
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const inDateRange = (ymd, fromDate, toDate) => {
  if (!ymd) return !fromDate && !toDate;
  if (fromDate && ymd < fromDate) return false;
  if (toDate && ymd > toDate) return false;
  return true;
};

/**
 * Compute per-(employee, currency) earned, paid, and balance-to-clear rows.
 *
 * Returns `{ rows, totalsByCurrency }`:
 *   - `rows`: sorted with highest `balanceDue` first, then alphabetically by name.
 *   - `totalsByCurrency`: `{ INR: { earned, paid, balanceDue, pendingCount }, ... }`.
 */
export function computeEmployeeBalances({
  statuses = [],
  transactions = [],
  rateConfig = null,
  fromDate = '',
  toDate = '',
} = {}) {
  const filteredStatuses = (statuses || []).filter(s =>
    inDateRange(String(s?.date || '').slice(0, 10), fromDate, toDate)
  );

  // Map keyed by `${personKey}::${currency}`
  const bucketMap = new Map();
  const ensureBucket = (uid, name, currency) => {
    const cur = String(currency || 'INR').toUpperCase();
    const personKey = uid || normalizePersonName(name) || 'unknown';
    const key = `${personKey}::${cur}`;
    let bucket = bucketMap.get(key);
    if (!bucket) {
      bucket = {
        key,
        uid: uid || '',
        name: String(name || 'Unknown').trim() || 'Unknown',
        normName: normalizePersonName(name),
        currency: cur,
        subsidiaries: new Set(),
        acs: null,
        ati: null,
        paidTransactions: [],
      };
      bucketMap.set(key, bucket);
    } else if ((!bucket.name || bucket.name === 'Unknown') && name) {
      bucket.name = String(name).trim();
      bucket.normName = normalizePersonName(name);
    }
    return bucket;
  };

  // 1. ACS job-application payouts
  const acsLogs = extractAcsLogsFromStatuses(filteredStatuses);
  const acsSummary = computeAcsSummary(acsLogs, rateConfig);
  acsSummary.byEmployee.forEach(emp => {
    const bucket = ensureBucket(emp.uid, emp.name, emp.currency || 'INR');
    bucket.subsidiaries.add('ACS');
    bucket.acs = {
      directCount: emp.directCount,
      easyApplyCount: emp.easyApplyCount,
      directPayout: emp.directPayout,
      easyApplyPayout: emp.easyApplyPayout,
      totalPayout: emp.totalPayout,
      students: emp.students,
      baseRates: emp.baseRates,
      hasCustomRate: emp.hasCustomRate,
    };
  });

  // 2. ATI trading payouts — REALIZED P&L ONLY (closed Buy/Sell trades logged in Timesheet)
  const atiTrades = extractAtiTradesFromStatuses(filteredStatuses);
  const atiByUid = new Map();
  atiTrades.forEach(t => {
    const pKey = t.uid || normalizePersonName(t.employeeName) || 'unknown';
    const entry = atiByUid.get(pKey) || {
      uid: t.uid || '',
      name: t.employeeName || 'Unknown',
      trades: [],
    };
    entry.trades.push(t);
    atiByUid.set(pKey, entry);
  });

  atiByUid.forEach(entry => {
    const rates = resolveAtiRates(rateConfig, entry.uid);
    // Pass livePrices = null so only closed/realized trades enter the calculation
    const summaries = computeAtiSummary(
      entry.trades,
      null,
      {},
      {
        taxRate: rates.taxRate,
        payoutRate: rates.payoutRate,
      }
    );
    summaries.forEach(s => {
      const bucket = ensureBucket(entry.uid, entry.name, s.currency);
      bucket.subsidiaries.add('ATI');
      const closedPositions = (s.positions || []).filter(p => p.realizedPnl !== 0);
      bucket.ati = {
        tradeCount: s.tradeCount,
        buyCount: s.buyCount,
        sellCount: s.sellCount,
        realizedProfit: s.realized.grossProfit,
        tax: s.realized.tax,
        afterTaxProfit: s.realized.afterTaxProfit,
        payout: s.realized.payout,
        positions: closedPositions,
        allPositions: s.positions || [],
        rates,
      };
    });
  });

  // 3. Match active (non-voided) debit transactions to employee buckets
  const activeDebits = (transactions || [])
    .filter(
      tx =>
        tx &&
        !tx.deleted &&
        String(tx.transaction_type || '').toLowerCase() === 'debit' &&
        inDateRange(txDateYmd(tx), fromDate, toDate)
    )
    .sort((a, b) => new Date(b.transaction_datetime || 0) - new Date(a.transaction_datetime || 0));

  const buckets = [...bucketMap.values()];
  activeDebits.forEach(tx => {
    const txCur = String(tx.currency || 'INR').toUpperCase();
    const txUid = String(tx.employee_uid || '').trim();
    const txReceiverNorm = normalizePersonName(tx.receiver_name);
    const amount = Number(tx.debited_amount || tx.amount || 0);
    if (!(amount > 0)) return;

    // Primary: exact employee_uid match; Fallback: normalized receiver_name match
    const match =
      (txUid && buckets.find(b => b.currency === txCur && b.uid && b.uid === txUid)) ||
      (txReceiverNorm &&
        buckets.find(b => b.currency === txCur && b.normName && b.normName === txReceiverNorm));

    if (match) {
      match.paidTransactions.push({
        id: tx.id || '',
        date: txDateYmd(tx),
        datetime: tx.transaction_datetime || '',
        amount: r2(amount),
        currency: txCur,
        subsidiary: tx.subsidiary || '',
        paymentType: tx.payment_type || '',
        description: tx.description || '',
        senderName: tx.sender_name || '',
        receiverName: tx.receiver_name || '',
        matchedBy: txUid && match.uid === txUid ? 'uid' : 'name',
      });
    }
  });

  // 4. Finalize totals per row and per currency
  const totalsByCurrency = {};
  const rows = buckets
    .map(b => {
      const acsEarned = b.acs ? b.acs.totalPayout : 0;
      const atiEarned = b.ati ? b.ati.payout : 0;
      const totalEarned = r2(acsEarned + atiEarned);
      const totalPaid = r2(b.paidTransactions.reduce((s, t) => s + t.amount, 0));
      const balanceDue = r2(Math.max(0, totalEarned - totalPaid));
      const overpaid = r2(Math.max(0, totalPaid - totalEarned));

      if (!totalsByCurrency[b.currency]) {
        totalsByCurrency[b.currency] = {
          currency: b.currency,
          earned: 0,
          paid: 0,
          balanceDue: 0,
          pendingCount: 0,
        };
      }
      totalsByCurrency[b.currency].earned = r2(totalsByCurrency[b.currency].earned + totalEarned);
      totalsByCurrency[b.currency].paid = r2(totalsByCurrency[b.currency].paid + totalPaid);
      totalsByCurrency[b.currency].balanceDue = r2(
        totalsByCurrency[b.currency].balanceDue + balanceDue
      );
      if (balanceDue > 0) totalsByCurrency[b.currency].pendingCount += 1;

      return {
        key: b.key,
        uid: b.uid,
        name: b.name,
        currency: b.currency,
        subsidiaries: [...b.subsidiaries].sort(),
        acs: b.acs,
        ati: b.ati,
        acsEarned: r2(acsEarned),
        atiEarned: r2(atiEarned),
        totalEarned,
        totalPaid,
        balanceDue,
        overpaid,
        paidTransactions: b.paidTransactions,
      };
    })
    .filter(r => r.totalEarned > 0 || r.totalPaid > 0 || r.acs || r.ati)
    .sort((a, b) => b.balanceDue - a.balanceDue || a.name.localeCompare(b.name));

  return { rows, totalsByCurrency };
}
