import React, { useRef, useState } from 'react';
import PropTypes from 'prop-types';
import { Modal } from 'react-bootstrap';
import { MAX_TICKET_PHOTOS, validateTicketPhoto } from 'src/services/jira/jiraBoard';

/**
 * Photo attachment picker, preview grid, and full-size lightbox for Jira tickets.
 *
 * Keeps existing attachments (`{ id, name, url, storagePath }`) and newly staged
 * local files (`{ id, name, previewUrl, file }`) together so users can attach
 * photos via file picker, drag-and-drop, or clipboard paste before hitting Save.
 */
export default function TicketPhotos({
  existing = [],
  pending = [],
  disabled = false,
  onAddFiles,
  onRemoveExisting,
  onRemovePending,
}) {
  const inputRef = useRef(null);
  const [dragActive, setDragActive] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [preview, setPreview] = useState(null);

  const totalCount = existing.length + pending.length;
  const remaining = Math.max(0, MAX_TICKET_PHOTOS - totalCount);

  const acceptFiles = fileList => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setPhotoError('');

    if (remaining <= 0) {
      setPhotoError(`You can attach up to ${MAX_TICKET_PHOTOS} photos per ticket.`);
      return;
    }

    const valid = [];
    const errors = [];
    files.forEach(file => {
      const err = validateTicketPhoto(file);
      if (err) {
        errors.push(err);
      } else if (valid.length < remaining) {
        valid.push(file);
      } else {
        errors.push(`Limit of ${MAX_TICKET_PHOTOS} photos reached; extra photos were skipped.`);
      }
    });

    if (errors.length) setPhotoError(errors[0]);
    if (valid.length) onAddFiles(valid);
  };

  const handleInputChange = e => {
    acceptFiles(e.target.files);
    // Reset so picking the same file again after removing it triggers onChange.
    e.target.value = '';
  };

  const handleDrop = e => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (disabled) return;
    acceptFiles(e.dataTransfer?.files);
  };

  const handlePaste = e => {
    if (disabled) return;
    const items = Array.from(e.clipboardData?.items || []);
    const images = items
      .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
      .map(item => item.getAsFile())
      .filter(Boolean);
    if (images.length) {
      e.preventDefault();
      acceptFiles(images);
    }
  };

  return (
    <div className="jira-photos mt-3" onPaste={handlePaste}>
      <div className="d-flex align-items-center justify-content-between mb-1">
        <label className="form-label fw-semibold mb-0" htmlFor="jira-photo-input">
          Photos
          {totalCount > 0 && (
            <span className="text-muted fw-normal ms-1">
              ({totalCount}/{MAX_TICKET_PHOTOS})
            </span>
          )}
        </label>
        <button
          type="button"
          className="btn btn-sm btn-outline-primary"
          disabled={disabled || remaining <= 0}
          onClick={() => inputRef.current?.click()}
        >
          <i className="bi bi-image me-1" />
          Add photo{remaining === 1 ? '' : 's'}
        </button>
      </div>

      <input
        ref={inputRef}
        id="jira-photo-input"
        type="file"
        accept="image/*"
        multiple
        className="d-none"
        disabled={disabled}
        onChange={handleInputChange}
        aria-label="Upload ticket photos"
      />

      <div
        className={`jira-photo-drop${dragActive ? ' active' : ''}${disabled ? ' disabled' : ''}`}
        onDragOver={e => {
          e.preventDefault();
          if (!disabled && !dragActive) setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        onClick={() => !disabled && remaining > 0 && inputRef.current?.click()}
        onKeyDown={e =>
          (e.key === 'Enter' || e.key === ' ') &&
          !disabled &&
          remaining > 0 &&
          inputRef.current?.click()
        }
        role="button"
        tabIndex={disabled ? -1 : 0}
      >
        <i className="bi bi-cloud-arrow-up me-2" />
        <span>
          {remaining > 0
            ? 'Click to choose photos, drag & drop, or paste a screenshot (PNG/JPG/WebP, max 10 MB)'
            : `Maximum ${MAX_TICKET_PHOTOS} photos attached`}
        </span>
      </div>

      {photoError && (
        <div className="text-danger small mt-1" role="alert">
          {photoError}
        </div>
      )}

      {totalCount > 0 && (
        <div className="jira-photo-grid mt-2">
          {existing.map(att => (
            <div key={att.id || att.url} className="jira-photo-thumb">
              <button
                type="button"
                className="jira-photo-open"
                onClick={() => setPreview({ url: att.url, name: att.name })}
                title={`View ${att.name || 'photo'}`}
              >
                <img src={att.url} alt={att.name || 'Ticket attachment'} />
              </button>
              <div className="jira-photo-caption" title={att.name}>
                {att.name || 'Photo'}
              </div>
              <button
                type="button"
                className="jira-photo-remove"
                disabled={disabled}
                onClick={() => onRemoveExisting(att)}
                aria-label={`Remove ${att.name || 'photo'}`}
                title="Remove photo"
              >
                <i className="bi bi-x" />
              </button>
            </div>
          ))}

          {pending.map(item => (
            <div key={item.id} className="jira-photo-thumb pending">
              <button
                type="button"
                className="jira-photo-open"
                onClick={() => setPreview({ url: item.previewUrl, name: item.name })}
                title={`Preview ${item.name}`}
              >
                <img src={item.previewUrl} alt={item.name} />
              </button>
              <span className="jira-photo-new">New</span>
              <div className="jira-photo-caption" title={item.name}>
                {item.name}
              </div>
              <button
                type="button"
                className="jira-photo-remove"
                disabled={disabled}
                onClick={() => onRemovePending(item.id)}
                aria-label={`Remove ${item.name}`}
                title="Remove photo"
              >
                <i className="bi bi-x" />
              </button>
            </div>
          ))}
        </div>
      )}

      <Modal show={!!preview} onHide={() => setPreview(null)} centered size="lg">
        <Modal.Header closeButton>
          <Modal.Title className="h6 text-truncate">{preview?.name || 'Photo'}</Modal.Title>
        </Modal.Header>
        <Modal.Body className="text-center bg-dark p-2">
          {preview && (
            <img
              src={preview.url}
              alt={preview.name || 'Ticket attachment preview'}
              className="jira-photo-full"
            />
          )}
        </Modal.Body>
        {preview?.url && (
          <Modal.Footer className="py-2">
            <a
              href={preview.url}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-sm btn-outline-primary"
            >
              <i className="bi bi-box-arrow-up-right me-1" />
              Open full size
            </a>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => setPreview(null)}
            >
              Close
            </button>
          </Modal.Footer>
        )}
      </Modal>
    </div>
  );
}

TicketPhotos.propTypes = {
  existing: PropTypes.arrayOf(
    PropTypes.shape({
      id: PropTypes.string,
      name: PropTypes.string,
      url: PropTypes.string,
      storagePath: PropTypes.string,
    })
  ),
  pending: PropTypes.arrayOf(
    PropTypes.shape({
      id: PropTypes.string.isRequired,
      name: PropTypes.string.isRequired,
      previewUrl: PropTypes.string.isRequired,
      file: PropTypes.object,
    })
  ),
  disabled: PropTypes.bool,
  onAddFiles: PropTypes.func.isRequired,
  onRemoveExisting: PropTypes.func.isRequired,
  onRemovePending: PropTypes.func.isRequired,
};
