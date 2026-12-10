/**
 * Company logs: short notes anyone signed in can add about a company in
 * Company Analysis. Posted under the author's Trade Journal alias (never a uid).
 *   companyLogs/{id}  { companyId, text, aliasId, alias, createdAt }
 */
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { db } from '../connector/firebase';
import { ensureMyAlias } from './tradeJournal';

const COL = 'companyLogs';

export function subscribeCompanyLogs(companyId, onChange, onError) {
  if (!companyId) {
    onChange([]);
    return () => {};
  }
  return onSnapshot(
    query(collection(db, COL), where('companyId', '==', companyId)),
    snap => onChange(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
    onError
  );
}

export async function addCompanyLog(uid, companyId, text) {
  const me = await ensureMyAlias(uid);
  await addDoc(collection(db, COL), {
    companyId,
    text: text.trim().slice(0, 2000),
    aliasId: me.aliasId,
    alias: me.alias,
    createdAt: serverTimestamp(),
  });
  return me;
}

export const deleteCompanyLog = id => deleteDoc(doc(db, COL, id));
