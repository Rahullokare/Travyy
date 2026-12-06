import { z } from 'zod';
import { supabase } from '@/features/auth/supabase';
import { webBase } from '@/features/trips/shareLink';
import { useAppStore } from '@/store';

/**
 * @usernames: checking, claiming and linking to them. The rules live in the database
 * (supabase/migrations/20261202000000_identity.sql) and are mirrored here so the form can say
 * what's wrong before asking the server, which has the final word.
 */

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 20;

export class UsernameError extends Error {}

/** As the server stores it: trimmed, lower case, no leading @. */
export function normalizeUsername(input: string): string {
  return input.trim().replace(/^@/, '').toLowerCase();
}

/** What's wrong with a username as typed, before asking the server. Undefined when it looks fine. */
export function usernameProblem(input: string): string | undefined {
  const name = normalizeUsername(input);
  if (name.length < USERNAME_MIN) return `At least ${USERNAME_MIN} characters.`;
  if (name.length > USERNAME_MAX) return `At most ${USERNAME_MAX} characters.`;
  if (/[^a-z0-9._]/.test(name)) return 'Only letters, numbers, dots and underscores.';
  if (/^[._]|[._]$/.test(name)) return 'Start and end with a letter or number.';
  if (/[._]{2}/.test(name)) return 'No two dots or underscores in a row.';
  return undefined;
}

export type UsernameStatus = 'available' | 'yours' | 'taken' | 'reserved' | 'invalid';

const Status = z.enum(['available', 'yours', 'taken', 'reserved', 'invalid']);

/** Whether you could take this name, according to the server. */
export async function checkUsername(input: string): Promise<UsernameStatus> {
  if (!supabase) throw new UsernameError('Usernames aren’t available in this version of the app.');
  const { data, error } = await supabase.rpc('username_status', { name: normalizeUsername(input) });
  if (error) throw new UsernameError('Couldn’t check that name. Are you online?');
  return Status.parse(data);
}

/** The server's refusal, in words. Exported for tests. */
export function claimErrorMessage(error: { message?: string; hint?: string }): string {
  switch (error.message) {
    case 'username_taken':
      return 'Someone already has that name.';
    case 'username_reserved':
      return 'That name is reserved.';
    case 'username_invalid':
      return 'Use 3–20 letters, numbers, dots or underscores.';
    case 'username_too_soon': {
      const next = error.hint ? new Date(error.hint) : undefined;
      return next && !Number.isNaN(next.getTime())
        ? `You can change your username again on ${next.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.`
        : 'You changed your username recently. Try again later.';
    }
    case 'not_signed_in':
      return 'Sign in to choose a username.';
    default:
      return 'Couldn’t save your username. Are you online?';
  }
}

/** Takes the name for your account and remembers it on this phone. Throws a UsernameError. */
export async function claimUsername(input: string): Promise<string> {
  const problem = usernameProblem(input);
  if (problem) throw new UsernameError(problem);
  if (!supabase) throw new UsernameError('Usernames aren’t available in this version of the app.');
  const { data, error } = await supabase.rpc('claim_username', { name: normalizeUsername(input) });
  if (error) throw new UsernameError(claimErrorMessage(error));
  const username = z.string().parse(data);
  useAppStore.getState().setUsername(username);
  return username;
}

/** Your public page. On the web app when there is one, so it opens without Travyy installed. */
export function profileUrl(username: string, base = webBase()): string | undefined {
  return base ? `${base}/@${username}` : undefined;
}

export interface PublicProfile {
  username: string;
  name?: string;
  bio?: string;
  joinedAt?: string;
}

const PublicProfileRow = z.object({
  username: z.string(),
  display_name: z.string().nullable(),
  bio: z.string().nullable(),
  joined_at: z.string().nullable(),
});

/**
 * Someone's public profile by username, signed in or not. Null when there's no such person (null,
 * not undefined: React Query treats an undefined result as a failure).
 */
export async function fetchPublicProfile(handle: string): Promise<PublicProfile | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('public_profile', { handle: normalizeUsername(handle) });
  if (error) throw error;
  const row = z.array(PublicProfileRow).parse(data)[0];
  if (!row) return null;
  return {
    username: row.username,
    name: row.display_name ?? undefined,
    bio: row.bio ?? undefined,
    joinedAt: row.joined_at ?? undefined,
  };
}

/** A starting point made from your name ("Asha Kulkarni" → "asha.kulkarni"), or undefined. */
export function suggestUsername(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const base = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, USERNAME_MAX)
    .replace(/\.+$/, '');
  return usernameProblem(base) ? undefined : base;
}
