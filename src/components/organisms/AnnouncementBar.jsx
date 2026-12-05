import React from 'react';
import { Link } from 'react-router-dom';
import { SITE_SUBSIDIARIES } from './siteNav';
import './SiteChrome.css';

/** Slim navy bar above the header on public pages. */
const AnnouncementBar = () => (
  <div className="ag-announce" role="region" aria-label="Announcement">
    <div className="container ag-announce-inner">
      <span className="ag-announce-lead">
        <span className="ag-announce-strong">Anddhen Group</span>
        <span className="ag-announce-sep" aria-hidden="true">
          ◆
        </span>
        Seven businesses. One standard.
      </span>
      <span className="ag-announce-list" aria-label="Our businesses">
        {SITE_SUBSIDIARIES.map((s, i) => (
          <React.Fragment key={s.to}>
            {i > 0 && (
              <span className="ag-announce-sep" aria-hidden="true">
                ◆
              </span>
            )}
            <Link to={s.to}>{s.short}</Link>
          </React.Fragment>
        ))}
      </span>
      <span className="ag-announce-contact">
        <a href="tel:+919110736115">
          <i className="bi bi-telephone"></i> +91 91107 36115
        </a>
        <Link to="/contact" className="ag-announce-cta">
          Contact us <i className="bi bi-arrow-right"></i>
        </Link>
      </span>
    </div>
  </div>
);

export default AnnouncementBar;
