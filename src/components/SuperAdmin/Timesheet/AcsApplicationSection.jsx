import React, { useState } from 'react';
import PropTypes from 'prop-types';
import { resolveAcsRates } from 'src/services/timesheet/payoutRates';

/** Create a blank ACS job application entry for a student. */
export const createBlankAcsEntry = (defaultDate = '') => ({
  id: `acs-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  studentName: '',
  whatsappGroup: '',
  date: defaultDate,
  directApplications: '',
  easyApply: '',
  notes: '',
});

/** Validate an array of ACS job application entries before submission. */
export function validateAcsEntries(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return 'Add at least one student job application entry.';
  }
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    const label = entries.length > 1 ? `Student #${i + 1}: ` : '';
    if (!String(e.studentName || '').trim()) {
      return `${label}enter the student name.`;
    }
    if (!String(e.whatsappGroup || '').trim()) {
      return `${label}enter the WhatsApp group name.`;
    }
    const direct = Number(e.directApplications || 0);
    const easy = Number(e.easyApply || 0);
    if (!Number.isFinite(direct) || direct < 0 || !Number.isFinite(easy) || easy < 0) {
      return `${label}application counts cannot be negative.`;
    }
    if (direct === 0 && easy === 0) {
      return `${label}enter at least 1 direct application or easy apply job.`;
    }
  }
  return '';
}

