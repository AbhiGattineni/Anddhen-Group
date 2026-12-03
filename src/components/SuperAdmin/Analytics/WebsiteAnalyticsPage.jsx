import React, { useState } from 'react';
import { useRole } from 'src/services/roles/RoleContext';
import { ROLES } from 'src/services/roles/roles';
import WebsiteAnalyticsCard from './WebsiteAnalyticsCard';
import AnalyticsAccessManager from './AnalyticsAccessManager';
import 'src/components/pages/Admin/Dashboard.css';

/**
 * The Website Analytics card (route: `analytics`). Everyone with the card sees
 * the numbers for their projects; admins also get an Access tab to choose who
 * can open the card and which projects each person sees.
 */
const WebsiteAnalyticsPage = () => {
  const { isAtLeast } = useRole();
  const canManage = isAtLeast(ROLES.ADMIN);
  const [tab, setTab] = useState('analytics');

  return (
    <div className="dash-wrap container-fluid px-3 px-md-5">
      <div className="dash-header d-flex flex-wrap justify-content-between align-items-end gap-3">
        <div>
          <h1 className="dash-title h3">Website Analytics</h1>
          <p className="dash-subtitle mb-0">
            Traffic for Anddhen and Indimitra
            {canManage ? ', and who can see it.' : ' — the projects you’ve been given.'}
          </p>
        </div>
        {canManage && (
          <div className="btn-group" role="tablist" aria-label="Website Analytics view">
            {[
              ['analytics', 'Analytics', 'bi-bar-chart-line'],
              ['access', 'Access', 'bi-people'],
            ].map(([key, label, icon]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                className={`btn ${tab === key ? 'btn-primary' : 'btn-outline-primary'}`}
                onClick={() => setTab(key)}
              >
                <i className={`bi ${icon} me-1`}></i>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      {canManage && tab === 'access' ? <AnalyticsAccessManager /> : <WebsiteAnalyticsCard />}
    </div>
  );
};

export default WebsiteAnalyticsPage;
