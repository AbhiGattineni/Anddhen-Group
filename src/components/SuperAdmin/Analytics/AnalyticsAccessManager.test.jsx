import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import AnalyticsAccessManager from './AnalyticsAccessManager';
import { listUsersWithRoles } from 'src/services/roles/roles';
import { setAnalyticsAccess } from 'src/services/analytics/projects';

jest.mock('src/services/connector/firebase', () => ({ db: {} }));
jest.mock('src/services/connector/functions', () => ({ callFunction: jest.fn() }));
jest.mock('src/services/roles/roles', () => ({
  ...jest.requireActual('src/services/roles/roles'),
  listUsersWithRoles: jest.fn(),
}));
jest.mock('src/services/analytics/projects', () => ({
  ...jest.requireActual('src/services/analytics/projects'),
  setAnalyticsAccess: jest.fn(),
}));

const users = [
  { id: 'a', full_name: 'Asha', email_id: 'a@x.com', role: 'employee', cardAccess: ['jira'] },
  {
    id: 'b',
    full_name: 'Ben',
    email_id: 'b@x.com',
    role: 'employee',
    cardAccess: ['analytics'],
    analyticsProjects: ['indimitra'],
  },
  { id: 'c', full_name: 'Cara', email_id: 'c@x.com', role: 'admin' },
];

beforeEach(() => {
  listUsersWithRoles.mockResolvedValue(users);
  setAnalyticsAccess.mockReset().mockResolvedValue();
});

it('lists non-admins with their current access and projects', async () => {
  render(<AnalyticsAccessManager />);
  expect(await screen.findByText('Ben')).toBeInTheDocument();
  expect(screen.queryByText('Cara')).toBeNull();
  expect(screen.getByLabelText('Website Analytics access for Ben')).toBeChecked();
  expect(screen.getByLabelText('Website Analytics access for Asha')).not.toBeChecked();
});

it('grants access with projects in one save, keeping other cards', async () => {
  render(<AnalyticsAccessManager />);
  fireEvent.click(await screen.findByLabelText('Website Analytics access for Asha'));
  // Defaults to every project; narrow to Anddhen only.
  fireEvent.click(document.getElementById('wa-a-indimitra'));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(setAnalyticsAccess).toHaveBeenCalledWith('a', ['jira'], true, ['anddhen'])
  );
});

it('revokes access', async () => {
  render(<AnalyticsAccessManager />);
  fireEvent.click(await screen.findByLabelText('Website Analytics access for Ben'));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(setAnalyticsAccess).toHaveBeenCalledWith('b', ['analytics'], false, ['indimitra'])
  );
});
