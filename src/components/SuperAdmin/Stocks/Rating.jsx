import React from 'react';
import PropTypes from 'prop-types';
import { ratingClass, ruleText, valueText } from 'src/services/stocks/ratings';

/** Coloured "7.5" (green ≥ 7, orange ≥ 4, red below), or "—" with hover reason. */
export function RatingBadge({ score, size, reason }) {
  if (score == null) {
    return (
      <span
        className={reason ? 'rating-na' : 'text-muted'}
        title={reason || 'Not enough data to rate'}
      >
        —
      </span>
    );
  }
  return (
    <span
      className={`rating-badge ${ratingClass(score)}${size === 'lg' ? ' lg' : ''}`}
      title="Anddhen rating out of 10"
    >
      {score.toFixed(1)}
      {size === 'lg' && <small>/10</small>}
    </span>
  );
}

RatingBadge.propTypes = {
  score: PropTypes.number,
  size: PropTypes.string,
  reason: PropTypes.string,
};

const STATUS = {
  good: { icon: 'bi-check-circle-fill', text: 'Meets target' },
  okay: { icon: 'bi-dash-circle-fill', text: 'Okay' },
  bad: { icon: 'bi-x-circle-fill', text: 'Below' },
  na: { icon: 'bi-circle', text: 'No data' },
  skip: { icon: 'bi-slash-circle', text: 'Skipped' },
};

/** Every parameter for one stock: value, target, result and points. */
export function RatingBreakdown({ result, loading }) {
  const { score, points, counted, checks, reason } = result;
  const good = checks.filter(c => c.status === 'good').length;
  const okay = checks.filter(c => c.status === 'okay').length;
  const bad = checks.filter(c => c.status === 'bad').length;
  return (
    <div className="ca-panel rating-panel">
      <div className="rating-head">
        <div>
          <h6 className="stk-card-title mb-1">Anddhen rating</h6>
          <p className="stk-card-sub mb-0">
            {score == null
              ? loading
                ? 'Loading fundamentals…'
                : `Not enough data yet (${counted} of ${checks.length} parameters).`
              : `${points} of ${counted} points · ${good} meet target · ${okay} okay · ${bad} below`}
          </p>
        </div>
        <RatingBadge score={score} size="lg" reason={loading ? '' : reason} />
      </div>
      {score == null && !loading && reason && (
        <div className="stk-reason-note">
          <i className="bi bi-info-circle me-2" />
          <span>{reason}</span>
        </div>
      )}
      <div className="table-responsive">
        <table className="table table-sm stk-table align-middle mb-0 rating-table">
          <thead>
            <tr>
              <th>Parameter</th>
              <th className="text-end">Value</th>
              <th>Target</th>
              <th>Result</th>
              <th className="text-end">Points</th>
            </tr>
          </thead>
          <tbody>
            {checks.map(c => (
              <tr key={c.param.key} className={`rt-${c.status}`}>
                <td>
                  <div className="fw-semibold">{c.param.name}</div>
                  {c.rule.note && <div className="small text-muted">{c.rule.note}</div>}
                </td>
                <td className="text-end text-nowrap tabular-nums">
                  {valueText(c.param, c.rule, c.metric)}
                  {c.why && c.status !== 'skip' && c.status !== 'na' && (
                    <div className="small text-muted">{c.why}</div>
                  )}
                </td>
                <td className="small text-nowrap">
                  {ruleText(c.param, c.rule)}
                  {c.rule.okay != null && (
                    <div className="text-muted">okay {ruleText(c.param, c.rule, c.rule.okay)}</div>
                  )}
                </td>
                <td className="small text-nowrap rt-status">
                  <i className={`bi ${STATUS[c.status].icon} me-1`} />
                  {c.status === 'skip' || c.status === 'na' ? c.why : STATUS[c.status].text}
                </td>
                <td className="text-end tabular-nums">{c.points == null ? '—' : c.points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small text-muted mt-2 mb-0">
        1 point when a parameter meets its target, ½ when it’s only okay. Rating = points ÷
        parameters with data × 10 (needs at least 4). Figures from Yahoo Finance, refreshed weekly;
        thresholds are set in Parameters. A screening aid, not investment advice.
      </p>
    </div>
  );
}

RatingBreakdown.propTypes = {
  result: PropTypes.shape({
    score: PropTypes.number,
    points: PropTypes.number,
    counted: PropTypes.number,
    checks: PropTypes.array,
    reason: PropTypes.string,
  }).isRequired,
  loading: PropTypes.bool,
};