const fmtInr = v =>
  `₹${(Number(v) || 0).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;

const RATE_SOURCE_LABEL = {
  default: 'Default rate',
  'student-default': 'Student rate',
  parttimer: 'Your custom rate',
  'parttimer-student': 'Custom student rate',
};

/**
 * Multi-student ACS job application logger embedded in the Timesheet when
 * Subsidiary = ACS. Supports auto-suggesting previously logged / admin-saved
 * students & WhatsApp groups and previews live ₹ earnings using cascading rates.
 */
export default function AcsApplicationSection({
  entries,
  onChange,
  suggestions = [],
  rateConfig = null,
  employeeUid = '',
  defaultDate = '',
  error = '',
}) {
  const [openIdx, setOpenIdx] = useState(null);

  const patchRow = (index, patch) => {
    onChange(entries.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  const addRow = () => {
    onChange([...entries, createBlankAcsEntry(defaultDate)]);
  };

  const removeRow = index => {
    if (entries.length <= 1) return;
    onChange(entries.filter((_, i) => i !== index));
  };

  const rowTotals = entries.map(row => {
    const rates = resolveAcsRates(rateConfig, employeeUid, row.studentName);
    const direct = Math.max(0, Math.floor(Number(row.directApplications) || 0));
    const easy = Math.max(0, Math.floor(Number(row.easyApply) || 0));
    const directPay = Math.round(direct * rates.directRate * 100) / 100;
    const easyPay = Math.round(easy * rates.easyApplyRate * 100) / 100;
    return {
      rates,
      direct,
      easy,
      directPay,
      easyPay,
      totalPay: Math.round((directPay + easyPay) * 100) / 100,
    };
  });

  const grandDirect = rowTotals.reduce((s, r) => s + r.direct, 0);
  const grandEasy = rowTotals.reduce((s, r) => s + r.easy, 0);
  const grandPay = Math.round(rowTotals.reduce((s, r) => s + r.totalPay, 0) * 100) / 100;

  return (
    <div className="tsh-sub-panel">
      <div className="tsh-sub-panel-head">
        <div>
          <div className="tsh-sub-panel-title">
            <i className="bi bi-briefcase me-2 text-indigo" />
            ACS Job Applications
          </div>
          <div className="tsh-sub-panel-sub">
            Log applications submitted on behalf of students. You can add multiple students in one
            submission or submit again later today.
          </div>
        </div>
        <button type="button" className="tsh-btn tsh-btn-ghost" onClick={addRow}>
          <i className="bi bi-plus-lg me-1" />
          Add student
        </button>
      </div>

      {error && (
        <div className="tsh-alert tsh-alert-danger mb-3" role="alert">
          <i className="bi bi-exclamation-circle me-2" />
          {error}
        </div>
      )}

      <div className="tsh-entry-stack">
        {entries.map((row, idx) => {
          const calc = rowTotals[idx];
          const query = String(row.studentName || '')
            .trim()
            .toLowerCase();
          const filteredSuggestions = suggestions
            .filter(
              s =>
                !query ||
                s.studentName.toLowerCase().includes(query) ||
                (s.whatsappGroup || '').toLowerCase().includes(query)
            )
            .slice(0, 8);

          return (
            <div key={row.id || idx} className="tsh-entry-item">
              <div className="tsh-entry-item-head">
                <div className="d-flex align-items-center gap-2 flex-wrap">
                  <span className="tsh-entry-badge">Student #{idx + 1}</span>
                  <span
                    className={`tsh-rate-pill ${calc.rates.source !== 'default' ? 'custom' : ''}`}
                    title={RATE_SOURCE_LABEL[calc.rates.source] || 'Applied rate'}
                  >
                    Direct {fmtInr(calc.rates.directRate)} · Easy {fmtInr(calc.rates.easyApplyRate)}
                    {calc.rates.source !== 'default' && (
                      <span className="ms-1 opacity-75">
                        ({RATE_SOURCE_LABEL[calc.rates.source]})
                      </span>
                    )}
                  </span>
                </div>
                <div className="d-flex align-items-center gap-2">
                  {calc.totalPay > 0 && (
                    <span className="tsh-est-chip">Est. {fmtInr(calc.totalPay)}</span>
                  )}
                  {entries.length > 1 && (
                    <button
                      type="button"
                      className="tsh-icon-btn danger"
                      onClick={() => removeRow(idx)}
                      aria-label={`Remove student ${idx + 1}`}
                      title="Remove student"
                    >
                      <i className="bi bi-trash" />
                    </button>
                  )}
                </div>
              </div>

              <div className="row g-2">
                <div className="col-12 col-md-4">
                  <label className="tsh-label" htmlFor={`acs-student-${idx}`}>
                    Student Name *
                  </label>
                  <div className="position-relative">
                    <input
                      id={`acs-student-${idx}`}
                      className="form-control form-control-sm"
                      placeholder="Type or pick student…"
                      value={row.studentName}
                      onFocus={() => setOpenIdx(idx)}
                      onBlur={() => setTimeout(() => setOpenIdx(v => (v === idx ? null : v)), 150)}
                      onChange={e => {
                        patchRow(idx, { studentName: e.target.value });
                        setOpenIdx(idx);
                      }}
                      autoComplete="off"
                      aria-label={`Student ${idx + 1} name`}
                    />
                    {openIdx === idx && filteredSuggestions.length > 0 && (
                      <div className="ati-sym-menu" role="listbox">
                        {filteredSuggestions.map(s => (
                          <button
                            key={`${s.studentName}-${s.whatsappGroup}`}
                            type="button"
                            className="ati-sym-item"
                            onMouseDown={ev => {
                              ev.preventDefault();
                              patchRow(idx, {
                                studentName: s.studentName,
                                whatsappGroup: s.whatsappGroup || row.whatsappGroup,
                              });
                              setOpenIdx(null);
                            }}
                          >
                            <span className="fw-semibold text-truncate">{s.studentName}</span>
                            {s.whatsappGroup && (
                              <span className="text-muted small text-truncate ms-2">
                                <i className="bi bi-whatsapp me-1 text-success" />
                                {s.whatsappGroup}
                              </span>
                            )}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div className="col-12 col-md-4">
                  <label className="tsh-label" htmlFor={`acs-wa-${idx}`}>
                    WhatsApp Group Name *
                  </label>
                  <input
                    id={`acs-wa-${idx}`}
                    className="form-control form-control-sm"
                    placeholder="e.g. Rahul - US Full Stack"
                    value={row.whatsappGroup}
                    onChange={e => patchRow(idx, { whatsappGroup: e.target.value })}
                    aria-label={`Student ${idx + 1} WhatsApp group`}
                  />
                </div>

                <div className="col-12 col-md-4">
                  <label className="tsh-label" htmlFor={`acs-date-${idx}`}>
                    Application Date
                  </label>
                  <input
                    id={`acs-date-${idx}`}
                    type="date"
                    className="form-control form-control-sm"
                    value={row.date || defaultDate}
                    onChange={e => patchRow(idx, { date: e.target.value })}
                    aria-label={`Student ${idx + 1} date`}
                  />
                </div>

                <div className="col-6 col-md-3">
                  <label className="tsh-label" htmlFor={`acs-direct-${idx}`}>
                    Direct Applications
                  </label>
                  <input
                    id={`acs-direct-${idx}`}
                    type="number"
                    min="0"
                    step="1"
                    className="form-control form-control-sm"
                    placeholder="0"
                    value={row.directApplications}
                    onChange={e => patchRow(idx, { directApplications: e.target.value })}
                    aria-label={`Student ${idx + 1} direct applications`}
                  />
                </div>

                <div className="col-6 col-md-3">
                  <label className="tsh-label" htmlFor={`acs-easy-${idx}`}>
                    Easy Apply Jobs
                  </label>
                  <input
                    id={`acs-easy-${idx}`}
                    type="number"
                    min="0"
                    step="1"
                    className="form-control form-control-sm"
                    placeholder="0"
                    value={row.easyApply}
                    onChange={e => patchRow(idx, { easyApply: e.target.value })}
                    aria-label={`Student ${idx + 1} easy apply jobs`}
                  />
                </div>

                <div className="col-12 col-md-6">
                  <label className="tsh-label" htmlFor={`acs-notes-${idx}`}>
                    Notes (Optional)
                  </label>
                  <input
                    id={`acs-notes-${idx}`}
                    className="form-control form-control-sm"
                    placeholder="Job roles targeted, portal details, blockers…"
                    value={row.notes}
                    onChange={e => patchRow(idx, { notes: e.target.value })}
                    aria-label={`Student ${idx + 1} notes`}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="tsh-live-total">
        <div className="tsh-live-total-left">
          <span>
            <strong>{grandDirect}</strong> direct
          </span>
          <span className="tsh-dot">·</span>
          <span>
            <strong>{grandEasy}</strong> easy apply
          </span>
          <span className="tsh-dot">·</span>
          <span>
            <strong>{grandDirect + grandEasy}</strong> total jobs
          </span>
        </div>
        <div className="tsh-live-total-right">
          Estimated Payout: <strong>{fmtInr(grandPay)}</strong>
        </div>
      </div>
    </div>
  );
}

AcsApplicationSection.propTypes = {
  entries: PropTypes.arrayOf(PropTypes.object).isRequired,
  onChange: PropTypes.func.isRequired,
  suggestions: PropTypes.arrayOf(
    PropTypes.shape({
      studentName: PropTypes.string,
      whatsappGroup: PropTypes.string,
    })
  ),
  rateConfig: PropTypes.object,
  employeeUid: PropTypes.string,
  defaultDate: PropTypes.string,
  error: PropTypes.string,
};
