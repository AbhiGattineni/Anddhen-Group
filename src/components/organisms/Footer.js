import React from 'react';
import { Link } from 'react-router-dom';
import { SITE_SUBSIDIARIES } from './siteNav';
import './SiteChrome.css';

const SOCIALS = [
  { icon: 'bi-facebook', label: 'Facebook' },
  { icon: 'bi-linkedin', label: 'LinkedIn' },
  { icon: 'bi-github', label: 'GitHub' },
  { icon: 'bi-twitter-x', label: 'X (Twitter)' },
  { icon: 'bi-instagram', label: 'Instagram' },
  { icon: 'bi-youtube', label: 'YouTube' },
];

/**
 * Site footer, matching the subsidiary pages: deep slate surface with the
 * blue → cyan → indigo accent line, icon tiles and the same type scale.
 */
function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="ag-footer">
      <div className="ag-footer-glow" aria-hidden="true"></div>
      <div className="container position-relative">
        <div className="row g-4">
          <div className="col-lg-3">
            <Link to="/" className="ag-brand ag-brand-light" aria-label="Anddhen Group home">
              <span className="ag-brand-mark" aria-hidden="true">
                A
              </span>
              <span className="ag-brand-text">
                <span className="ag-brand-name">Anddhen</span>
                <span className="ag-brand-sub">Group</span>
              </span>
            </Link>
            <p className="ag-footer-about">
              Anddhen Group is a diversified parent company building and operating businesses in
              consulting, software, marketing, travel, investment, NRI services and philanthropy,
              with one standard of care across all of them.
            </p>
            <div className="ag-socials">
              {SOCIALS.map(s => (
                <a key={s.icon} href="/" aria-label={s.label} className="ag-social">
                  <i className={`bi ${s.icon}`}></i>
                </a>
              ))}
            </div>
          </div>

          <div className="col-6 col-lg-3">
            <h6 className="ag-footer-title">Our businesses</h6>
            <ul className="ag-footer-links">
              {SITE_SUBSIDIARIES.map(s => (
                <li key={s.to}>
                  <Link to={s.to}>
                    <i className={`bi ${s.icon}`}></i>
                    {s.short}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="col-6 col-lg-2">
            <h6 className="ag-footer-title">Company</h6>
            <ul className="ag-footer-links">
              <li>
                <Link to="/">Home</Link>
              </li>
              <li>
                <Link to="/about">About</Link>
              </li>
              <li>
                <Link to="/contact">Contact</Link>
              </li>
            </ul>
            <h6 className="ag-footer-title mt-4">Legal</h6>
            <ul className="ag-footer-links">
              <li>
                <Link to="/privacypolicy">Privacy Policy</Link>
              </li>
              <li>
                <Link to="/t-and-c">Terms &amp; Conditions</Link>
              </li>
              <li>
                <Link to="/refundpolicy">Refund Policy</Link>
              </li>
            </ul>
          </div>

          <div className="col-12 col-lg-4">
            <h6 className="ag-footer-title">Head office</h6>
            <ul className="ag-footer-contact">
              <li>
                <span className="ag-icon-tile ag-icon-tile-dark">
                  <i className="bi bi-geo-alt"></i>
                </span>
                <span>Jaggaiahpet, Andhra Pradesh, India</span>
              </li>
              <li>
                <span className="ag-icon-tile ag-icon-tile-dark">
                  <i className="bi bi-telephone"></i>
                </span>
                <a href="tel:+919110736115">+91 91107 36115</a>
              </li>
              <li>
                <span className="ag-icon-tile ag-icon-tile-dark">
                  <i className="bi bi-envelope"></i>
                </span>
                <a href="mailto:anddhenconsulting@gmail.com">anddhenconsulting@gmail.com</a>
              </li>
            </ul>
            <Link to="/contact" className="ag-btn ag-btn-primary mt-2">
              Contact us
              <i className="bi bi-arrow-right"></i>
            </Link>
          </div>
        </div>

        <div className="ag-footer-bottom">
          <span>© {year} Anddhen Group. All rights reserved.</span>
          <span className="ag-footer-bottom-links">
            <Link to="/privacypolicy">Privacy</Link>
            <Link to="/t-and-c">Terms</Link>
            <Link to="/refundpolicy">Refunds</Link>
          </span>
        </div>
      </div>
    </footer>
  );
}

export default Footer;
