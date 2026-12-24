import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Linking from 'expo-linking';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { AppState } from 'react-native';
import { z } from 'zod';
import { authEnabled, useSession } from '@/features/auth/session';
import { supabase } from '@/features/auth/supabase';
import { syncNow } from '@/features/sync/useAccountSync';
import { useAppStore, type TripRole } from '@/store';
import { webBase } from './shareLink';

/**
 * Trips planned together: invite, join, people, leave, stop. Keeping the plan in step is
 * `features/sync/syncSharedTrips.ts`; this is what the screens call. The rules (who may do what)
 * are the database's: supabase/migrations/20261224000000_live_trips.sql.
 */

/** Live trips need an account on the server; a build without Supabase can only send copies. */
export const liveTripsAvailable = authEnabled;

export type InviteRole = Exclude<TripRole, 'owner'>;

/** Its message is written for the person. */
export class TripSharingError extends Error {}

const OFFLINE = 'Check your connection and try again.';

async function call(fn: string, args: Record<string, unknown>, failed: string): Promise<unknown> {
  if (!supabase) throw new TripSharingError('Shared trips aren’t available in this version of the app.');
  const { data, error } = await supabase.rpc(fn, args);
  if (!error) return data;
  if (/no longer valid/i.test(error.message)) {
    throw new TripSharingError('This invite link has expired. Ask for a new one.');
  }
  if (/only_the_owner/.test(error.message)) {
    throw new TripSharingError('Only the person who made the trip can do that.');
  }
  if (/not_an_editor/.test(error.message)) {
    throw new TripSharingError('You can look at this trip, but not invite people to it.');
  }
  throw new TripSharingError(`${failed} ${OFFLINE}`);
}

/** The link friends open to join. On the web app when there is one, so it works without Travyy installed. */
export function tripInviteUrl(token: string, base = webBase()): string {
  return base
    ? `${base}/join-trip?t=${encodeURIComponent(token)}`
    : Linking.createURL('/join-trip', { queryParams: { t: token } });
}

/** The link that lets friends edit, or only see, this trip. Shares the trip the first time. */
export async function inviteToTrip(tripId: string, role: InviteRole): Promise<string> {
  // The trip has to be on the server, with its latest plan, before anyone opens the link.
  await syncNow();
  const { tripSync } = useAppStore.getState();
  if (tripId in tripSync.dirty) {
    throw new TripSharingError(`This trip isn’t backed up yet, so friends couldn’t open it. ${OFFLINE}`);
  }
  const data = await call(
    'trip_invite_link',
    { trip: tripId, invite_role: role },
    'Couldn’t make the invite.',
  );
  void syncNow();
  return tripInviteUrl(z.string().parse(data));
}

const InviteRow = z.object({
  trip_id: z.string().nullable(),
  name: z.string(),
  city: z.string(),
  days: z.number().int().positive(),
  stops: z.number().int().nonnegative(),
  people: z.number().int().positive(),
  owner_name: z.string().nullable(),
  owner_username: z.string().nullable(),
  role: z.enum(['editor', 'viewer']),
  you: z.enum(['owner', 'editor', 'viewer']).nullable(),
  names: z.array(z.object({ id: z.string(), name: z.string() })),
});

