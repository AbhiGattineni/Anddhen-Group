import React from 'react';
import PropTypes from 'prop-types';

const ICON = {
  strong: 'bi-rocket-takeoff',
  positive: 'bi-graph-up-arrow',
  neutral: 'bi-dash-circle',
  weak: 'bi-exclamation-triangle',
  avoid: 'bi-x-octagon',
  nodata: 'bi-hourglass-split',
};

/** Verdict card for the selected company + quarter (see services/stocks/recommend.js). */
const Recommendation = ({ result, company, quarter, prevQuarter }) => {
  const { verdict, score, positives, negatives, rows } = result;
  const scored = rows.filter(r => r.score != null).length;
  // Gauge position: score -1..1 -> 0..100%
  const pos = score == null ? null : Math.round(((score + 1) / 2) * 100);
  return (
    <div className={`rec-card rec-${verdict.key}`}>
      <div className="rec-head">
        <span className="rec-icon">
          <i className={`bi ${ICON[verdict.key]}`} />
        </span>
        <div className="flex-grow-1">
          <div className="rec-kicker">
            Recommendation · {company.name}
            {quarter ? ` · ${quarter}` : ''}
          </div>
          <div className="rec-verdict">{verdict.label}</div>
        </div>
        {score != null && (
          <div className="rec-score" title="Average parameter score, from −100 to +100">
            {score > 0 ? '+' : ''}
            {Math.round(score * 100)}
          </div>
        )}
      </div>

      {pos != null && (
        <div className="rec-gauge" aria-hidden>
          <span className="rec-gauge-dot" style={{ left: `${pos}%` }} />
        </div>
      )}
      <p className="rec-advice">{verdict.advice}</p>

      {(positives.length > 0 || negatives.length > 0) && (
        <div className="rec-reasons">
          {positives.length > 0 && (
            <ul>
              {positives.map(n => (
                <li key={n.text} className="pos">
                  <i className="bi bi-check-circle-fill" />
                  {n.text}
                </li>
              ))}
            </ul>
          )}
          {negatives.length > 0 && (
            <ul>
              {negatives.map(n => (
                <li key={n.text} className="neg">
                  <i className="bi bi-x-circle-fill" />
                  {n.text}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="rec-foot">
        {scored} of {rows.length} parameters scored
        {prevQuarter ? ` · compared with ${prevQuarter}` : ' · no earlier quarter to compare'}.
        Rule-based on your Parameters — not investment advice.
      </div>
    </div>
  );
};

Recommendation.propTypes = {
  result: PropTypes.object.isRequired,
  company: PropTypes.object.isRequired,
  quarter: PropTypes.string,
  prevQuarter: PropTypes.string,
};

export default Recommendation;
