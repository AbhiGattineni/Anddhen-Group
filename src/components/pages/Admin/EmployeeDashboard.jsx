import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from 'src/hooks/useAuth';
import AssignCards from './AssignCards';
import HappinessIndex from './HappinessIndex';
import { useRole } from 'src/services/roles/RoleContext';
import { visibleCards } from 'src/services/roles/cards';
import { ROLE_LABELS } from 'src/services/roles/roles';
import { hasSubmittedHappinessToday, todayDateStr } from 'src/services/happiness/happinessIndex';
import './Dashboard.css';

/**
 * The one dashboard, for employees and admins alike: a grid of the cards this
 * person may open. Admins and above see every card; employees see the ones a
 * super admin granted them under Roles & Access → Card Access.
 *
 * Prompts signed-in users once per day for their 1–5 Happiness Index rating
 * (and optional review) and stores it in Firestore `happiness_index`.
 */
export const EmployeeDashboard = () => {
  const { user } = useAuth();
  const { role, cards } = useRole();
  const [search, setSearch] = useState('');
  const [showHappinessPrompt, setShowHappinessPrompt] = useState(false);

  const uid = user?.uid || '';

  useEffect(() => {
    if (!uid) return undefined;
    let alive = true;
    const skipKey = `happiness_dismissed_${uid}_${todayDateStr()}`;
    try {
      if (window.sessionStorage?.getItem(skipKey) === '1') return undefined;
    } catch (_) {
      /* storage unavailable */
    }
    hasSubmittedHappinessToday(uid)
      .then(alreadyDone => {
        if (alive && !alreadyDone) setShowHappinessPrompt(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [uid]);

  const handleCloseHappiness = () => {
    setShowHappinessPrompt(false);
    if (uid) {
      try {
        window.sessionStorage?.setItem(`happiness_dismissed_${uid}_${todayDateStr()}`, '1');
      } catch (_) {
        /* ignore */
      }
    }
  };

  const myPlates = useMemo(() => visibleCards(role, cards), [role, cards]);

  const searchedPlates = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return myPlates;
    return myPlates.filter(
      plate =>
        plate.child.toLowerCase().includes(query) ||
        plate.route.toLowerCase().includes(query) ||
        (plate.desc || '').toLowerCase().includes(query)
    );
  }, [myPlates, search]);

  return (
    <div className="dash-wrap container-fluid px-3 px-md-5">
      <HappinessIndex
        open={showHappinessPrompt}
        handleClose={handleCloseHappiness}
        onSubmitted={() => setShowHappinessPrompt(false)}
      />

      <div className="dash-header d-flex flex-wrap justify-content-between align-items-end gap-3">
        <div>
          <h1 className="dash-title h3">Dashboard</h1>
          <p className="dash-subtitle mb-0">
            Signed in as <span className="fw-semibold">{ROLE_LABELS[role] || role}</span> ·{' '}
            {myPlates.length} section{myPlates.length === 1 ? '' : 's'}
          </p>
        </div>
        {myPlates.length > 0 && (
          <div className="dash-search w-100" style={{ maxWidth: 420 }}>
            <i className="bi bi-search"></i>
            <input
              type="search"
              className="form-control"
              placeholder="Search sections…"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
        )}
      </div>

      {myPlates.length === 0 ? (
        <div className="dash-empty">
          No sections have been assigned to you yet. Ask a Super Admin to grant you access under
          Roles &amp; Access → Card Access.
        </div>
      ) : (
        <AssignCards adminPlates={searchedPlates} />
      )}
    </div>
  );
};
