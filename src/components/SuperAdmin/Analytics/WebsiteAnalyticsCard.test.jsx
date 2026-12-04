import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from 'react-query';
import WebsiteAnalyticsCard from './WebsiteAnalyticsCard';
import { useRole } from 'src/services/roles/RoleContext';
import { fetchWebsiteAnalytics } from 'src/services/analytics/projects';

jest.mock('src/services/roles/RoleContext', () => ({ useRole: jest.fn() }));
jest.mock('src/services/connector/firebase', () => ({ db: {} }));
jest.mock('src/services/connector/functions', () => ({ callFunction: jest.fn() }));
jest.mock('src/services/analytics/projects', () => ({
  ...jest.requireActual('src/services/analytics/projects'),
  fetchWebsiteAnalytics: jest.fn(),
}));
// ResponsiveContainer measures nothing in jsdom; the chart itself isn't under test.
jest.mock('recharts', () => {
  const actual = jest.requireActual('recharts');
  // eslint-disable-next-line react/prop-types
  return { ...actual, ResponsiveContainer: ({ children }) => <div>{children}</div> };
});

const report = {
  configured: true,
  totals: {
    activeUsers: 1200,
    newUsers: 900,
    sessions: 1500,
    screenPageViews: 4200,
    averageSessionDuration: 95,
    bounceRate: 0.4,
  },
  previous: {
    activeUsers: 1000,
    newUsers: 900,
    sessions: 1400,
    screenPageViews: 4000,
    averageSessionDuration: 90,
    bounceRate: 0.5,
  },
  daily: [{ date: '2026-12-01', users: 40, views: 120 }],
  topPages: [{ path: '/services', views: 300 }],
  topSources: [{ channel: 'Organic Search', sessions: 800 }],
};

const renderCard = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <WebsiteAnalyticsCard />
      </MemoryRouter>
    </QueryClientProvider>
  );

const roleWith = (role, analyticsProjects) =>
  useRole.mockReturnValue({
    role,
    analyticsProjects,
    isAtLeast: r => ['admin', 'superadmin'].includes(role) || r === 'employee',
  });

beforeEach(() => {
  fetchWebsiteAnalytics.mockReset();
  localStorage.clear();
});

it('shows only the projects an employee was assigned', async () => {
  roleWith('employee', ['indimitra']);
  fetchWebsiteAnalytics.mockResolvedValue(report);
  renderCard();
  expect(screen.queryByRole('button', { name: 'Anddhen' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Indimitra' })).toBeInTheDocument();
  expect(await screen.findByText('1,200')).toBeInTheDocument();
  expect(screen.getByText('/services')).toBeInTheDocument();
  expect(fetchWebsiteAnalytics).toHaveBeenCalledWith('indimitra', 28, {}, 10);
});

it('tells an unassigned employee to ask for projects', () => {
  roleWith('employee', []);
  renderCard();
  expect(screen.getByText(/No projects have been assigned to you yet/)).toBeInTheDocument();
  expect(fetchWebsiteAnalytics).not.toHaveBeenCalled();
});

it('lets admins switch projects and ranges', async () => {
  roleWith('admin', []);
  fetchWebsiteAnalytics.mockResolvedValue(report);
  renderCard();
  await screen.findByText('1,200');
  fireEvent.click(screen.getByRole('button', { name: 'Indimitra' }));
  fireEvent.change(screen.getByLabelText('Date range'), { target: { value: '7' } });
  await waitFor(() => expect(fetchWebsiteAnalytics).toHaveBeenCalledWith('indimitra', 7, {}, 10));
});

it('applies a filter when a breakdown row is clicked', async () => {
  roleWith('admin', []);
  fetchWebsiteAnalytics.mockResolvedValue(report);
  renderCard();
  fireEvent.click(await screen.findByText('Organic Search'));
  await waitFor(() =>
    expect(fetchWebsiteAnalytics).toHaveBeenCalledWith(
      'anddhen',
      28,
      { channel: 'Organic Search' },
      10
    )
  );
});

it('offers admins a property-ID field when a project is not connected', async () => {
  roleWith('admin', []);
  fetchWebsiteAnalytics.mockResolvedValue({ configured: false });
  renderCard();
  expect(await screen.findByLabelText('Anddhen GA4 property ID')).toBeInTheDocument();
});
