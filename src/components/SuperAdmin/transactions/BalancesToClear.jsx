import React, { useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { computeEmployeeBalances } from 'src/services/transactions/payoutBalances';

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

const initials = name =>
  String(name || '?')
    .trim()
    .split(/\s+/)
    .map(w => w[0] || '')
    .join('')
    .slice(0, 2)
    .toUpperCase() || '?';

/**
 * Balances to Clear — rendered directly below the Transactions table.
 *
 * Shows concise main summary rows (one per employee & currency). Clicking any
 * row opens a slide-over detail drawer listing the person's earned/pending
 * breakdown (ACS job applications by student & ATI Realized P&L trades) and
 * every matching paid transaction, plus a one-click "Pay Now" button that
 * pre-fills TransactionModal.
 */
export default function BalancesToClear({
  statuses = [],
  transactions = [],
  rateConfig = null,
  loading = false,
  error = '',
  onPayNow,
}) {
  const [statusFilter, setStatusFilter] = useState('pending'); // 'pending' | 'all'
  const [subFilter, setSubFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [showDateFilter, setShowDateFilter] = useState(false);
  const [activeKey, setActiveKey] = useState('');

  const { rows } = useMemo(
    () =>
      computeEmployeeBalances({
        statuses,
        transactions,
        rateConfig,
        fromDate,
        toDate,
      }),
    [statuses, transactions, rateConfig, fromDate, toDate]
  );

  const visibleRows = useMemo(
    () =>
      rows.filter(r => {
        if (statusFilter === 'pending' && r.balanceDue <= 0) return false;
        if (subFilter && !r.subsidiaries.includes(subFilter)) return false;
        return true;
      }),
    [rows, statusFilter, subFilter]
  );

  const activeRow = useMemo(() => rows.find(r => r.key === activeKey) || null, [rows, activeKey]);

  const triggerPay = row => {
    if (!onPayNow || !row) return;
    const primarySub = row.subsidiaries[0] || 'ACS';
    onPayNow({
      employee_uid: row.uid || '',
      receiver_name: row.name,
      sender_name: 'Anddhen Group',
      subsidiary: primarySub,
      currency: row.currency || 'INR',
      amount: row.balanceDue > 0 ? row.balanceDue : '',
      transaction_type: 'debit',
      payment_type: row.currency === 'USD' ? 'Zelle' : 'UPI',
      description: `${row.subsidiaries.join('/')} timesheet payout — ${row.name}`,
    });
  };

  return (
    <section className="txl-card txl-bal-section" aria-label="Balances to Clear">
      <div className="txl-card-head">
        <div>
          <div className="d-flex align-items-center gap-2 flex-wrap">
            <h2 className="txl-section-title mb-0">Balances to Clear</h2>
            <span className="txl-chip accent">Auto-calculated from Timesheets</span>
          </div>
          <p className="txl-section-sub mb-0">
            Cumulative ACS job-application earnings and ATI realized P&amp;L payouts minus paid
            transactions. Click any row for pending &amp; paid details.
          </p>
        </div>

        <div className="d-flex flex-wrap align-items-center gap-2">
          <div className="txl-seg" role="tablist" aria-label="Balance status filter">
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'pending'}
              className={`txl-seg-btn ${statusFilter === 'pending' ? 'active' : ''}`}
              onClick={() => setStatusFilter('pending')}
            >
              Pending Only
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={statusFilter === 'all'}
              className={`txl-seg-btn ${statusFilter === 'all' ? 'active' : ''}`}
              onClick={() => setStatusFilter('all')}
            >
              All People ({rows.length})
            </button>
          </div>

          <select
            className="form-select form-select-sm txl-select"
            value={subFilter}
            onChange={e => setSubFilter(e.target.value)}
            aria-label="Filter balances by subsidiary"
          >
            <option value="">All Subsidiaries</option>
            <option value="ACS">ACS only</option>
            <option value="ATI">ATI only</option>
          </select>

          <button
            type="button"
            className={`txl-btn txl-btn-ghost btn-xs ${showDateFilter || fromDate || toDate ? 'active' : ''}`}
            onClick={() => setShowDateFilter(v => !v)}
          >
            <i className="bi bi-calendar3 me-1" />
            {fromDate || toDate ? `${fromDate || '…'} → ${toDate || '…'}` : 'All Time'}
          </button>
        </div>
      </div>

      {showDateFilter && (
        <div className="txl-subfilters">
          <label className="txl-inline-field">
            From
            <input
              type="date"
              className="form-control form-control-sm"
              value={fromDate}
              max={toDate || undefined}
              onChange={e => setFromDate(e.target.value)}
            />
          </label>
          <label className="txl-inline-field">
            To
            <input
              type="date"
              className="form-control form-control-sm"
              value={toDate}
              min={fromDate || undefined}
              onChange={e => setToDate(e.target.value)}
            />
          </label>
          {(fromDate || toDate) && (
            <button
              type="button"
              className="txl-btn txl-btn-ghost btn-xs"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
            >
              Reset to All Time
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="alert alert-warning m-3 py-2 small" role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <div className="p-4 text-center text-muted small">
          Calculating balances from timesheets…
        </div>
      ) : visibleRows.length === 0 ? (
        <div className="p-4 text-center text-muted small">
          {statusFilter === 'pending' && rows.length > 0
            ? 'All balances are cleared! Switch to "All People" to view settled history.'
            : 'No timesheet payout records found for the selected filter.'}
        </div>
      ) : (
        <div className="txl-table-scroll">
          <table className="table align-middle mb-0 txl-table">
            <thead>
              <tr>
                <th>Part-Timer / Employee</th>
                <th>Subsidiaries</th>
                <th className="text-end">Total Earned</th>
                <th className="text-end">Paid So Far</th>
                <th className="text-end">Balance to Clear</th>
                <th>Status</th>
                <th className="text-end">Action</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map(row => {
                const isCleared = row.balanceDue <= 0;
                return (
                  <tr
                    key={row.key}
                    className="txl-bal-row"
                    onClick={() => setActiveKey(row.key)}
                    onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && setActiveKey(row.key)}
                    tabIndex={0}
                    role="button"
                    aria-label={`View pending and paid details for ${row.name}`}
                  >
                    <td>
                      <div className="d-flex align-items-center gap-2">
                        <span className="txl-avatar">{initials(row.name)}</span>
                        <div>
                          <div className="fw-semibold text-dark">{row.name}</div>
                          <div className="txl-meta">{row.currency} · Click for breakdown</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="d-flex gap-1 flex-wrap">
                        {row.subsidiaries.map(s => (
                          <span key={s} className="txl-chip accent">
                            {s}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="text-end tabular-nums fw-medium">
                      {fmtMoney(row.totalEarned, row.currency)}
                    </td>
                    <td className="text-end tabular-nums text-muted">
                      {fmtMoney(row.totalPaid, row.currency)}
                    </td>
                    <td
                      className={`text-end tabular-nums fw-bold ${
                        isCleared ? 'text-success' : 'text-dark'
                      }`}
                    >
                      {fmtMoney(row.balanceDue, row.currency)}
                    </td>
                    <td>
                      {isCleared ? (
                        <span className="txl-status cleared">Cleared</span>
                      ) : (
                        <span className="txl-status pending">Pending</span>
                      )}
                    </td>
                    <td className="text-end text-nowrap">
                      {isCleared ? (
                        <button
                          type="button"
                          className="txl-btn txl-btn-ghost btn-xs"
                          onClick={e => {
                            e.stopPropagation();
                            setActiveKey(row.key);
                          }}
                        >
                          View Details
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="txl-btn txl-btn-primary btn-xs"
                          onClick={e => {
                            e.stopPropagation();
                            triggerPay(row);
                          }}
                        >
                          Pay Now
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Slide-over Detail Drawer for Clicked Person */}
      {activeRow && (
        <div
          className="txl-drawer-backdrop"
          onClick={e => {
            if (e.target === e.currentTarget) setActiveKey('');
          }}
          role="dialog"
          aria-modal="true"
          aria-label={`Payout details for ${activeRow.name}`}
        >
          <div className="txl-drawer">
            <div className="txl-drawer-head">
              <div className="d-flex align-items-center gap-3">
                <span className="txl-avatar lg">{initials(activeRow.name)}</span>
                <div>
                  <h3 className="h6 fw-bold mb-0">{activeRow.name}</h3>
                  <div className="txl-meta">
                    {activeRow.subsidiaries.join(' & ')} · {activeRow.currency}
                    {fromDate || toDate
                      ? ` · ${fromDate || 'Start'} to ${toDate || 'Today'}`
                      : ' · All time'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="btn-close"
                aria-label="Close details"
                onClick={() => setActiveKey('')}
              />
            </div>

            <div className="txl-drawer-body">
              <div className="txl-drawer-kpis">
                <div className="txl-mini-kpi">
                  <span className="txl-mini-label">Total Earned</span>
                  <span className="txl-mini-val tabular-nums">
                    {fmtMoney(activeRow.totalEarned, activeRow.currency)}
                  </span>
                </div>
                <div className="txl-mini-kpi">
                  <span className="txl-mini-label">Paid So Far</span>
                  <span className="txl-mini-val tabular-nums text-success">
                    {fmtMoney(activeRow.totalPaid, activeRow.currency)}
                  </span>
                </div>
                <div className="txl-mini-kpi highlight">
                  <span className="txl-mini-label">Pending Balance</span>
                  <span className="txl-mini-val tabular-nums">
                    {fmtMoney(activeRow.balanceDue, activeRow.currency)}
                  </span>
                </div>
              </div>

              {/* Earned / Pending Breakdown */}
              <div className="txl-drawer-block">
                <div className="txl-drawer-block-title">Pending / Earned Breakdown</div>

                {activeRow.acs && (
                  <div className="txl-detail-box mb-3">
                    <div className="txl-detail-box-head">
                      <span>
                        <i className="bi bi-briefcase me-1 text-primary" />
                        ACS · Job Applications ({activeRow.acs.directCount} direct,{' '}
                        {activeRow.acs.easyApplyCount} easy)
                      </span>
                      <strong className="tabular-nums">
                        {fmtMoney(activeRow.acs.totalPayout, activeRow.currency)}
                      </strong>
                    </div>
                    <div className="table-responsive">
                      <table className="table table-sm mb-0 txl-mini-table">
                        <thead>
                          <tr>
                            <th>Student</th>
                            <th className="text-end">Direct</th>
                            <th className="text-end">Easy</th>
                            <th className="text-end">Rates</th>
                            <th className="text-end">Earned</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(activeRow.acs.students || []).map(st => (
                            <tr key={st.studentKey}>
                              <td>
                                <div className="fw-semibold">{st.studentName}</div>
                                {st.whatsappGroup && (
                                  <div className="txl-meta">{st.whatsappGroup}</div>
                                )}
                              </td>
                              <td className="text-end tabular-nums">{st.directCount}</td>
                              <td className="text-end tabular-nums">{st.easyApplyCount}</td>
                              <td className="text-end tabular-nums text-muted">
                                ₹{st.directRate}/₹{st.easyApplyRate}
                              </td>
                              <td className="text-end tabular-nums fw-semibold">
                                {fmtMoney(st.totalPayout, activeRow.currency)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {activeRow.ati && (
                  <div className="txl-detail-box">
                    <div className="txl-detail-box-head">
                      <span>
                        <i className="bi bi-graph-up-arrow me-1 text-primary" />
                        ATI · Realized P&amp;L Only ({activeRow.ati.rates.payoutRatePct}% after{' '}
                        {activeRow.ati.rates.taxRatePct}% tax)
                      </span>
                      <strong className="tabular-nums">
                        {fmtMoney(activeRow.ati.payout, activeRow.currency)}
                      </strong>
                    </div>
                    <div className="p-3">
                      <div className="row g-2 mb-2">
                        <div className="col-4">
                          <div className="txl-meta">Realized P&amp;L</div>
                          <div
                            className={`fw-bold small tabular-nums ${
                              activeRow.ati.realizedProfit > 0
                                ? 'text-success'
                                : activeRow.ati.realizedProfit < 0
                                  ? 'text-danger'
                                  : ''
                            }`}
                          >
                            {fmtMoney(activeRow.ati.realizedProfit, activeRow.currency, true)}
                          </div>
                        </div>
                        <div className="col-4">
                          <div className="txl-meta">{activeRow.ati.rates.taxRatePct}% Tax</div>
                          <div className="fw-bold small tabular-nums">
                            {fmtMoney(activeRow.ati.tax, activeRow.currency)}
                          </div>
                        </div>
                        <div className="col-4">
                          <div className="txl-meta">After-Tax Profit</div>
                          <div className="fw-bold small tabular-nums">
                            {fmtMoney(activeRow.ati.afterTaxProfit, activeRow.currency)}
                          </div>
                        </div>
                      </div>

                      {activeRow.ati.positions.length > 0 ? (
                        <div className="border-top pt-2 mt-2">
                          {activeRow.ati.positions.map(pos => (
                            <div
                              key={`${pos.market}:${pos.ticker}`}
                              className="d-flex justify-content-between align-items-center py-1 small"
                            >
                              <div>
                                <strong className="me-2">{pos.ticker}</strong>
                                <span className="text-muted">{pos.companyName}</span>
                              </div>
                              <span
                                className={`tabular-nums fw-semibold ${
                                  pos.realizedPnl > 0 ? 'text-success' : 'text-danger'
                                }`}
                              >
                                {fmtMoney(pos.realizedPnl, activeRow.currency, true)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="txl-meta pt-1">
                          No closed trades with realized P&amp;L yet (open holdings &amp; watchlist
                          stocks are excluded).
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Paid Transactions History */}
              <div className="txl-drawer-block">
                <div className="txl-drawer-block-title">
                  Paid History ({activeRow.paidTransactions.length})
                </div>
                <div className="txl-detail-box">
                  {activeRow.paidTransactions.length === 0 ? (
                    <div className="p-3 text-muted small">
                      No debit payments recorded yet for {activeRow.name}.
                    </div>
                  ) : (
                    <div className="txl-paid-list">
                      {activeRow.paidTransactions.map((tx, idx) => (
                        <div key={tx.id || `${tx.date}-${idx}`} className="txl-paid-item">
                          <div className="min-w-0">
                            <div className="fw-semibold small">
                              {tx.date || '—'} · {tx.subsidiary || 'General'}
                              {tx.paymentType ? ` (${tx.paymentType})` : ''}
                            </div>
                            <div className="txl-meta text-truncate">
                              {tx.description || 'No description'}
                            </div>
                          </div>
                          <div className="fw-bold small tabular-nums text-nowrap">
                            {fmtMoney(tx.amount, tx.currency)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="txl-drawer-foot">
              <button
                type="button"
                className="txl-btn txl-btn-ghost"
                onClick={() => setActiveKey('')}
              >
                Close
              </button>
              {activeRow.balanceDue > 0 ? (
                <button
                  type="button"
                  className="txl-btn txl-btn-primary"
                  onClick={() => triggerPay(activeRow)}
                >
                  <i className="bi bi-cash-coin me-1" />
                  Record Payment ({fmtMoney(activeRow.balanceDue, activeRow.currency)})
                </button>
              ) : (
                <span className="small fw-semibold text-success">
                  <i className="bi bi-check-circle-fill me-1" />
                  All balances cleared
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

BalancesToClear.propTypes = {
  statuses: PropTypes.arrayOf(PropTypes.object),
  transactions: PropTypes.arrayOf(PropTypes.object),
  rateConfig: PropTypes.object,
  loading: PropTypes.bool,
  error: PropTypes.string,
  onPayNow: PropTypes.func,
};