/** What an invite link opens, before joining. */
export interface TripInvite {
  /** Set when you're already on the trip. */
  tripId?: string;
  name: string;
  city: string;
  days: number;
  stops: number;
  people: number;
  from?: string;
  /** What this link lets you do. */
  role: InviteRole;
  /** What you can do already, when you're on the trip. */
  you?: TripRole;
  /** Names the organiser added that nobody has claimed: one of them may be you. */
  names: { id: string; name: string }[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Undefined when the link is made up, was cancelled, or its trip was deleted. Works signed out. */
export async function previewTripInvite(token: string): Promise<TripInvite | undefined> {
  if (!UUID.test(token.trim())) return undefined;
  const data = await call('trip_invite', { invite: token.trim() }, 'Couldn’t open this invite.');
  const r = InviteRow.safeParse(Array.isArray(data) ? data[0] : data).data;
  if (!r) return undefined;
  return {
    tripId: r.trip_id ?? undefined,
    name: r.name,
    city: r.city,
    days: r.days,
    stops: r.stops,
    people: r.people,
    from: r.owner_name?.trim() || (r.owner_username ? `@${r.owner_username}` : undefined),
    role: r.role,
    you: r.you ?? undefined,
    names: r.names,
  };
}

/** Joins from an invite link, as `claim` if that's a name already on the trip. Returns the trip's id. */
export async function joinTrip(token: string, claim?: string): Promise<string> {
  const data = await call(
    'join_trip',
    { token: token.trim(), claim: claim ?? null },
    'Couldn’t join right now.',
  );
  const id = z.string().parse(data);
  await syncNow();
  if (!useAppStore.getState().trips.some((t) => t.id === id)) {
    throw new TripSharingError(`You’re on the trip, but it couldn’t be downloaded. ${OFFLINE}`);
  }
  return id;
}

const PersonRow = z.object({
  user_id: z.string(),
  display_name: z.string().nullable(),
  username: z.string().nullable(),
  role: z.enum(['owner', 'editor', 'viewer']),
});

export interface TripPerson {
  userId: string;
  name: string;
  username?: string;
  role: TripRole;
  isYou: boolean;
}

const peopleKey = (tripId: string) => ['trip-people', tripId] as const;

/** The accounts on a shared trip. Read when a screen shows them, never stored: it's their data. */
export function useTripPeople(tripId: string, shared: boolean) {
  const me = useSession()?.user.id;
  return useQuery({
    queryKey: peopleKey(tripId),
    queryFn: async (): Promise<TripPerson[]> => {
      const data = await call('trip_people', { trip: tripId }, 'Couldn’t load people.');
      return z
        .array(PersonRow)
        .parse(data ?? [])
        .map((r) => ({
          userId: r.user_id,
          name: r.display_name?.trim() || (r.username ? `@${r.username}` : 'New traveller'),
          username: r.username ?? undefined,
          role: r.role,
          isYou: r.user_id === me,
        }));
    },
    enabled: shared && !!me && liveTripsAvailable,
  });
}

export function useRefreshTripPeople(tripId: string) {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: peopleKey(tripId) });
}

export async function setTripRole(tripId: string, userId: string, role: InviteRole): Promise<void> {
  await call('set_trip_role', { trip: tripId, person: userId, new_role: role }, 'Couldn’t change that.');
}

export async function removeFromTrip(tripId: string, userId: string): Promise<void> {
  await call('remove_from_trip', { trip: tripId, person: userId }, 'Couldn’t remove them.');
  void syncNow();
}

/** Leaving takes the trip off this phone. Its places stay in your saves. */
export async function leaveTrip(tripId: string): Promise<void> {
  await call('leave_trip', { trip: tripId }, 'Couldn’t leave.');
  useAppStore.getState().dropTrip(tripId);
}

export async function stopSharingTrip(tripId: string): Promise<void> {
  await call('stop_sharing_trip', { trip: tripId }, 'Couldn’t stop sharing.');
  await syncNow();
}

/** Before a reset: leaves the trips you joined, so the next sync doesn't bring them back. Best effort. */
export async function leaveJoinedTrips(): Promise<void> {
  const joined = Object.entries(useAppStore.getState().tripShares).filter(([, s]) => s.role !== 'owner');
  await Promise.allSettled(joined.map(([id]) => call('leave_trip', { trip: id }, '')));
}

const CHECK_EVERY_MS = 10_000;

/**
 * While a shared trip is on screen, friends' changes show up within about ten seconds. Each check
 * asks one small question ("when did this trip last change?") and syncs only when the answer is new.
 */
export function useLiveTrip(tripId: string) {
  const shared = useAppStore((s) => !!s.tripShares[tripId]);
  useFocusEffect(
    useCallback(() => {
      const client = supabase;
      if (!shared || !client) return;
      void syncNow();
      let seen: unknown;
      let busy = false;
      const check = async () => {
        if (busy || AppState.currentState !== 'active') return;
        busy = true;
        try {
          const { data, error } = await client.rpc('trip_changed_at', { trip: tripId });
          if (error) return;
          const changed = seen !== undefined && data !== seen;
          seen = data;
          if (changed) await syncNow();
        } catch {
          // Offline: the next check, or coming back to the app, catches up.
        } finally {
          busy = false;
        }
      };
      void check();
      const timer = setInterval(() => void check(), CHECK_EVERY_MS);
      return () => clearInterval(timer);
    }, [shared, tripId]),
  );
}
