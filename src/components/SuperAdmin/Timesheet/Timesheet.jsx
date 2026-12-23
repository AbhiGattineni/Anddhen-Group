import React from 'react';
import { useAuth } from 'src/hooks/useAuth';
import DailyStatus from 'src/components/pages/Admin/DailyStatus';
import './Timesheet.css';

/**
 * Timesheet — unified workspace matching the Stocks page aesthetic:
 *   - Log Work (Daily status, Jira tickets, ACS job applications, ATI stock trades)
 *   - My Payouts (ACS job application earnings + ATI post-tax trading payouts)
 *   - History & Calendar (Submitted timesheets & attendance)
 */
export default function Timesheet() {
  const { user } = useAuth();

  return (
    <div className="tsh-wrap container-fluid px-3 px-md-4">
      {!user ? (
        <div className="tsh-card text-muted">Sign in to submit your timesheet.</div>
      ) : (
        <DailyStatus />
      )}
    </div>
  );
}
