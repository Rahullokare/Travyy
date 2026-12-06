import { describe, expect, it } from '@jest/globals';
import {
  claimErrorMessage,
  normalizeUsername,
  profileUrl,
  suggestUsername,
  usernameProblem,
} from '../username';

describe('usernames', () => {
  it('are compared the way the server stores them', () => {
    expect(normalizeUsername('  @Asha.K ')).toBe('asha.k');
  });

  it('get the same verdict here as in the database', () => {
    // Mirrors supabase/tests/identity.test.ts.
    for (const ok of ['asha', 'asha.k', 'a_b', 'abc', 'a'.repeat(20), '@Asha_99']) {
      expect(usernameProblem(ok)).toBeUndefined();
    }
    expect(usernameProblem('ab')).toMatch(/at least 3/i);
    expect(usernameProblem('a'.repeat(21))).toMatch(/at most 20/i);
    expect(usernameProblem('asha k')).toMatch(/only letters/i);
    expect(usernameProblem('āsha')).toMatch(/only letters/i);
    expect(usernameProblem('.asha')).toMatch(/start and end/i);
    expect(usernameProblem('asha_')).toMatch(/start and end/i);
    expect(usernameProblem('as..ha')).toMatch(/in a row/i);
  });

  it('explain why the server refused', () => {
    expect(claimErrorMessage({ message: 'username_taken' })).toMatch(/already has/);
    expect(claimErrorMessage({ message: 'username_too_soon', hint: '2026-12-30 10:00:00+00' })).toMatch(
      /again on/,
    );
    expect(claimErrorMessage({ message: 'username_too_soon', hint: 'garbage' })).toMatch(/recently/);
    expect(claimErrorMessage({ message: 'network' })).toMatch(/online/);
  });

  it('link to a page on the web app', () => {
    expect(profileUrl('asha', 'https://travyy.netlify.app')).toBe('https://travyy.netlify.app/@asha');
    expect(profileUrl('asha', undefined)).toBeUndefined();
  });

  it('can be suggested from a name', () => {
    expect(suggestUsername('Asha Kulkarni')).toBe('asha.kulkarni');
    expect(suggestUsername('  Zoë  O’Brien ')).toBe('zoe.o.brien');
    expect(suggestUsername('Jo')).toBeUndefined();
    expect(suggestUsername('राहुल')).toBeUndefined();
    expect(suggestUsername('Bartholomew Montgomery-Smith')).toBe('bartholomew.montgome');
    expect(suggestUsername(undefined)).toBeUndefined();
  });
});
