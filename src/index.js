import React from 'react';
import { hydrate, render } from 'react-dom';
import './index.css';
import reportWebVitals from './reportWebVitals';
import { QueryClient, QueryClientProvider } from 'react-query';
import { ReactQueryDevtools } from 'react-query/devtools';

import '../node_modules/bootstrap/dist/css/bootstrap.min.css';
import '../node_modules/bootstrap/dist/js/bootstrap.bundle.min.js';
// After Bootstrap, so the responsive overrides win.
import './styles/responsive.css';
import { RouterProvider } from 'react-router-dom';
import router from './routes/routes';
import { HelmetProvider } from 'react-helmet-async';
import { DataProviderProvider } from './services/connector/ProviderContext';
import { RoleProvider } from './services/roles/RoleContext';
import { ThemeProvider } from '@mui/material/styles';
import { dashboardTheme } from './theme/siteThemes';
import './styles/brand.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      refetchOnMount: false,
      refetchOnReconnect: false,
      cacheTime: 300_000,
      staleTime: 10 * 1000,
      retry: 3,
    },
  },
});

const rootElement = document.getElementById('root');

const App = (
  <React.StrictMode>
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <DataProviderProvider>
          <RoleProvider>
            <ThemeProvider theme={dashboardTheme}>
              <RouterProvider router={router} />
            </ThemeProvider>
            <a
              href="https://wa.me/919110736115"
              className="d-flex justify-content-center align-items-center"
              style={{
                position: 'fixed',
                bottom: '20px',
                right: '20px',
                backgroundColor: '#25d366',
                color: '#fff',
                borderRadius: '50%',
                zIndex: 100,
                width: 'calc(2rem + 2vw)',
                height: 'calc(2rem + 2vw)',
                boxShadow: '2px 2px 3px #999',
              }}
              target="_blank"
              rel="noopener noreferrer"
            >
              <i
                className="bi bi-whatsapp"
                style={{
                  fontSize: 'calc(1.5rem + 1vw)', // Responsive font size
                }}
              ></i>
            </a>
            <ReactQueryDevtools initialIsOpen={false} />
          </RoleProvider>
        </DataProviderProvider>
      </QueryClientProvider>
    </HelmetProvider>
  </React.StrictMode>
);

if (rootElement.hasChildNodes()) {
  hydrate(App, rootElement);
} else {
  render(App, rootElement);
}

// Performance measurement
reportWebVitals();
