import { describe, expect, it, jest } from '@jest/globals';
import { addedByLine, peopleSummary, SOMEONE, toPerson, type VaultPerson } from '../people';

jest.mock('@/features/auth/supabase', () => ({ supabase: undefined }));

const row = (user_id: string, display_name: string | null, username: string | null = null) => ({
  user_id,
  display_name,
  username,
  role: 'editor' as const,
  joined_at: '2026-12-01T00:00:00Z',
  spots: 0,
});
const person = (name: string, isYou = false): VaultPerson => ({
  ...toPerson(row(name, name), isYou ? name : undefined),
});

describe('a person in a vault', () => {
  it('is shown by name, else by @username, else as someone new', () => {
    expect(toPerson(row('a', 'Asha', 'asha'), 'b').name).toBe('Asha');
    expect(toPerson(row('a', '  ', 'asha'), 'b').name).toBe('@asha');
    expect(toPerson(row('a', null), 'b').name).toBe(SOMEONE);
    expect(toPerson(row('a', 'Asha'), 'a').isYou).toBe(true);
  });
});

describe('who is in it, in a line', () => {
  it('names a few, counts the rest, and puts you last', () => {
    expect(peopleSummary([person('Me', true)])).toBe('Just you so far');
    expect(peopleSummary([person('Asha'), person('Me', true)])).toBe('Asha and you');
    expect(peopleSummary([person('Asha'), person('Ben')])).toBe('Asha and Ben');
    expect(peopleSummary([person('Asha'), person('Ben'), person('Cara'), person('Me', true)])).toBe(
      'Asha, Ben, Cara and you',
    );
    expect(
      peopleSummary([person('Asha'), person('Ben'), person('Cara'), person('Dev'), person('Me', true)]),
    ).toBe('Asha, Ben, 2 others and you');
  });
});

describe('who added a spot', () => {
  const data = {
    people: [person('Asha'), person('Me', true)],
    addedBy: { s1: 'Asha', s2: 'Me', s3: 'left-the-vault' },
  };
  it('names someone else, and stays quiet for you and for people who left', () => {
    expect(addedByLine('s1', data)).toBe('Added by Asha');
    expect(addedByLine('s2', data)).toBeUndefined();
    expect(addedByLine('s3', data)).toBeUndefined();
    expect(addedByLine(undefined, data)).toBeUndefined();
    expect(addedByLine('s1', undefined)).toBeUndefined();
  });
});
