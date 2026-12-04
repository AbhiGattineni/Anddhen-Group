import React from 'react';
import WebsiteAnalyticsCard from './WebsiteAnalyticsCard';
import 'src/components/pages/Admin/Dashboard.css';

/**
 * The Website Analytics card (route: `analytics`). Everyone with the card sees
 * the numbers for their projects. Who can open the card and which projects
 * they see is managed from the Roles & Access card, not here.
 */
const WebsiteAnalyticsPage = () => (
  <div className="dash-wrap container-fluid px-3 px-md-5">
    <div className="dash-header">
      <h1 className="dash-title h3">Website Analytics</h1>
      <p className="dash-subtitle mb-0">
        Traffic for Anddhen and Indimitra — filter, compare and customize the view.
      </p>
    </div>
    <WebsiteAnalyticsCard />
  </div>
);

export default WebsiteAnalyticsPage;
