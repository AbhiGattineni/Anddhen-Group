/**
 * ACS (Anddhen Consulting Services) job-application log extraction, student
 * autocomplete suggestions, and payout calculation.
 *
 * Part-timers apply for jobs on behalf of students / job-changers and log:
 *   - date, studentName, whatsappGroup, directApplications, easyApply, notes
 *
 * Default rates: ₹8 per direct application, ₹4 per easy apply — overridable per
 * part-timer and per (part-timer + student) via `payoutRates.js`.
 */
import { normalizeStudentKey, resolveAcsRates } from './payoutRates';

const r2 = v => (Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);

const toNonNegInt = v => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
};

/**
 * Extract structured ACS job-application logs from Status_updates rows.
 * Supports both the new `acsApplications` array and legacy flat ACS fields
 * (`studentName`, `whatsappId`, `applicationsAppliedSearched`,
 * `applicationsAppliedSaved`, `easyApply`).
 */
export function extractAcsLogsFromStatuses(statuses) {
  const out = [];
  (statuses || []).forEach(s => {
    if (!s || s.leave) return;
    const uid = s.uid || s.user_id || '';
    const employeeName = s.name || s.user_name || 'Unknown';
    const baseDate = s.date || '';

    if (Array.isArray(s.acsApplications) && s.acsApplications.length > 0) {
      s.acsApplications.forEach(a => {
        if (!a || !String(a.studentName || '').trim()) return;
        out.push({
          date: a.date || baseDate,
          studentName: String(a.studentName).trim(),
          whatsappGroup: String(a.whatsappGroup || '').trim(),
          directApplications: toNonNegInt(a.directApplications),
          easyApply: toNonNegInt(a.easyApply),
          notes: String(a.notes || '').trim(),
          uid,
          employeeName,
          statusId: s.id || '',
        });
      });
      return;
    }

    // Legacy flat ACS row fallback (if historical rows exist in Status_updates)
    const sub = String(s.subsidiary || s.subsidary || '')
      .trim()
      .toUpperCase();
    const legacyDirect =
      toNonNegInt(s.directApplications) ||
      toNonNegInt(s.applicationsAppliedSearched) + toNonNegInt(s.applicationsAppliedSaved);
    const legacyEasy = toNonNegInt(s.easyApply);
    if (sub === 'ACS' && (s.studentName || legacyDirect > 0 || legacyEasy > 0)) {
      out.push({
        date: baseDate,
        studentName: String(s.studentName || 'Unspecified Student').trim(),
        whatsappGroup: String(s.whatsappGroup || s.whatsappId || '').trim(),
        directApplications: legacyDirect,
        easyApply: legacyEasy,
        notes: String(s.description || '').trim(),
        uid,
        employeeName,
        statusId: s.id || '',
      });
    }
  });
  return out;
}

/**
 * Compute ACS payout totals, per-student breakdown, and per-employee breakdown
 * using the cascading rate configuration.
 *
 * `paidByEmployee` (optional map `{ [uid]: number }`) or numeric `paidAmount`
 * prepares for future Transactions integration (`balanceDue = max(0, total - paid)`).
 */
