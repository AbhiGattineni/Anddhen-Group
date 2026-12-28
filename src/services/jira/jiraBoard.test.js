import { deleteObject, getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { collection, doc, getDocs, serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  MAX_PHOTO_BYTES,
  deleteTicket,
  deleteTicketPhoto,
  updateTicket,
  uploadTicketPhoto,
  validateTicketPhoto,
} from './jiraBoard';

jest.mock('firebase/storage', () => ({
  ref: jest.fn(),
  uploadBytes: jest.fn(),
  getDownloadURL: jest.fn(),
  deleteObject: jest.fn(),
}));

jest.mock('firebase/firestore', () => ({
  collection: jest.fn(),
  doc: jest.fn(),
  getDocs: jest.fn(),
  onSnapshot: jest.fn(),
  orderBy: jest.fn(),
  query: jest.fn(),
  where: jest.fn(),
  runTransaction: jest.fn(),
  updateDoc: jest.fn(),
  deleteDoc: jest.fn(),
  addDoc: jest.fn(),
  writeBatch: jest.fn(),
  serverTimestamp: jest.fn(),
  Timestamp: { fromDate: jest.fn(d => d) },
}));

jest.mock('../connector/firebase', () => ({
  db: { __mockDb: true },
  storage: { __mockStorage: true },
}));

beforeEach(() => {
  jest.clearAllMocks();
  storageRef.mockImplementation((_storage, path) => ({ path }));
  collection.mockImplementation((...args) => ({ __col: args }));
  doc.mockImplementation((...args) => ({ __doc: args }));
  serverTimestamp.mockImplementation(() => 'SERVER_TS');
});

describe('Jira ticket photo attachments service', () => {
  it('validates image file type and 10 MB size limit', () => {
    expect(validateTicketPhoto({ name: 'bug.png', type: 'image/png', size: 1024 })).toBe('');
    expect(validateTicketPhoto({ name: 'photo.webp', type: '', size: 2048 })).toBe('');
    expect(validateTicketPhoto({ name: 'doc.pdf', type: 'application/pdf', size: 1024 })).toMatch(
      /not an image/i
    );
    expect(
      validateTicketPhoto({ name: 'huge.jpg', type: 'image/jpeg', size: MAX_PHOTO_BYTES + 1 })
    ).toMatch(/10 MB/i);
  });

  it('uploads a valid ticket photo to Firebase Storage and returns metadata', async () => {
    uploadBytes.mockResolvedValueOnce({});
    getDownloadURL.mockResolvedValueOnce('https://storage.example/jira_attachments/AG-12/shot.png');

    const file = { name: 'error shot.png', type: 'image/png', size: 4200 };
    const meta = await uploadTicketPhoto(file, 'AG-12');

    expect(storageRef).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringMatching(/^jira_attachments\/AG-12\/.*_error_shot\.png$/)
    );
    expect(uploadBytes).toHaveBeenCalledWith(expect.anything(), file, {
      contentType: 'image/png',
    });
    expect(meta).toMatchObject({
      name: 'error shot.png',
      url: 'https://storage.example/jira_attachments/AG-12/shot.png',
      contentType: 'image/png',
      size: 4200,
    });
  });

  it('deletes a stored photo and ignores storage/object-not-found', async () => {
    deleteObject.mockResolvedValueOnce();
    await deleteTicketPhoto('jira_attachments/AG-12/shot.png');
    expect(deleteObject).toHaveBeenCalledTimes(1);

    deleteObject.mockRejectedValueOnce({ code: 'storage/object-not-found' });
    await expect(deleteTicketPhoto('jira_attachments/AG-12/gone.png')).resolves.toBeUndefined();
  });

  it('logs an attachments change in activity when ticket photos change on update', async () => {
    const batch = { update: jest.fn(), set: jest.fn(), commit: jest.fn().mockResolvedValue() };
    writeBatch.mockReturnValueOnce(batch);

    await updateTicket(
      'ticket-1',
      { attachments: [{ id: 'p1', url: 'https://example/p1.png' }] },
      { id: 'ticket-1', attachments: [] },
      { uid: 'u1', displayName: 'Abhi' }
    );

    expect(batch.update).toHaveBeenCalledTimes(1);
    expect(batch.set).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        kind: 'change',
        field: 'attachments',
        from: '0 photos',
        to: '1 photo',
        actorUid: 'u1',
      })
    );
    expect(batch.commit).toHaveBeenCalledTimes(1);
  });

  it('cleans up stored photos when deleting a ticket', async () => {
    getDocs.mockResolvedValueOnce({ docs: [] });
    deleteObject.mockResolvedValue();

    await deleteTicket('ticket-1', [
      { storagePath: 'jira_attachments/AG-1/a.png' },
      { storagePath: 'jira_attachments/AG-1/b.png' },
    ]);

    expect(deleteObject).toHaveBeenCalledTimes(2);
  });
});
