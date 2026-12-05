import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { logout } from '../../services/Authentication/Logout';
import useAuthStore from '../../services/store/globalStore';
import { useAuth } from 'src/hooks/useAuth';
import { useRole } from 'src/services/roles/RoleContext';
import { ROLES, hasAtLeast } from 'src/services/roles/roles';
import { SITE_SUBSIDIARIES } from './siteNav';
import 'bootstrap-icons/font/bootstrap-icons.css';
import './SiteChrome.css';

const LINKS = [
  { to: '/', label: 'Home', end: true },
  { to: '/about', label: 'About' },
  { to: '/contact', label: 'Contact' },
];

/**
 * Site header, styled to match the subsidiary pages: frosted light surface,
 * the blue → cyan → indigo accent, and a Subsidiaries menu of icon tiles.
 */
function Navbar() {
  const [menuOpen, setMenuOpen] = useState(false); // mobile panel
  const [subsOpen, setSubsOpen] = useState(false); // desktop Subsidiaries menu
  const [scrolled, setScrolled] = useState(false);
  const subsRef = useRef(null);
  const closeTimer = useRef(null);
  const location = useLocation();
  const { user } = useAuth();
  const { role } = useRole();

  // One dashboard for everyone with employee access and above.
  const dashboardTo = hasAtLeast(role, ROLES.EMPLOYEE) ? '/employeedashboard' : null;

  const setNewUser = useAuthStore(state => state.setParttimer_consent);
  const navigate = useNavigate();

  // Close everything whenever the route changes.
  useEffect(() => {
    setMenuOpen(false);
    setSubsOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Click outside / Escape closes the Subsidiaries menu.
  useEffect(() => {
    if (!subsOpen) return undefined;
    const onDown = e => {
      if (subsRef.current && !subsRef.current.contains(e.target)) setSubsOpen(false);
    };
    const onKey = e => e.key === 'Escape' && setSubsOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [subsOpen]);

  useEffect(() => () => clearTimeout(closeTimer.current), []);

  const openSubs = () => {
    clearTimeout(closeTimer.current);
    setSubsOpen(true);
  };
  // A short delay lets the pointer cross the gap between trigger and menu.
  const closeSubsSoon = () => {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setSubsOpen(false), 150);
  };

  const handleLogout = async () => {
    setMenuOpen(false);
    // Leave the protected page BEFORE auth clears. Signing out first would let
    // ProtectedRoute see a signed-out user still sitting on a guarded route and
    // send them to /login (recording it as preLoginPath) instead of home.
    navigate('/', { replace: true });
    try {
      await logout();
      setNewUser(false);
    } catch (error) {
      console.error(error);
    }
  };

  const onSubsidiaryPage = SITE_SUBSIDIARIES.some(s => location.pathname.startsWith(s.to));
  const linkClass = ({ isActive }) => `ag-nav-link${isActive ? ' is-active' : ''}`;

  const authActions = user ? (
    <>
      {dashboardTo && (
        <NavLink to={dashboardTo} className={linkClass}>
          <i className="bi bi-grid-1x2 me-1"></i>Dashboard
        </NavLink>
      )}
      <button type="button" onClick={handleLogout} className="ag-btn ag-btn-ghost">
        <i className="bi bi-box-arrow-right"></i>
        Logout
      </button>
    </>
  ) : (
    <Link to="/login" className="ag-btn ag-btn-primary">
      Login
      <i className="bi bi-arrow-right"></i>
    </Link>
  );

  return (
    <header className={`ag-header${scrolled ? ' is-scrolled' : ''}`}>
      <nav className="ag-nav container" aria-label="Main">
        <Link to="/" className="ag-brand" aria-label="Anddhen Group home">
          <span className="ag-brand-mark" aria-hidden="true">
            A
          </span>
          <span className="ag-brand-text">
            <span className="ag-brand-name">Anddhen</span>
            <span className="ag-brand-sub">Group</span>
          </span>
        </Link>

        {/* Desktop */}
        <div className="ag-nav-desktop">
          {LINKS.slice(0, 2).map(l => (
            <NavLink key={l.to} to={l.to} end={l.end} className={linkClass}>
              {l.label}
            </NavLink>
          ))}
          <div
            className="ag-subs"
            ref={subsRef}
            onMouseEnter={openSubs}
            onMouseLeave={closeSubsSoon}
          >
            <button
              type="button"
              className={`ag-nav-link ag-subs-trigger${onSubsidiaryPage ? ' is-active' : ''}`}
              aria-expanded={subsOpen}
              aria-haspopup="true"
              onClick={() => setSubsOpen(o => !o)}
            >
              Subsidiaries
              <i className={`bi bi-chevron-down ag-chevron${subsOpen ? ' is-open' : ''}`}></i>
            </button>
            {subsOpen && (
              <div className="ag-mega" role="menu">
                <div className="ag-mega-head">
                  <span className="ag-eyebrow">Our businesses</span>
                  <span className="ag-mega-sub">Seven businesses, one standard</span>
                </div>
                <div className="ag-mega-grid">
                  {SITE_SUBSIDIARIES.map(s => (
                    <NavLink
                      key={s.to}
                      to={s.to}
                      role="menuitem"
                      className={({ isActive }) => `ag-mega-item${isActive ? ' is-active' : ''}`}
                    >
                      <span className="ag-icon-tile">
                        <i className={`bi ${s.icon}`}></i>
                      </span>
                      <span>
                        <span className="ag-mega-title">{s.name}</span>
                        <span className="ag-mega-blurb">{s.blurb}</span>
                      </span>
                    </NavLink>
                  ))}
                </div>
              </div>
            )}
          </div>
          <NavLink to="/contact" className={linkClass}>
            Contact
          </NavLink>
          <span className="ag-nav-divider" aria-hidden="true"></span>
          {authActions}
        </div>

        {/* Mobile toggle */}
        <button
          type="button"
          className={`ag-burger${menuOpen ? ' is-open' : ''}`}
          onClick={() => setMenuOpen(o => !o)}
          aria-controls="ag-mobile-menu"
          aria-expanded={menuOpen}
          aria-label="Toggle navigation"
        >
          <span></span>
          <span></span>
          <span></span>
        </button>
      </nav>

      {/* Mobile panel */}
      <div id="ag-mobile-menu" className={`ag-mobile${menuOpen ? ' is-open' : ''}`}>
        <div className="container">
          {LINKS.map(l => (
            <NavLink key={l.to} to={l.to} end={l.end} className={linkClass}>
              {l.label}
            </NavLink>
          ))}
          <div className="ag-eyebrow mt-3 mb-2">Subsidiaries</div>
          <div className="ag-mobile-subs">
            {SITE_SUBSIDIARIES.map(s => (
              <NavLink
                key={s.to}
                to={s.to}
                className={({ isActive }) => `ag-mega-item${isActive ? ' is-active' : ''}`}
              >
                <span className="ag-icon-tile">
                  <i className={`bi ${s.icon}`}></i>
                </span>
                <span className="ag-mega-title">{s.short}</span>
              </NavLink>
            ))}
          </div>
          <div className="ag-mobile-actions">{authActions}</div>
        </div>
      </div>
    </header>
  );
}

export default Navbar;
