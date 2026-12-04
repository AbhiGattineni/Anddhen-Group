/**
 * Website analytics — which internal projects (sites) a user may see on the
 * dashboard's Analytics card, and the client for the `websiteAnalytics`
 * Cloud Function that reads GA4.
 *
 * Two grants work together, both on User/{uid}:
 *   - `cardAccess` must include `analytics` (the card itself, see cards.js)
 *   - `analyticsProjects` lists the projects whose numbers they may see
 * Admins and above see every project. The Cloud Function enforces the same
 * check server-side, so this module only shapes the UI.
 *
 * Keep ANALYTICS_PROJECTS keys in step with functions/index.js.
 */
import { doc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../connector/firebase';
import { callFunction } from '../connector/functions';
import { hasAllCards, normalizeCards } from '../roles/cards';

export const ANALYTICS_CARD = 'analytics';

export const ANALYTICS_PROJECTS = [
  { key: 'anddhen', label: 'Anddhen', url: 'https://anddhen.com' },
  { key: 'indimitra', label: 'Indimitra', url: 'https://indimitra.com' },
];

export const ANALYTICS_RANGES = [1, 7, 14, 28, 90, 180, 365];

const PROJECT_KEYS = ANALYTICS_PROJECTS.map(p => p.key);

export const projectLabel = key => ANALYTICS_PROJECTS.find(p => p.key === key)?.label || key;

/** Coerce a stored value into a clean, de-duplicated list of known project keys. */
export function normalizeProjects(value) {
  const raw = Array.isArray(value) ? value : [];
  return PROJECT_KEYS.filter(key => raw.includes(key));
}

/** The projects this person may view, in catalog order. */
export function visibleProjects(role, projects) {
  if (hasAllCards(role)) return ANALYTICS_PROJECTS;
  const allowed = normalizeProjects(projects);
  return ANALYTICS_PROJECTS.filter(p => allowed.includes(p.key));
}

/**
 * Replace a user's analytics projects. Authorization is enforced by
 * firestore.rules (admin-or-above, never self).
 */
export async function setUserAnalyticsProjects(uid, projects) {
  await updateDoc(doc(db, 'User', uid), {
    analyticsProjects: normalizeProjects(projects),
    updatedAt: serverTimestamp(),
  });
}

/**
 * Grant or revoke the Website Analytics card for one user, together with the
 * projects they may see, in a single write. Their other card grants are kept.
 * Revoking the card also clears their projects.
 */
export async function setAnalyticsAccess(uid, currentCards, enabled, projects) {
  const others = normalizeCards(currentCards).filter(key => key !== ANALYTICS_CARD);
  await updateDoc(doc(db, 'User', uid), {
    cardAccess: normalizeCards(enabled ? [...others, ANALYTICS_CARD] : others),
    analyticsProjects: enabled ? normalizeProjects(projects) : [],
    updatedAt: serverTimestamp(),
  });
}

/** Save the GA4 property ID for a project (admin-only via rules). */
export async function setProjectProperty(project, propertyId) {
  await setDoc(
    doc(db, 'analyticsConfig', 'properties'),
    { [project]: String(propertyId).trim(), updatedAt: serverTimestamp() },
    { merge: true }
  );
}

/**
 * Fetch a project's report. `range` is either { days } or { startDate, endDate }
 * (YYYY-MM-DD); `filters` may hold device/country/channel/browser/page.
 */
export function fetchWebsiteAnalytics(project, range, filters = {}, limit = 10) {
  const r = typeof range === 'number' ? { days: range } : range || {};
  return callFunction('websiteAnalytics', { project, ...r, filters, limit });
}
