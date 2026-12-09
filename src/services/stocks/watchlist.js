/**
 * Shared stock watchlist: one entry per Company Analysis company, recording
 * who added it (Trade Journal alias), the day, and that day's price for one
 * share. Entries are created only by the addToWatchlist Cloud Function, which
 * fetches the price itself; everyone signed in can read them.
 *
 *  stockWatchlist/{companyId}  { companyId, companyName, symbol, price, currency,
 *                                addedAt (ms), addedDay 'YYYY-MM-DD' IST, aliasId, alias }
 */
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../connector/firebase';
import { callFunction } from 'src/services/connector/functions';
import { ensureMyAlias } from './tradeJournal';

/** Live map of companyId -> watchlist entry. Returns an unsubscribe fn. */
export function subscribeWatchlist(onChange, onError) {
  return onSnapshot(
    collection(db, 'stockWatchlist'),
    snap => {
      const map = {};
      snap.forEach(d => {
        map[d.id] = d.data();
      });
      onChange(map);
    },
    onError
  );
}

/** Add a company to the watchlist at today's price (server-fetched). */
export async function addToWatchlist(uid, companyId) {
  await ensureMyAlias(uid); // the entry is shown under the user's alias
  return callFunction('addToWatchlist', { companyId });
}
