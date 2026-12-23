import React, { useEffect, useState } from 'react';
import PropTypes from 'prop-types';
import {
  mergePayoutConfig,
  normalizeStudentKey,
  savePayoutRatesConfig,
} from 'src/services/timesheet/payoutRates';

/**
 * Admin customization console for Timesheet payout rules:
 *   1. Subsidiary default rates (ACS ₹/direct & ₹/easy; ATI tax % & payout %)
 *   2. Per-part-timer custom rate overrides (grouped by subsidiary: ACS / ATI)
 *      — For ACS, also supports per-(part-timer + student) overrides
 *   3. ACS Student Directory (Student Name + WhatsApp Group + optional student rate)
 */
export default function PayoutRatesPanel({
  config,
  onChange,
  employees = [],
  knownStudents = [],
  canEdit = false,
  updatedBy = '',
  focusEmployeeUid = '',
  focusSubsidiary = 'ACS',
}) {
  const [draft, setDraft] = useState(() => mergePayoutConfig(config));
  const [subTab, setSubTab] = useState(focusSubsidiary || 'ACS');
  const [selectedUid, setSelectedUid] = useState(focusEmployeeUid || '');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Quick-add forms for per-student override and student directory
  const [newStuOverride, setNewStuOverride] = useState({
    studentName: '',
    whatsappGroup: '',
    directRate: '',
    easyApplyRate: '',
  });
  const [newDirStudent, setNewDirStudent] = useState({
    studentName: '',
    whatsappGroup: '',
    defaultDirectRate: '',
    defaultEasyApplyRate: '',
  });

  useEffect(() => {
    setDraft(mergePayoutConfig(config));
  }, [config]);

  useEffect(() => {
    if (focusSubsidiary) setSubTab(focusSubsidiary);
  }, [focusSubsidiary]);

  useEffect(() => {
    if (focusEmployeeUid) setSelectedUid(focusEmployeeUid);
  }, [focusEmployeeUid]);

  const persist = async nextConfig => {
    if (!canEdit) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const saved = await savePayoutRatesConfig(nextConfig, updatedBy);
      setDraft(saved);
      onChange?.(saved);
      setNotice('Saved custom payout rates.');
    } catch (e) {
      setError(e?.message || 'Could not save payout rates. Admin access is required.');
    } finally {
      setSaving(false);
    }
  };

  const updateDefault = (sub, field, value) => {
    const num = value === '' ? '' : Number(value);
    setDraft(prev => ({
      ...prev,
      defaults: {
        ...prev.defaults,
        [sub]: { ...prev.defaults[sub], [field]: num },
      },
    }));
  };

  const selectedEmp = employees.find(e => e.uid === selectedUid);
  const acsEmpOverride = selectedUid ? draft.overrides.ACS[selectedUid] || {} : {};
  const atiEmpOverride = selectedUid ? draft.overrides.ATI[selectedUid] || {} : {};

  const patchEmpOverride = (sub, uid, patch) => {
    if (!uid) return;
    const emp = employees.find(e => e.uid === uid);
    setDraft(prev => {
      const cur = prev.overrides[sub]?.[uid] || { employeeName: emp?.name || '' };
      return {
        ...prev,
        overrides: {
          ...prev.overrides,
          [sub]: {
            ...prev.overrides[sub],
            [uid]: { ...cur, employeeName: emp?.name || cur.employeeName || '', ...patch },
          },
        },
      };
    });
  };

  const removeEmpOverride = (sub, uid) => {
    setDraft(prev => {
      const nextSub = { ...prev.overrides[sub] };
      delete nextSub[uid];
      return { ...prev, overrides: { ...prev.overrides, [sub]: nextSub } };
    });
  };

  const addStudentOverride = () => {
    if (!selectedUid || !newStuOverride.studentName.trim()) return;
    const key = normalizeStudentKey(newStuOverride.studentName);
    if (!key) return;
    const prevStudents = acsEmpOverride.students || {};
    patchEmpOverride('ACS', selectedUid, {
      students: {
        ...prevStudents,
        [key]: {
          studentName: newStuOverride.studentName.trim(),
          whatsappGroup: newStuOverride.whatsappGroup.trim(),
          directRate:
            newStuOverride.directRate === ''
              ? null
              : Math.max(0, Number(newStuOverride.directRate)),
          easyApplyRate:
            newStuOverride.easyApplyRate === ''
              ? null
              : Math.max(0, Number(newStuOverride.easyApplyRate)),
        },
      },
    });
    setNewStuOverride({ studentName: '', whatsappGroup: '', directRate: '', easyApplyRate: '' });
  };

  const removeStudentOverride = (uid, studentKey) => {
    const cur = draft.overrides.ACS[uid];
    if (!cur?.students) return;
    const nextStudents = { ...cur.students };
    delete nextStudents[studentKey];
    patchEmpOverride('ACS', uid, { students: nextStudents });
  };

  const addDirectoryStudent = () => {
    const name = newDirStudent.studentName.trim();
    if (!name) return;
    const key = normalizeStudentKey(name);
    const filtered = (draft.acsStudents || []).filter(
      s => normalizeStudentKey(s.studentName) !== key
    );
    const next = {
      ...draft,
      acsStudents: [
        ...filtered,
        {
          studentName: name,
          whatsappGroup: newDirStudent.whatsappGroup.trim(),
          defaultDirectRate:
            newDirStudent.defaultDirectRate === ''
              ? null
              : Math.max(0, Number(newDirStudent.defaultDirectRate)),
          defaultEasyApplyRate:
            newDirStudent.defaultEasyApplyRate === ''
              ? null
              : Math.max(0, Number(newDirStudent.defaultEasyApplyRate)),
        },
      ].sort((a, b) => a.studentName.localeCompare(b.studentName)),
    };
    setDraft(next);
    setNewDirStudent({
      studentName: '',
      whatsappGroup: '',
      defaultDirectRate: '',
      defaultEasyApplyRate: '',
    });
  };

  const removeDirectoryStudent = studentName => {
    const key = normalizeStudentKey(studentName);
    setDraft(prev => ({
      ...prev,
      acsStudents: (prev.acsStudents || []).filter(s => normalizeStudentKey(s.studentName) !== key),
    }));
  };

  const acsOverrideList = Object.entries(draft.overrides.ACS || {});
  const atiOverrideList = Object.entries(draft.overrides.ATI || {});

  return (
    <div className="d-flex flex-column gap-3">
      {!canEdit && (
        <div className="tsh-alert tsh-alert-info">
          <i className="bi bi-lock me-2" />
          Viewing payout rates in read-only mode. Only admins can customize rates.
        </div>
      )}
      {error && (
        <div className="tsh-alert tsh-alert-danger" role="alert">
          <i className="bi bi-exclamation-circle me-2" />
          {error}
        </div>
      )}
      {notice && (
        <div className="tsh-alert tsh-alert-success" role="status">
          <i className="bi bi-check-circle me-2" />
          {notice}
        </div>
      )}

      {/* 1. Subsidiary Defaults */}
      <div className="tsh-card mb-0">
        <div className="tsh-card-head">
          <div>
            <h5 className="tsh-card-title">Subsidiary Default Payout Rates</h5>
            <p className="tsh-card-sub">
              Baseline rules applied whenever a part-timer or student has no custom override.
            </p>
          </div>
          {canEdit && (
            <button
              type="button"
              className="tsh-btn tsh-btn-primary"
              disabled={saving}
              onClick={() => persist(draft)}
            >
              <i className="bi bi-check2 me-1" />
              {saving ? 'Saving…' : 'Save All Changes'}
            </button>
          )}
        </div>

        <div className="row g-3">
          <div className="col-12 col-lg-6">
            <div className="tsh-rate-box">
              <div className="d-flex align-items-center justify-content-between mb-2">
                <span className="fw-bold text-dark">ACS · Job Applications</span>
                <span className="tsh-pill-tag">INR / application</span>
              </div>
              <div className="row g-2">
                <div className="col-6">
                  <label className="tsh-label" htmlFor="def-acs-direct">
                    Direct Application (₹)
                  </label>
                  <input
                    id="def-acs-direct"
                    type="number"
                    min="0"
                    step="0.5"
                    disabled={!canEdit}
                    className="form-control form-control-sm"
                    value={draft.defaults.ACS.directRate}
                    onChange={e => updateDefault('ACS', 'directRate', e.target.value)}
                  />
                </div>
                <div className="col-6">
                  <label className="tsh-label" htmlFor="def-acs-easy">
                    Easy Apply (₹)
                  </label>
                  <input
                    id="def-acs-easy"
                    type="number"
                    min="0"
                    step="0.5"
                    disabled={!canEdit}
                    className="form-control form-control-sm"
                    value={draft.defaults.ACS.easyApplyRate}
                    onChange={e => updateDefault('ACS', 'easyApplyRate', e.target.value)}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="col-12 col-lg-6">
            <div className="tsh-rate-box">
              <div className="d-flex align-items-center justify-content-between mb-2">
                <span className="fw-bold text-dark">ATI · Stock Trading</span>
                <span className="tsh-pill-tag">Post-tax profit share</span>
              </div>
              <div className="row g-2">
                <div className="col-6">
                  <label className="tsh-label" htmlFor="def-ati-tax">
                    Tax on Profit (%)
                  </label>
                  <input
                    id="def-ati-tax"
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    disabled={!canEdit}
                    className="form-control form-control-sm"
                    value={draft.defaults.ATI.taxRatePct}
                    onChange={e => updateDefault('ATI', 'taxRatePct', e.target.value)}
                  />
                </div>
                <div className="col-6">
                  <label className="tsh-label" htmlFor="def-ati-payout">
                    Employee Payout (%)
                  </label>
                  <input
                    id="def-ati-payout"
                    type="number"
                    min="0"
                    max="100"
                    step="0.5"
                    disabled={!canEdit}
                    className="form-control form-control-sm"
                    value={draft.defaults.ATI.payoutRatePct}
                    onChange={e => updateDefault('ATI', 'payoutRatePct', e.target.value)}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 2. Per-Part-Timer (& Per-Student for ACS) Custom Overrides */}
      <div className="tsh-card mb-0">
        <div className="tsh-card-head">
          <div>
            <h5 className="tsh-card-title">Custom Rates by Subsidiary &amp; Part-Timer</h5>
            <p className="tsh-card-sub">
              Pick a subsidiary and an employee to customize their payout rates (and optional
              per-student rates for ACS).
            </p>
          </div>
          <div className="tsh-seg-inline" role="tablist" aria-label="Subsidiary rate selector">
            {['ACS', 'ATI'].map(s => (
              <button
                key={s}
                type="button"
                role="tab"
                aria-selected={subTab === s}
                className={`tsh-seg-btn ${subTab === s ? 'active' : ''}`}
                onClick={() => setSubTab(s)}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        <div className="row g-3 align-items-end mb-3">
          <div className="col-12 col-md-5">
            <label className="tsh-label" htmlFor="rate-emp-select">
              Part-Timer / Employee
            </label>
            <select
              id="rate-emp-select"
              className="form-select form-select-sm"
              value={selectedUid}
              onChange={e => setSelectedUid(e.target.value)}
            >
              <option value="">Select an employee…</option>
              {employees.map(emp => (
                <option key={emp.uid} value={emp.uid}>
                  {emp.name}
                </option>
              ))}
            </select>
          </div>

          {selectedUid && subTab === 'ACS' && (
            <>
              <div className="col-6 col-md-3">
                <label className="tsh-label" htmlFor="emp-acs-direct">
                  Direct Rate (₹)
                </label>
                <input
                  id="emp-acs-direct"
                  type="number"
                  min="0"
                  step="0.5"
                  disabled={!canEdit}
                  className="form-control form-control-sm"
                  placeholder={`Default (${draft.defaults.ACS.directRate})`}
                  value={acsEmpOverride.directRate ?? ''}
                  onChange={e =>
                    patchEmpOverride('ACS', selectedUid, {
                      directRate: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                />
              </div>
              <div className="col-6 col-md-3">
                <label className="tsh-label" htmlFor="emp-acs-easy">
                  Easy Apply Rate (₹)
                </label>
                <input
                  id="emp-acs-easy"
                  type="number"
                  min="0"
                  step="0.5"
                  disabled={!canEdit}
                  className="form-control form-control-sm"
                  placeholder={`Default (${draft.defaults.ACS.easyApplyRate})`}
                  value={acsEmpOverride.easyApplyRate ?? ''}
                  onChange={e =>
                    patchEmpOverride('ACS', selectedUid, {
                      easyApplyRate: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                />
              </div>
            </>
          )}

          {selectedUid && subTab === 'ATI' && (
            <>
              <div className="col-6 col-md-3">
                <label className="tsh-label" htmlFor="emp-ati-tax">
                  Tax on Profit (%)
                </label>
                <input
                  id="emp-ati-tax"
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  disabled={!canEdit}
                  className="form-control form-control-sm"
                  placeholder={`Default (${draft.defaults.ATI.taxRatePct}%)`}
                  value={atiEmpOverride.taxRatePct ?? ''}
                  onChange={e =>
                    patchEmpOverride('ATI', selectedUid, {
                      taxRatePct: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                />
              </div>
              <div className="col-6 col-md-3">
                <label className="tsh-label" htmlFor="emp-ati-payout">
                  Employee Payout (%)
                </label>
                <input
                  id="emp-ati-payout"
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  disabled={!canEdit}
                  className="form-control form-control-sm"
                  placeholder={`Default (${draft.defaults.ATI.payoutRatePct}%)`}
                  value={atiEmpOverride.payoutRatePct ?? ''}
                  onChange={e =>
                    patchEmpOverride('ATI', selectedUid, {
                      payoutRatePct: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                />
              </div>
            </>
          )}
        </div>

        {/* Per-student override under selected ACS part-timer */}
        {selectedUid && subTab === 'ACS' && (
          <div className="tsh-rate-box mb-3">
            <div className="fw-semibold small text-dark mb-2">
              Student-specific rate overrides for {selectedEmp?.name || 'Selected Employee'}
            </div>
            {canEdit && (
              <div className="row g-2 align-items-end mb-2">
                <div className="col-12 col-md-4">
                  <label className="tsh-label" htmlFor="stu-ov-name">
                    Student Name
                  </label>
                  <input
                    id="stu-ov-name"
                    list="acs-known-students"
                    className="form-control form-control-sm"
                    placeholder="Pick or type student…"
                    value={newStuOverride.studentName}
                    onChange={e => {
                      const val = e.target.value;
                      const match = knownStudents.find(
                        s => s.studentName.toLowerCase() === val.trim().toLowerCase()
                      );
                      setNewStuOverride(prev => ({
                        ...prev,
                        studentName: val,
                        whatsappGroup: match?.whatsappGroup || prev.whatsappGroup,
                      }));
                    }}
                  />
                  <datalist id="acs-known-students">
                    {knownStudents.map(s => (
                      <option key={s.studentName} value={s.studentName} />
                    ))}
                  </datalist>
                </div>
                <div className="col-6 col-md-3">
                  <label className="tsh-label" htmlFor="stu-ov-direct">
                    Direct (₹)
                  </label>
                  <input
                    id="stu-ov-direct"
                    type="number"
                    min="0"
                    step="0.5"
                    className="form-control form-control-sm"
                    placeholder="e.g. 10"
                    value={newStuOverride.directRate}
                    onChange={e =>
                      setNewStuOverride(prev => ({ ...prev, directRate: e.target.value }))
                    }
                  />
                </div>
                <div className="col-6 col-md-3">
                  <label className="tsh-label" htmlFor="stu-ov-easy">
                    Easy Apply (₹)
                  </label>
                  <input
                    id="stu-ov-easy"
                    type="number"
                    min="0"
                    step="0.5"
                    className="form-control form-control-sm"
                    placeholder="e.g. 5"
                    value={newStuOverride.easyApplyRate}
                    onChange={e =>
                      setNewStuOverride(prev => ({ ...prev, easyApplyRate: e.target.value }))
                    }
                  />
                </div>
                <div className="col-12 col-md-2">
                  <button
                    type="button"
                    className="tsh-btn tsh-btn-ghost w-100"
                    onClick={addStudentOverride}
                  >
                    <i className="bi bi-plus-lg me-1" />
                    Add
                  </button>
                </div>
              </div>
            )}

            {Object.keys(acsEmpOverride.students || {}).length > 0 ? (
              <div className="d-flex flex-wrap gap-2 mt-2">
                {Object.entries(acsEmpOverride.students).map(([stuKey, st]) => (
                  <span key={stuKey} className="tsh-rate-pill custom">
                    <strong>{st.studentName}</strong>: ₹{st.directRate ?? '—'} direct / ₹
                    {st.easyApplyRate ?? '—'} easy
                    {canEdit && (
                      <button
                        type="button"
                        className="btn btn-link btn-sm p-0 ms-2 text-danger"
                        onClick={() => removeStudentOverride(selectedUid, stuKey)}
                        aria-label={`Remove override for ${st.studentName}`}
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
            ) : (
              <div className="small text-muted">
                No student-specific overrides for this part-timer yet.
              </div>
            )}
          </div>
        )}

        {/* Active custom overrides summary table */}
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0 tsh-table">
            <thead>
              <tr>
                <th>Employee</th>
                {subTab === 'ACS' ? (
                  <>
                    <th>Direct Rate</th>
                    <th>Easy Apply Rate</th>
                    <th>Student Overrides</th>
                  </>
                ) : (
                  <>
                    <th>Tax %</th>
                    <th>Payout %</th>
                  </>
                )}
                {canEdit && <th className="text-end">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {(subTab === 'ACS' ? acsOverrideList : atiOverrideList).length === 0 ? (
                <tr>
                  <td colSpan={subTab === 'ACS' ? 5 : 4} className="text-muted small">
                    No custom {subTab} employee overrides configured — everyone uses the subsidiary
                    default.
                  </td>
                </tr>
              ) : (
                (subTab === 'ACS' ? acsOverrideList : atiOverrideList).map(([uid, ov]) => {
                  const empName =
                    employees.find(e => e.uid === uid)?.name || ov.employeeName || uid;
                  return (
                    <tr key={uid}>
                      <td className="fw-semibold">{empName}</td>
                      {subTab === 'ACS' ? (
                        <>
                          <td>
                            {ov.directRate != null ? (
                              `₹${ov.directRate}`
                            ) : (
                              <span className="text-muted">Default</span>
                            )}
                          </td>
                          <td>
                            {ov.easyApplyRate != null ? (
                              `₹${ov.easyApplyRate}`
                            ) : (
                              <span className="text-muted">Default</span>
                            )}
                          </td>
                          <td>
                            {Object.keys(ov.students || {}).length > 0
                              ? Object.values(ov.students)
                                  .map(
                                    st =>
                                      `${st.studentName} (₹${st.directRate ?? '—'}/₹${st.easyApplyRate ?? '—'})`
                                  )
                                  .join(', ')
                              : '—'}
                          </td>
                        </>
                      ) : (
                        <>
                          <td>
                            {ov.taxRatePct != null ? (
                              `${ov.taxRatePct}%`
                            ) : (
                              <span className="text-muted">Default</span>
                            )}
                          </td>
                          <td>
                            {ov.payoutRatePct != null ? (
                              `${ov.payoutRatePct}%`
                            ) : (
                              <span className="text-muted">Default</span>
                            )}
                          </td>
                        </>
                      )}
                      {canEdit && (
                        <td className="text-end text-nowrap">
                          <button
                            type="button"
                            className="tsh-btn tsh-btn-ghost btn-xs me-1"
                            onClick={() => setSelectedUid(uid)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="tsh-icon-btn danger"
                            onClick={() => removeEmpOverride(subTab, uid)}
                            aria-label={`Remove ${empName} override`}
                          >
                            <i className="bi bi-trash" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 3. ACS Student Directory */}
      <div className="tsh-card mb-0">
        <div className="tsh-card-head">
          <div>
            <h5 className="tsh-card-title">ACS Student Directory &amp; WhatsApp Groups</h5>
            <p className="tsh-card-sub">
              Pre-saved students auto-suggest (with their WhatsApp group) when part-timers log ACS
              applications. Optionally set a student-level default rate.
            </p>
          </div>
        </div>

        {canEdit && (
          <div className="row g-2 align-items-end mb-3">
            <div className="col-12 col-md-3">
              <label className="tsh-label" htmlFor="dir-stu-name">
                Student Name
              </label>
              <input
                id="dir-stu-name"
                className="form-control form-control-sm"
                placeholder="e.g. Rahul Sharma"
                value={newDirStudent.studentName}
                onChange={e => setNewDirStudent(prev => ({ ...prev, studentName: e.target.value }))}
              />
            </div>
            <div className="col-12 col-md-3">
              <label className="tsh-label" htmlFor="dir-stu-wa">
                WhatsApp Group
              </label>
              <input
                id="dir-stu-wa"
                className="form-control form-control-sm"
                placeholder="e.g. Rahul - US Java"
                value={newDirStudent.whatsappGroup}
                onChange={e =>
                  setNewDirStudent(prev => ({ ...prev, whatsappGroup: e.target.value }))
                }
              />
            </div>
            <div className="col-6 col-md-2">
              <label className="tsh-label" htmlFor="dir-stu-direct">
                Direct ₹ (opt.)
              </label>
              <input
                id="dir-stu-direct"
                type="number"
                min="0"
                step="0.5"
                className="form-control form-control-sm"
                placeholder="Default"
                value={newDirStudent.defaultDirectRate}
                onChange={e =>
                  setNewDirStudent(prev => ({ ...prev, defaultDirectRate: e.target.value }))
                }
              />
            </div>
            <div className="col-6 col-md-2">
              <label className="tsh-label" htmlFor="dir-stu-easy">
                Easy ₹ (opt.)
              </label>
              <input
                id="dir-stu-easy"
                type="number"
                min="0"
                step="0.5"
                className="form-control form-control-sm"
                placeholder="Default"
                value={newDirStudent.defaultEasyApplyRate}
                onChange={e =>
                  setNewDirStudent(prev => ({ ...prev, defaultEasyApplyRate: e.target.value }))
                }
              />
            </div>
            <div className="col-12 col-md-2">
              <button
                type="button"
                className="tsh-btn tsh-btn-ghost w-100"
                onClick={addDirectoryStudent}
              >
                <i className="bi bi-plus-lg me-1" />
                Add
              </button>
            </div>
          </div>
        )}

        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0 tsh-table">
            <thead>
              <tr>
                <th>Student</th>
                <th>WhatsApp Group</th>
                <th>Student Default Rate</th>
                {canEdit && <th className="text-end">Remove</th>}
              </tr>
            </thead>
            <tbody>
              {(draft.acsStudents || []).length === 0 ? (
                <tr>
                  <td colSpan={canEdit ? 4 : 3} className="text-muted small">
                    No students saved in the directory yet. Part-timers can still type any student
                    name — previously logged students will auto-suggest automatically.
                  </td>
                </tr>
              ) : (
                draft.acsStudents.map(s => (
                  <tr key={normalizeStudentKey(s.studentName)}>
                    <td className="fw-semibold">{s.studentName}</td>
                    <td className="text-muted small">{s.whatsappGroup || '—'}</td>
                    <td>
                      {s.defaultDirectRate != null || s.defaultEasyApplyRate != null
                        ? `₹${s.defaultDirectRate ?? draft.defaults.ACS.directRate} / ₹${s.defaultEasyApplyRate ?? draft.defaults.ACS.easyApplyRate}`
                        : 'Subsidiary default'}
                    </td>
                    {canEdit && (
                      <td className="text-end">
                        <button
                          type="button"
                          className="tsh-icon-btn danger"
                          onClick={() => removeDirectoryStudent(s.studentName)}
                          aria-label={`Remove ${s.studentName}`}
                        >
                          <i className="bi bi-trash" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {canEdit && (
          <div className="d-flex justify-content-end mt-3">
            <button
              type="button"
              className="tsh-btn tsh-btn-primary"
              disabled={saving}
              onClick={() => persist(draft)}
            >
              <i className="bi bi-check2 me-1" />
              {saving ? 'Saving…' : 'Save All Changes'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

PayoutRatesPanel.propTypes = {
  config: PropTypes.object,
  onChange: PropTypes.func,
  employees: PropTypes.arrayOf(PropTypes.shape({ uid: PropTypes.string, name: PropTypes.string })),
  knownStudents: PropTypes.arrayOf(
    PropTypes.shape({ studentName: PropTypes.string, whatsappGroup: PropTypes.string })
  ),
  canEdit: PropTypes.bool,
  updatedBy: PropTypes.string,
  focusEmployeeUid: PropTypes.string,
  focusSubsidiary: PropTypes.string,
};
