import { addDoc, collection, deleteDoc, doc, getDocs, writeBatch } from 'firebase/firestore';
import {
  compressTicketPhoto,
  deleteAllTicketPhotos,
  deleteTicketPhotoDoc,
  listTicketPhotos,
  uploadTicketPhotoDoc,
} from './ticketPhotos';

jest.mock('firebase/firestore', () => ({
  addDoc: jest.fn(),
  collection: jest.fn(),
  deleteDoc: jest.fn(),
  doc: jest.fn(),
  getDocs: jest.fn(),
  writeBatch: jest.fn(),
  onSnapshot: jest.fn(),
  orderBy: jest.fn(),
  query: jest.fn(),
  where: jest.fn(),
  runTransaction: jest.fn(),
  updateDoc: jest.fn(),
  serverTimestamp: jest.fn(),
  Timestamp: { fromDate: jest.fn(d => d) },
}));

jest.mock('firebase/storage', () => ({
  ref: jest.fn(),
  uploadBytes: jest.fn(),
  getDownloadURL: jest.fn(),
  deleteObject: jest.fn(),
}));

jest.mock('../connector/firebase', () => ({
  db: { __mockDb: true },
  storage: { __mockStorage: true },
}));

beforeEach(() => {
  jest.clearAllMocks();
  collection.mockImplementation((...args) => ({ __col: args }));
  doc.mockImplementation((...args) => ({ __doc: args }));
});

describe('Firestore-backed Jira ticket photo service', () => {
  it('compresses/encodes a small image file into a data URL and rejects non-images', async () => {
    const img = new File(['abc'], 'bug.png', { type: 'image/png' });
    const result = await compressTicketPhoto(img);
    expect(result.dataUrl).toMatch(/^data:image\/png;base64,/);
    expect(result.contentType).toBe('image/png');

    const bad = new File(['hello'], 'doc.pdf', { type: 'application/pdf' });
    await expect(compressTicketPhoto(bad)).rejects.toThrow(/not an image/i);
  });

  it('saves compressed photo doc to jiraTickets/{ticketId}/photos and returns lightweight metadata', async () => {
    addDoc.mockResolvedValueOnce({ id: 'photo-1' });
    const file = new File(['pixels'], 'screen.png', { type: 'image/png' });

    const meta = await uploadTicketPhotoDoc('t-42', file, { uid: 'u1', displayName: 'Abhi' });

    expect(collection).toHaveBeenCalledWith(expect.anything(), 'jiraTickets', 't-42', 'photos');
    expect(addDoc).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        name: 'screen.png',
        contentType: 'image/png',
        uploadedBy: 'Abhi',
        dataUrl: expect.stringMatching(/^data:image\/png;base64,/),
      })
    );
    expect(meta).toMatchObject({
      id: 'photo-1',
      name: 'screen.png',
      contentType: 'image/png',
    });
    expect(meta.dataUrl).toBeUndefined();
  });

  it('lists photos sorted by uploadedAt and deletes individual or all photo docs', async () => {
    getDocs.mockResolvedValueOnce({
      docs: [
        {
          id: 'p2',
          data: () => ({
            name: 'second.png',
            dataUrl: 'data:image/png;base64,BBB',
            uploadedAt: '2026-12-28T10:05:00.000Z',
          }),
        },
        {
          id: 'p1',
          data: () => ({
            name: 'first.png',
            dataUrl: 'data:image/png;base64,AAA',
            uploadedAt: '2026-12-28T10:00:00.000Z',
          }),
        },
      ],
    });

    const list = await listTicketPhotos('t-42');
    expect(list.map(p => p.id)).toEqual(['p1', 'p2']);
    expect(list[0].url).toBe('data:image/png;base64,AAA');

    deleteDoc.mockResolvedValueOnce();
    await deleteTicketPhotoDoc('t-42', 'p1');
    expect(deleteDoc).toHaveBeenCalledTimes(1);

    const batch = { delete: jest.fn(), commit: jest.fn().mockResolvedValue() };
    writeBatch.mockReturnValueOnce(batch);
    getDocs.mockResolvedValueOnce({
      empty: false,
      docs: [{ ref: { id: 'p1' } }, { ref: { id: 'p2' } }],
    });
    await deleteAllTicketPhotos('t-42');
    expect(batch.delete).toHaveBeenCalledTimes(2);
    expect(batch.commit).toHaveBeenCalledTimes(1);
  });
});
