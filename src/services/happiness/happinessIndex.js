/**
 * Employee Happiness Index service backed by Firestore `happiness_index`.
 *
 * Uses the exact field names read by HappinessIndexAdmin (`full_name`,
 * `happiness_score`, `description`, `date`) plus `user_id` & `email` so each
 * employee is prompted once per day upon landing in EmployeeDashboard and
 * their 1–5 rating + optional review are stored immediately.
 */
import { addDoc, collection, getDocs, query, serverTimestamp, where } from 'firebase/firestore';
import { db } from '../connector/firebase';

const COLLECTION = 'happiness_index';

/** Local YYYY-MM-DD date string. */
export function todayDateStr(d = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Check whether `uid` already submitted a happiness rating for `dateStr` (defaults to today). */
export async function hasSubmittedHappinessToday(uid, dateStr = todayDateStr()) {
  if (!uid) return true;
  const snap = await getDocs(query(collection(db, COLLECTION), where('user_id', '==', uid)));
  return snap.docs.some(d => {
    const data = d.data() || {};
    const recDate = typeof data.date === 'string' ? data.date.slice(0, 10) : '';
    return recDate === dateStr;
  });
}

/** Validate and save a 1–5 happiness rating + optional review to Firestore. */
export async function submitHappinessRating({
  uid,
  fullName = '',
  email = '',
  score,
  review = '',
  dateStr = todayDateStr(),
}) {
  if (!uid) throw new Error('Please sign in to submit your rating.');
  const numScore = Number(score);
  if (!Number.isInteger(numScore) || numScore < 1 || numScore > 5) {
    throw new Error('Please pick a rating between 1 and 5.');
  }
  const cleanReview = String(review || '')
    .trim()
    .slice(0, 1000);
  const displayName = String(fullName || email || 'Employee').trim();

  const payload = {
    user_id: uid,
    full_name: displayName,
    email: String(email || '').trim(),
    happiness_score: numScore,
    description: cleanReview,
    date: dateStr,
    createdAt: serverTimestamp(),
  };

  const ref = await addDoc(collection(db, COLLECTION), payload);
  return { id: ref.id, ...payload };
}
