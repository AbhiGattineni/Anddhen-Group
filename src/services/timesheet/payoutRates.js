/**
 * Cascading payout rate configuration for Timesheet & Team Timesheets.
 *
 * Stored in Firestore at `timesheetPayoutRates/config` (readable by all signed-in
 * employees so their Timesheet previews accurate earnings; writable only by
 * admins/superadmins per firestore.rules).
 *
 * Rate cascade order:
 *   ACS (job applications):
 *     1. Subsidiary default: directRate = ₹8, easyApplyRate = ₹4
 *     2. Student directory default (optional, per student)
 *     3. Part-timer override (per employee uid)
 *     4. Part-timer + student override (most specific)
 *   ATI (stock trading):
 *     1. Subsidiary default: taxRatePct = 15%, payoutRatePct = 20%
 *     2. Part-timer override (per employee uid)
 */
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../connector/firebase';

const COLLECTION = 'timesheetPayoutRates';
const CONFIG_ID = 'config';

export const DEFAULT_PAYOUT_CONFIG = {
  defaults: {
    ACS: { directRate: 8, easyApplyRate: 4, currency: 'INR' },
    ATI: { taxRatePct: 15, payoutRatePct: 20 },
  },
  overrides: {
    ACS: {},
    ATI: {},
  },
  acsStudents: [],
};

/** Normalize a student name into a stable lookup key (alphanumeric lowercase). */
export function normalizeStudentKey(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

const finiteOrNull = v => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** Merge stored Firestore config safely with defaults. */
export function mergePayoutConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const acsDef = src.defaults?.ACS || {};
  const atiDef = src.defaults?.ATI || {};
  return {
    defaults: {
      ACS: {
        directRate:
          finiteOrNull(acsDef.directRate) ?? DEFAULT_PAYOUT_CONFIG.defaults.ACS.directRate,
        easyApplyRate:
          finiteOrNull(acsDef.easyApplyRate) ?? DEFAULT_PAYOUT_CONFIG.defaults.ACS.easyApplyRate,
        currency: String(acsDef.currency || 'INR').toUpperCase(),
      },
      ATI: {
        taxRatePct:
          finiteOrNull(atiDef.taxRatePct) ?? DEFAULT_PAYOUT_CONFIG.defaults.ATI.taxRatePct,
        payoutRatePct:
          finiteOrNull(atiDef.payoutRatePct) ?? DEFAULT_PAYOUT_CONFIG.defaults.ATI.payoutRatePct,
      },
    },
    overrides: {
      ACS: src.overrides?.ACS && typeof src.overrides.ACS === 'object' ? src.overrides.ACS : {},
      ATI: src.overrides?.ATI && typeof src.overrides.ATI === 'object' ? src.overrides.ATI : {},
    },
    acsStudents: Array.isArray(src.acsStudents) ? src.acsStudents : [],
  };
}

/**
 * Resolve effective ACS per-application rates for an employee + student pair.
 * Cascade: Subsidiary default -> Student default -> Part-timer override -> Part-timer + Student override.
 */
export function resolveAcsRates(config, uid = '', studentName = '') {
  const cfg = mergePayoutConfig(config);
  let directRate = cfg.defaults.ACS.directRate;
  let easyApplyRate = cfg.defaults.ACS.easyApplyRate;
  let source = 'default';

  const studentKey = normalizeStudentKey(studentName);

  // 2. Optional student-level default from directory
  if (studentKey) {
    const dirMatch = cfg.acsStudents.find(s => normalizeStudentKey(s?.studentName) === studentKey);
    if (dirMatch) {
      const sd = finiteOrNull(dirMatch.defaultDirectRate);
      const se = finiteOrNull(dirMatch.defaultEasyApplyRate);
      if (sd !== null || se !== null) {
        if (sd !== null) directRate = sd;
        if (se !== null) easyApplyRate = se;
        source = 'student-default';
      }
    }
  }

  // 3. Part-timer level override
  const empOverride = uid ? cfg.overrides.ACS[uid] : null;
  if (empOverride && typeof empOverride === 'object') {
    const ed = finiteOrNull(empOverride.directRate);
    const ee = finiteOrNull(empOverride.easyApplyRate);
    if (ed !== null || ee !== null) {
      if (ed !== null) directRate = ed;
      if (ee !== null) easyApplyRate = ee;
      source = 'parttimer';
    }

    // 4. Part-timer + Student specific override (highest precedence)
    if (studentKey && empOverride.students && typeof empOverride.students === 'object') {
      const stuOverride =
        empOverride.students[studentKey] ||
        Object.values(empOverride.students).find(
          s => normalizeStudentKey(s?.studentName) === studentKey
        );
      if (stuOverride && typeof stuOverride === 'object') {
        const pd = finiteOrNull(stuOverride.directRate);
        const pe = finiteOrNull(stuOverride.easyApplyRate);
        if (pd !== null || pe !== null) {
          if (pd !== null) directRate = pd;
          if (pe !== null) easyApplyRate = pe;
          source = 'parttimer-student';
        }
      }
    }
  }

  return {
    directRate,
    easyApplyRate,
    currency: cfg.defaults.ACS.currency || 'INR',
    source,
  };
}

/**
 * Resolve effective ATI tax % and post-tax payout % for an employee.
 * Cascade: Subsidiary default (15% tax / 20% payout) -> Part-timer override.
 */
export function resolveAtiRates(config, uid = '') {
  const cfg = mergePayoutConfig(config);
  let taxRatePct = cfg.defaults.ATI.taxRatePct;
  let payoutRatePct = cfg.defaults.ATI.payoutRatePct;
  let source = 'default';

  const empOverride = uid ? cfg.overrides.ATI[uid] : null;
  if (empOverride && typeof empOverride === 'object') {
    const et = finiteOrNull(empOverride.taxRatePct);
    const ep = finiteOrNull(empOverride.payoutRatePct);
    if (et !== null || ep !== null) {
      if (et !== null) taxRatePct = et;
      if (ep !== null) payoutRatePct = ep;
      source = 'parttimer';
    }
  }

  return {
    taxRatePct,
    payoutRatePct,
    taxRate: taxRatePct / 100,
    payoutRate: payoutRatePct / 100,
    source,
  };
}

/** Load the payout rate config from Firestore (falls back to defaults if not set yet). */
export async function getPayoutRatesConfig() {
  const snap = await getDoc(doc(db, COLLECTION, CONFIG_ID));
  return mergePayoutConfig(snap.exists() ? snap.data() : null);
}

/** Save the full payout rate config to Firestore (admin/superadmin only). */
export async function savePayoutRatesConfig(config, updatedBy = '') {
  const clean = mergePayoutConfig(config);
  await setDoc(doc(db, COLLECTION, CONFIG_ID), {
    ...clean,
    updatedBy: String(updatedBy || ''),
    updatedAt: serverTimestamp(),
  });
  return clean;
}
