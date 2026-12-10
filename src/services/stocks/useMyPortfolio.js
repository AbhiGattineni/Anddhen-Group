import { useEffect, useState } from 'react';
import { useAuth } from 'src/hooks/useAuth';
import { getMyAlias, subscribeMyHoldings } from './tradeJournal';

/**
 * The signed-in user's portfolio identity: their alias (`me`: undefined while
 * loading, null when they have none yet) and their private quantities
 * (`holdings`: { tradeId: quantity }, readable only by them).
 */
export function useMyPortfolio() {
  const { user } = useAuth();
  const [me, setMe] = useState(undefined);
  const [holdings, setHoldings] = useState({});

  useEffect(() => {
    if (!user) {
      setMe(null);
      return;
    }
    setMe(undefined);
    getMyAlias(user.uid)
      .then(a => setMe(a || null))
      .catch(() => setMe(null));
  }, [user]);

  useEffect(() => {
    if (!user) {
      setHoldings({});
      return undefined;
    }
    return subscribeMyHoldings(user.uid, setHoldings, () => setHoldings({}));
  }, [user]);

  return { user, me, setMe, holdings };
}
