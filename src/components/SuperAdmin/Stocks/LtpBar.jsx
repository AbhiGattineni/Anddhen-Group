import React from 'react';
import PropTypes from 'prop-types';
import { fmtAsOf } from 'src/services/stocks/livePrices';
import { useAuth } from 'src/hooks/useAuth';

/** "Prices as of … · Refresh LTP" strip shared by the Stocks tabs. */
export default function LtpBar({ live, canRefresh: allowed, onLogin }) {
  // Refreshing needs a signed-in user (the public page shows the saved prices).
  const { user } = useAuth();
  const canRefresh = !!allowed && !!user;
  return (
    <div className="ltp-bar">
      <span>
        <i className="bi bi-graph-up-arrow me-1" />
        Live prices (LTP) as of <strong>{fmtAsOf(live.fetchedAt)}</strong>
        <span className="text-muted"> · auto-updates 7:30 AM &amp; 4:30 PM IST</span>
      </span>
      {live.note && <span className="text-muted">{live.note}</span>}
      {live.error && <span className="text-danger">{live.error}</span>}
      {!live.loading && live.missing && live.missing.length > 0 && (
        <span className="text-warning-emphasis">
          No price for: {live.missing.slice(0, 6).join(', ')}
          {live.missing.length > 6 ? ` +${live.missing.length - 6} more` : ''}
        </span>
      )}
      <button
        type="button"
        className="btn btn-sm stk-btn-ghost"
        disabled={live.loading || (!canRefresh && !onLogin)}
        onClick={canRefresh ? live.refresh : onLogin}
        title={canRefresh ? 'Fetch the latest prices now' : 'Log in to refresh prices'}
      >
        <i className={`bi bi-arrow-clockwise me-1${live.loading ? ' ltp-spin' : ''}`} />
        {live.loading ? 'Updating…' : 'Refresh LTP'}
      </button>
    </div>
  );
}

LtpBar.propTypes = {
  live: PropTypes.shape({
    fetchedAt: PropTypes.number,
    note: PropTypes.string,
    error: PropTypes.string,
    loading: PropTypes.bool,
    refresh: PropTypes.func,
    missing: PropTypes.arrayOf(PropTypes.string),
  }).isRequired,
  canRefresh: PropTypes.bool,
  onLogin: PropTypes.func,
};