export function computeAcsSummary(logs, rateConfig = null, paidByEmployee = {}) {
  const paidMap =
    typeof paidByEmployee === 'number' ? { __single__: paidByEmployee } : paidByEmployee || {};
  const studentMap = new Map();
  const employeeMap = new Map();

  let directCount = 0;
  let easyApplyCount = 0;
  let directPayout = 0;
  let easyApplyPayout = 0;
  let currency = 'INR';

  (logs || []).forEach(log => {
    if (!log) return;
    const direct = toNonNegInt(log.directApplications);
    const easy = toNonNegInt(log.easyApply);
    if (direct === 0 && easy === 0) return;

    const uid = log.uid || '';
    const employeeName = log.employeeName || 'Unknown';
    const studentName = String(log.studentName || 'Unspecified Student').trim();
    const whatsappGroup = String(log.whatsappGroup || '').trim();
    const rates = resolveAcsRates(rateConfig, uid, studentName);
    currency = rates.currency || 'INR';

    const rowDirectPay = r2(direct * rates.directRate);
    const rowEasyPay = r2(easy * rates.easyApplyRate);
    const rowTotalPay = r2(rowDirectPay + rowEasyPay);

    directCount += direct;
    easyApplyCount += easy;
    directPayout = r2(directPayout + rowDirectPay);
    easyApplyPayout = r2(easyApplyPayout + rowEasyPay);

    // Per-student aggregation
    const stuKey = normalizeStudentKey(studentName) || studentName.toLowerCase();
    const stu = studentMap.get(stuKey) || {
      studentKey: stuKey,
      studentName,
      whatsappGroup,
      directCount: 0,
      easyApplyCount: 0,
      directPayout: 0,
      easyApplyPayout: 0,
      totalPayout: 0,
      entries: 0,
      directRate: rates.directRate,
      easyApplyRate: rates.easyApplyRate,
      rateSource: rates.source,
    };
    if (!stu.whatsappGroup && whatsappGroup) stu.whatsappGroup = whatsappGroup;
    stu.directCount += direct;
    stu.easyApplyCount += easy;
    stu.directPayout = r2(stu.directPayout + rowDirectPay);
    stu.easyApplyPayout = r2(stu.easyApplyPayout + rowEasyPay);
    stu.totalPayout = r2(stu.totalPayout + rowTotalPay);
    stu.entries += 1;
    stu.directRate = rates.directRate;
    stu.easyApplyRate = rates.easyApplyRate;
    stu.rateSource = rates.source;
    studentMap.set(stuKey, stu);

    // Per-employee aggregation
    const empKey = uid || employeeName;
    const emp = employeeMap.get(empKey) || {
      uid,
      name: employeeName,
      directCount: 0,
      easyApplyCount: 0,
      directPayout: 0,
      easyApplyPayout: 0,
      totalPayout: 0,
      entries: 0,
      currency,
      studentsMap: new Map(),
      hasCustomRate: false,
      baseRates: resolveAcsRates(rateConfig, uid, ''),
    };
    emp.directCount += direct;
    emp.easyApplyCount += easy;
    emp.directPayout = r2(emp.directPayout + rowDirectPay);
    emp.easyApplyPayout = r2(emp.easyApplyPayout + rowEasyPay);
    emp.totalPayout = r2(emp.totalPayout + rowTotalPay);
    emp.entries += 1;
    if (rates.source !== 'default') emp.hasCustomRate = true;

    const empStu = emp.studentsMap.get(stuKey) || {
      studentKey: stuKey,
      studentName,
      whatsappGroup,
      directCount: 0,
      easyApplyCount: 0,
      directPayout: 0,
      easyApplyPayout: 0,
      totalPayout: 0,
      directRate: rates.directRate,
      easyApplyRate: rates.easyApplyRate,
      rateSource: rates.source,
    };
    if (!empStu.whatsappGroup && whatsappGroup) empStu.whatsappGroup = whatsappGroup;
    empStu.directCount += direct;
    empStu.easyApplyCount += easy;
    empStu.directPayout = r2(empStu.directPayout + rowDirectPay);
    empStu.easyApplyPayout = r2(empStu.easyApplyPayout + rowEasyPay);
    empStu.totalPayout = r2(empStu.totalPayout + rowTotalPay);
    empStu.directRate = rates.directRate;
    empStu.easyApplyRate = rates.easyApplyRate;
    empStu.rateSource = rates.source;
    emp.studentsMap.set(stuKey, empStu);

    employeeMap.set(empKey, emp);
  });

  const totalPayout = r2(directPayout + easyApplyPayout);
  const byEmployee = [...employeeMap.values()]
    .map(({ studentsMap, ...emp }) => {
      const paid = r2(Math.max(0, Number(paidMap[emp.uid] ?? paidMap[emp.name] ?? 0) || 0));
      return {
        ...emp,
        paid,
        balanceDue: r2(Math.max(0, emp.totalPayout - paid)),
        students: [...studentsMap.values()].sort((a, b) =>
          a.studentName.localeCompare(b.studentName)
        ),
      };
    })
    .sort((a, b) => b.totalPayout - a.totalPayout || a.name.localeCompare(b.name));

  const totalPaid =
    typeof paidByEmployee === 'number'
      ? r2(Math.max(0, paidByEmployee))
      : r2(byEmployee.reduce((s, e) => s + e.paid, 0));

  return {
    currency,
    entryCount: (logs || []).length,
    directCount,
    easyApplyCount,
    totalApplications: directCount + easyApplyCount,
    directPayout,
    easyApplyPayout,
    totalPayout,
    paid: totalPaid,
    balanceDue: r2(Math.max(0, totalPayout - totalPaid)),
    byStudent: [...studentMap.values()].sort((a, b) => b.totalPayout - a.totalPayout),
    byEmployee,
  };
}

/**
 * Build deduplicated `{ studentName, whatsappGroup }` suggestions combining
 * admin-configured `acsStudents` and previously logged ACS entries.
 */
export function extractStudentSuggestions(statuses = [], rateConfig = null) {
  const map = new Map();
  const add = (studentName, whatsappGroup) => {
    const name = String(studentName || '').trim();
    if (!name) return;
    const key = normalizeStudentKey(name);
    const existing = map.get(key);
    const wa = String(whatsappGroup || '').trim();
    if (!existing) {
      map.set(key, { studentName: name, whatsappGroup: wa });
    } else if (!existing.whatsappGroup && wa) {
      existing.whatsappGroup = wa;
    }
  };

  (rateConfig?.acsStudents || []).forEach(s => add(s?.studentName, s?.whatsappGroup));
  extractAcsLogsFromStatuses(statuses).forEach(l => add(l.studentName, l.whatsappGroup));

  return [...map.values()].sort((a, b) => a.studentName.localeCompare(b.studentName));
}

/** Human-readable compact summary of ACS application rows for tables & CSV. */
export function formatAcsAppsSummary(apps) {
  return (apps || [])
    .filter(a => a && String(a.studentName || '').trim())
    .map(a => {
      const name = String(a.studentName).trim();
      const wa = String(a.whatsappGroup || '').trim();
      const direct = toNonNegInt(a.directApplications);
      const easy = toNonNegInt(a.easyApply);
      return `${name}${wa ? ` (${wa})` : ''}: ${direct} direct, ${easy} easy`;
    })
    .join('; ');
}
