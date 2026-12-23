import React, { useMemo, useState } from 'react';
import PropTypes from 'prop-types';
import { computeAcsSummary } from 'src/services/timesheet/acsPayout';

const fmtInr = val =>
  `₹${(Number(val) || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const SOURCE_BADGE = {
  default: 'Default',
  'student-default': 'Student rate',
  parttimer: 'Custom',
  'parttimer-student': 'Custom (Student)',
};

/**
 * Displays ACS job application totals, direct vs. easy apply earnings,
 * Paid / Balance Due, and an expandable per-student breakdown table.
 */
export default function AcsPayoutSummary({
  logs,
  rateConfig = null,
  paidAmount = 0,
  title = 'ACS Job Applications Payout',
}) {
  const [expanded, setExpanded] = useState(false);

  const summary = useMemo(
    () => computeAcsSummary(logs, rateConfig, paidAmount),
    [logs, rateConfig, paidAmount]
  );

  if (!logs || logs.length === 0) return null;

  return (
    <div className="tsh-card">
      <div className="tsh-card-head">
        <div>
          <h5 className="tsh-card-title mb-1">
            <i className="bi bi-briefcase-fill me-2 text-indigo" />
            {title}
          </h5>
          <p className="tsh-card-sub mb-0">
            Calculated from your logged ACS direct &amp; easy apply counts using your active rate
            plan. Paid deductions will sync automatically once linked to Transactions.
          </p>
        </div>
        <button
          type="button"
          className="tsh-btn tsh-btn-ghost"
          onClick={() => setExpanded(v => !v)}
        >
          {expanded ? 'Hide students' : `By student (${summary.byStudent.length})`}
        </button>
      </div>

      <div className="ati-metrics-grid">
        <div className="ati-metric">
          <span className="ati-metric-label">Direct Applications</span>
          <span className="ati-metric-val">{summary.directCount.toLocaleString()}</span>
          <span className="ati-metric-hint">{fmtInr(summary.directPayout)} earned</span>
        </div>

        <div className="ati-metric">
          <span className="ati-metric-label">Easy Apply Jobs</span>
          <span className="ati-metric-val">{summary.easyApplyCount.toLocaleString()}</span>
          <span className="ati-metric-hint">{fmtInr(summary.easyApplyPayout)} earned</span>
        </div>

        <div className="ati-metric">
          <span className="ati-metric-label">Total Applications</span>
          <span className="ati-metric-val">{summary.totalApplications.toLocaleString()}</span>
          <span className="ati-metric-hint">
            Across {summary.byStudent.length} student{summary.byStudent.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="ati-metric highlight">
          <span className="ati-metric-label">Total Payout</span>
          <span className="ati-metric-val">{fmtInr(summary.totalPayout)}</span>
          <span className="ati-metric-hint">Direct + Easy apply earnings</span>
        </div>

        <div className="ati-metric">
          <span className="ati-metric-label">Paid / Balance Due</span>
          <span className="ati-metric-val">{fmtInr(summary.balanceDue)}</span>
          <span className="ati-metric-hint">Paid so far: {fmtInr(summary.paid)}</span>
        </div>
      </div>

      {expanded && summary.byStudent.length > 0 && (
        <div className="table-responsive mt-3">
          <table className="table table-sm align-middle mb-0 tsh-table">
            <thead>
              <tr>
                <th>Student</th>
                <th>WhatsApp Group</th>
                <th className="text-end">Direct</th>
                <th className="text-end">Easy Apply</th>
                <th>Rates Applied</th>
                <th className="text-end">Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {summary.byStudent.map(s => (
                <tr key={s.studentKey}>
                  <td className="fw-semibold">{s.studentName}</td>
                  <td className="text-muted small">
                    {s.whatsappGroup ? (
                      <>
                        <i className="bi bi-whatsapp text-success me-1" />
                        {s.whatsappGroup}
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="text-end tabular-nums">{s.directCount}</td>
                  <td className="text-end tabular-nums">{s.easyApplyCount}</td>
                  <td>
                    <span className={`tsh-rate-pill ${s.rateSource !== 'default' ? 'custom' : ''}`}>
                      ₹{s.directRate} / ₹{s.easyApplyRate}{' '}
                      <span className="opacity-75">({SOURCE_BADGE[s.rateSource] || 'Custom'})</span>
                    </span>
                  </td>
                  <td className="text-end tabular-nums fw-semibold">{fmtInr(s.totalPayout)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

AcsPayoutSummary.propTypes = {
  logs: PropTypes.arrayOf(PropTypes.object),
  rateConfig: PropTypes.object,
  paidAmount: PropTypes.number,
  title: PropTypes.string,
};
