import { z } from 'zod';
import { MAX_NAME_LENGTH, useAppStore, useLedgerStore } from '@/store';

/**
 * Your profile, kept in step with your `profiles` row: the name friends see on trips and vaults,
 * your bio and your @username.
 *
 * The name and bio go together: changed here, they go up; otherwise changes from another phone come
 * down. An account with no name yet takes the one this phone knows, from the profile or from what
 * you called yourself on a trip. The username only ever comes down: it's claimed online, where the
 * server can check it's free (features/profile/username.ts).
 */
export interface ProfileRemote {
  /** Your profile row, if the server has one. */
  get(): Promise<unknown>;
  /** Saves your name and bio (null clears one) and returns the row's new update time. */
  save(fields: { name: string | null; bio: string | null }): Promise<string | undefined>;
}

const Row = z.object({
  display_name: z.string().nullable(),
  bio: z.string().nullable().optional(),
  username: z.string().nullable().optional(),
  updated_at: z.string(),
});

/** What you called yourself on a trip, for an account that has no name yet. */
const nameFromTrips = () =>
  Object.values(useLedgerStore.getState().ledgers)
    .flatMap((l) => l.members)
    .find((m) => m.isSelf && m.name.trim())?.name;

const clean = (value: string | null | undefined) => value?.trim() || undefined;

export async function syncProfile(remote: ProfileRemote): Promise<'uploaded' | 'downloaded' | 'unchanged'> {
  const app = useAppStore.getState;

  const { dirty } = app().profile;
  if (dirty !== undefined) {
    let { name, bio } = app().profile;
    // Never synced from this phone: what it doesn't know isn't "cleared". Keep the server's, so
    // writing a bio on a new phone doesn't wipe the name set on another.
    if (app().profile.updatedAt === undefined) {
      const row = Row.safeParse(await remote.get()).data;
      name ??= clean(row?.display_name);
      bio ??= clean(row?.bio);
    }
    app().markProfilePushed(dirty, await remote.save({ name: name ?? null, bio: bio ?? null }));
    return 'uploaded';
  }

  const row = Row.safeParse(await remote.get()).data;
  if (!row) return 'unchanged';
  const fromServer = {
    name: clean(row.display_name),
    bio: clean(row.bio),
    username: clean(row.username),
  };

  if (!fromServer.name) {
    const local = app().profile.name ?? nameFromTrips()?.trim().slice(0, MAX_NAME_LENGTH);
    if (local) {
      const bio = app().profile.bio;
      // Not queued: it's what both sides now hold. A change made meanwhile stays queued and wins.
      const updatedAt = (await remote.save({ name: local, bio: bio ?? null })) ?? row.updated_at;
      app().applyRemoteProfile({ ...fromServer, name: local, bio }, updatedAt);
      return 'uploaded';
    }
  }

  const mine = app().profile;
  if (
    fromServer.name === mine.name &&
    fromServer.bio === mine.bio &&
    fromServer.username === mine.username &&
    row.updated_at === mine.updatedAt
  ) {
    return 'unchanged';
  }
  app().applyRemoteProfile(fromServer, row.updated_at);
  return 'downloaded';
}
