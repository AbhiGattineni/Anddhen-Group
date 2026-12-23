import React, { useState } from 'react';
import PropTypes from 'prop-types';
import { Modal } from 'react-bootstrap';
import { useQueryClient } from 'react-query';
import { auth } from '../../../services/Authentication/firebase';
import { submitHappinessRating } from '../../../services/happiness/happinessIndex';

const RATINGS = [
  { value: 1, label: 'Very Unhappy', emoji: '😞', color: '#dc2626' },
  { value: 2, label: 'Not Great', emoji: '🙁', color: '#ea580c' },
  { value: 3, label: 'Okay', emoji: '😐', color: '#d97706' },
  { value: 4, label: 'Happy', emoji: '🙂', color: '#16a34a' },
  { value: 5, label: 'Very Happy', emoji: '😄', color: '#4f46e5' },
];

/**
 * Daily Employee Satisfaction / Happiness Index prompt shown when signing in
 * to the Employee Dashboard (once per day). Stores a 1–5 rating and optional
 * review in Firestore `happiness_index`.
 */
const HappinessIndex = ({ open, handleClose, onSubmitted }) => {
  const [score, setScore] = useState(5);
  const [review, setReview] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const queryClient = useQueryClient();

  const user = auth.currentUser;
  const activeRating = RATINGS.find(r => r.value === score) || RATINGS[4];

  const handleSubmit = async e => {
    e.preventDefault();
    if (!user?.uid) {
      setSubmitError('Please sign in to submit your rating.');
      return;
    }
    setSubmitting(true);
    setSubmitError('');
    try {
      await submitHappinessRating({
        uid: user.uid,
        fullName: user.displayName || '',
        email: user.email || '',
        score,
        review,
      });
      queryClient.invalidateQueries('happiness');
      onSubmitted?.();
      handleClose();
      setScore(5);
      setReview('');
    } catch (err) {
      setSubmitError(err?.message || 'Could not save your rating. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal show={open} onHide={handleClose} centered size="md">
      <form onSubmit={handleSubmit}>
        <Modal.Header closeButton className="border-0 pb-1">
          <div>
            <Modal.Title className="h5 fw-bold mb-0">How are you feeling today?</Modal.Title>
            <div className="text-muted small">
              Quick daily check-in — rate your experience out of 5 and leave an optional review.
            </div>
          </div>
        </Modal.Header>

        <Modal.Body className="pt-2">
          <div
            className="d-flex justify-content-between gap-2 my-3"
            role="radiogroup"
            aria-label="Rate your satisfaction out of 5"
          >
            {RATINGS.map(r => {
              const selected = score === r.value;
              return (
                <button
                  key={r.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={`${r.value} out of 5 — ${r.label}`}
                  onClick={() => setScore(r.value)}
                  className="btn flex-fill py-2 px-1 d-flex flex-column align-items-center"
                  style={{
                    borderRadius: 12,
                    border: selected ? `2px solid ${r.color}` : '1px solid #e2e8f0',
                    background: selected ? '#eef2ff' : '#f8fafc',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <span style={{ fontSize: '1.6rem', lineHeight: 1.2 }}>{r.emoji}</span>
                  <span className="fw-bold small mt-1" style={{ color: '#0f172a' }}>
                    {r.value} / 5
                  </span>
                </button>
              );
            })}
          </div>

          <div className="text-center mb-3">
            <span
              className="badge rounded-pill px-3 py-1"
              style={{ background: '#eef2ff', color: '#3730a3', fontSize: '0.82rem' }}
            >
              {activeRating.value} / 5 · {activeRating.label}
            </span>
          </div>

          <div>
            <label htmlFor="happiness-review" className="form-label small fw-semibold text-muted">
              Review / Feedback (Optional)
            </label>
            <textarea
              id="happiness-review"
              rows={3}
              className="form-control"
              placeholder="Share what's going well or anything the team can improve…"
              value={review}
              onChange={e => setReview(e.target.value)}
              maxLength={1000}
              style={{ borderRadius: 10 }}
            />
          </div>

          {submitError && (
            <div className="alert alert-danger py-2 small mt-3 mb-0" role="alert">
              {submitError}
            </div>
          )}
        </Modal.Body>

        <Modal.Footer className="border-0 pt-0 d-flex justify-content-between">
          <button
            type="button"
            className="btn btn-sm btn-link text-muted text-decoration-none"
            onClick={handleClose}
            disabled={submitting}
          >
            Skip for now
          </button>
          <button
            type="submit"
            className="btn btn-primary px-4"
            disabled={submitting || !user?.uid}
            style={{ borderRadius: 10 }}
          >
            {submitting ? 'Saving…' : 'Submit Rating'}
          </button>
        </Modal.Footer>
      </form>
    </Modal>
  );
};

HappinessIndex.propTypes = {
  open: PropTypes.bool.isRequired,
  handleClose: PropTypes.func.isRequired,
  onSubmitted: PropTypes.func,
};

export default HappinessIndex;
