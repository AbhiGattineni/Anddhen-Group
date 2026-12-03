import React from 'react';
import WebsiteAnalyticsCard from './WebsiteAnalyticsCard';
import 'src/components/pages/Admin/Dashboard.css';

/** Full-page view of the Website Analytics card (route: `analytics`). */
const WebsiteAnalyticsPage = () => (
  <div className="dash-wrap container-fluid px-3 px-md-5">
    <div className="dash-header">
      <h1 className="dash-title h3">Website Analytics</h1>
      <p className="dash-subtitle mb-0">Traffic for the projects you&apos;ve been assigned.</p>
    </div>
    <WebsiteAnalyticsCard />
  </div>
);

export default WebsiteAnalyticsPage;
