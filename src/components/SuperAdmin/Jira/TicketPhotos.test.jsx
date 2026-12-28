import React, { useState } from 'react';
import PropTypes from 'prop-types';
import { render, screen, fireEvent } from '@testing-library/react';
import TicketPhotos from './TicketPhotos';

jest.mock('firebase/firestore', () => ({
  doc: jest.fn(() => ({})),
  collection: jest.fn(() => ({})),
}));
jest.mock('firebase/storage', () => ({
  ref: jest.fn(),
  uploadBytes: jest.fn(),
  getDownloadURL: jest.fn(),
  deleteObject: jest.fn(),
}));
jest.mock('src/services/connector/firebase', () => ({ db: {}, storage: {} }));

function Harness({ initialExisting = [] }) {
  const [existing, setExisting] = useState(initialExisting);
  const [pending, setPending] = useState([]);

  return (
    <TicketPhotos
      existing={existing}
      pending={pending}
      onAddFiles={files =>
        setPending(prev => [
          ...prev,
          ...files.map((file, i) => ({
            id: `p-${prev.length + i}`,
            name: file.name,
            previewUrl: `blob:${file.name}`,
            file,
          })),
        ])
      }
      onRemoveExisting={att => setExisting(prev => prev.filter(x => x !== att))}
      onRemovePending={id => setPending(prev => prev.filter(x => x.id !== id))}
    />
  );
}

Harness.propTypes = {
  initialExisting: PropTypes.arrayOf(PropTypes.object),
};

describe('TicketPhotos component', () => {
  it('stages selected image files, rejects non-image files, previews full size, and removes photos', () => {
    render(
      <Harness
        initialExisting={[
          {
            id: 'att-1',
            name: 'existing-bug.png',
            url: 'https://example.com/existing-bug.png',
            storagePath: 'jira_attachments/AG-1/existing-bug.png',
          },
        ]}
      />
    );

    expect(screen.getByText('existing-bug.png')).toBeInTheDocument();
    expect(screen.getByText('(1/10)')).toBeInTheDocument();

    const input = screen.getByLabelText('Upload ticket photos');

    // Reject a non-image file
    const badFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [badFile] } });
    expect(screen.getByRole('alert')).toHaveTextContent(/not an image/i);

    // Accept a valid image file
    const goodFile = new File(['img'], 'screen.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [goodFile] } });
    expect(screen.getByText('screen.png')).toBeInTheDocument();
    expect(screen.getByText('New')).toBeInTheDocument();
    expect(screen.getByText('(2/10)')).toBeInTheDocument();

    // Open full-size lightbox preview, then close it
    fireEvent.click(screen.getByTitle('View existing-bug.png'));
    expect(screen.getByText('Open full size')).toHaveAttribute(
      'href',
      'https://example.com/existing-bug.png'
    );
    fireEvent.click(screen.getByText('Close'));

    // Remove staged and existing photos
    fireEvent.click(screen.getByLabelText('Remove screen.png'));
    expect(screen.queryByText('screen.png')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Remove existing-bug.png'));
    expect(screen.queryByTitle('View existing-bug.png')).not.toBeInTheDocument();
  });
});
