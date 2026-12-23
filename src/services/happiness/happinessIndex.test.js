import { addDoc, getDocs } from 'firebase/firestore';
import { hasSubmittedHappinessToday, submitHappinessRating, todayDateStr } from './happinessIndex';

jest.mock('firebase/firestore', () => ({
  collection: jest.fn((_db, name) => ({ name })),
  query: jest.fn((...args) => args),
  where: jest.fn((f, op, v) => ({ f, op, v })),
  getDocs: jest.fn(),
  addDoc: jest.fn(),
  serverTimestamp: jest.fn(() => 'SERVER_TS'),
}));

jest.mock('../connector/firebase', () => ({
  db: { __mock: true },
}));

beforeEach(() => {
  getDocs.mockReset();
  addDoc.mockReset();
});

describe('happinessIndex Firestore service', () => {
  it('detects whether the user already submitted a happiness rating today', async () => {
    const today = todayDateStr();
    getDocs.mockResolvedValueOnce({
      docs: [{ data: () => ({ date: '2026-01-01', happiness_score: 4 }) }],
    });
    expect(await hasSubmittedHappinessToday('u1', today)).toBe(false);

    getDocs.mockResolvedValueOnce({
      docs: [{ data: () => ({ date: today, happiness_score: 5 }) }],
    });
    expect(await hasSubmittedHappinessToday('u1', today)).toBe(true);
  });

  it('validates 1-5 rating and stores full_name, happiness_score, description, and date', async () => {
    await expect(submitHappinessRating({ uid: 'u1', score: 0 })).rejects.toThrow(/1 and 5/i);
    await expect(submitHappinessRating({ uid: 'u1', score: 6 })).rejects.toThrow(/1 and 5/i);

    addDoc.mockResolvedValueOnce({ id: 'h-123' });
    const saved = await submitHappinessRating({
      uid: 'u1',
      fullName: 'Alice Rao',
      email: 'alice@anddhen.com',
      score: 4,
      review: '  Great sprint this week!  ',
      dateStr: '2026-12-22',
    });

    expect(addDoc).toHaveBeenCalledTimes(1);
    expect(saved).toMatchObject({
      id: 'h-123',
      user_id: 'u1',
      full_name: 'Alice Rao',
      email: 'alice@anddhen.com',
      happiness_score: 4,
      description: 'Great sprint this week!',
      date: '2026-12-22',
    });
  });
});
