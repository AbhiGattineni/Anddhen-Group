import React from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import Navbar from 'src/components/organisms/Navbar';
import Footer from 'src/components/organisms/Footer';
import AnnouncementBar from 'src/components/organisms/AnnouncementBar';
import { isPublicPath, publicTheme } from 'src/theme/siteThemes';

/**
 * Shell for every page. Public pages (home, about, contact, legal, auth and
 * each subsidiary's landing page) get the corporate theme, the announcement
 * bar and the `.ag-public` scope. Dashboards, portals and tools keep the
 * dashboard theme set in index.js and render exactly as before.
 */
const Layout = () => {
  const { pathname } = useLocation();
  const isPublic = isPublicPath(pathname);

  const page = (
    <div className={isPublic ? 'ag-public' : undefined}>
      {/* Navbar + content fill AT LEAST the full viewport, so the footer always
          starts at or below the 100vh fold (content-based when there's more). */}
      <div className="d-flex flex-column min-vh-100">
        {isPublic && <AnnouncementBar />}
        <Navbar />
        <main className="flex-grow-1">
          <Outlet />
        </main>
      </div>
      <Footer />
    </div>
  );

  return isPublic ? <ThemeProvider theme={publicTheme}>{page}</ThemeProvider> : page;
};

export default Layout;
