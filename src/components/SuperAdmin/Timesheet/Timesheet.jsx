import React from 'react';
import { useAuth } from 'src/hooks/useAuth';
import DailyStatus from 'src/components/pages/Admin/DailyStatus';
import './Timesheet.css';

/**
 * Timesheet = the daily status & ATI trade log. Each working-day entry names
 * the Jira tickets worked on (or, for ATI part-timers, logs India/US stock
 * trades that sync directly to the Stocks page under their alias).
 */
export default function Timesheet() {
  const { user } = useAuth();

  return (
    <div className="tsh-wrap container-fluid px-3 px-md-5">
      <div className="tsh-header">
        <div>
          <h1 className="tsh-title h3">Timesheet</h1>
          <p className="tsh-subtitle">
            Submit your daily status, Jira tickets, or ATI stock trades (automatically synced to
            Stocks).
          </p>
        </div>
      </div>
      {!user ? <p className="text-muted">Sign in to submit your timesheet.</p> : <DailyStatus />}
    </div>
  );
}
