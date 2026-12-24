import { z } from 'zod';
import { countryName } from '@/domain/countries';
import { TripSchema, type Trip } from '@/domain/models';
import { useAppStore, type TripShare } from '@/store';
import { mergePlan } from './mergePlan';
import type { TripsRemote } from './syncTrips';
import {
  parseStopRow,
  parseTripRow,
  planFromStops,
  toSharedTripUpload,
  toStopCopy,
  type StopCopy,
  type StopRow,
  type TripRow,
} from './tripRows';

/**
 * Trips friends work on together: the parts of `syncTrips` that differ from backing up your own.
 *
 * - **Plans are merged, not replaced.** Before uploading, the phone reads the plan as it is now and
 *   replays its own changes on top (`mergePlan`), so two people adding stops both keep theirs.
 * - **Places are copies.** Saved places are private, so a stop carries a copy of its place. A stop
 *   from a friend joins this phone's saves under an id of its own; `links` remembers which is which,
 *   and on the server a stop always goes by the id of whoever added it.
 * - **Viewers only download.** Anything a viewer changed here is replaced by the shared trip.
 */
const ShareRow = z.object({
  trip_id: z.string(),
  role: z.enum(['owner', 'editor', 'viewer']),
  people: z.number().int().positive(),
});

const app = () => useAppStore.getState();

/** Learns which trips are shared. A trip you were taken off, or that was deleted, leaves this phone. */
export async function refreshTripShares(remote: TripsRemote): Promise<void> {
  const rows = await remote.shares();
  if (!rows) return;
  app().applyTripShares(
    rows.flatMap((raw) => {
      const row = ShareRow.safeParse(raw).data;
      return row ? [{ tripId: row.trip_id, role: row.role, people: row.people }] : [];
    }),
  );
}

/** The id a place's stop has on the server. */
export const stopIdOf = (tripId: string, placeId: string): string =>
  app().tripShares[tripId]?.links[placeId] ?? placeId;

/** The saved place on this phone that shows a stop. The stop's own id when there's none. */
export function localPlaceOf(tripId: string, stopId: string): string {
  const share = app().tripShares[tripId];
  if (!share) return stopId;
  const shown = share.twins[stopId] ?? stopId;
  const saved = new Set(app().places.map((p) => p.id));
  if (saved.has(shown)) return shown;
  return Object.entries(share.links).find(([pid, stop]) => stop === shown && saved.has(pid))?.[0] ?? stopId;
}

/** Uploads the shared trips changed here, each merged with what friends changed meanwhile. */
export async function pushSharedTrips(remote: TripsRemote): Promise<number> {
  const { dirty } = app().tripSync;
  const ids = app().trips.flatMap(({ id }) => {
    const role = app().tripShares[id]?.role;
    return id in dirty && role && role !== 'viewer' ? [id] : [];
  });
  for (const id of ids) await pushOne(remote, id);
  return ids.length;
}

async function pushOne(remote: TripsRemote, id: string): Promise<void> {
  const [rows, rawStops] = await Promise.all([remote.trips([id]), remote.stops([id])]);
  const row = rows.map(parseTripRow)[0];
  const trip = app().trips.find((t) => t.id === id);
  const share = app().tripShares[id];
  // Gone since the round began: the next one hears about it.
  if (!row || !trip || !share || (row.deleted_at && share.role !== 'owner')) return;

  const pushedAt = app().tripSync.dirty[id];
  const stops = rawStops.flatMap((raw) => parseStopRow(raw) ?? []);
  const mine = trip.days.map((d) => d.placeIds.map((pid) => stopIdOf(id, pid)));
  const { days, removed } = mergePlan(share.base?.days, mine, planFromStops(row.day_count, stops));

  // Taking out a stop that stood for two takes out both.
  const gone = new Set(removed);
  for (const [twin, shown] of Object.entries(share.twins)) if (gone.has(shown)) gone.add(twin);
  const plan = days.map((day) => day.filter((stop) => !gone.has(stop)));

  // A field changed here goes up; one that wasn't keeps what the server has.
  const base = share.base;
  const pick = (key: 'name' | 'city') => (base && trip[key] === base[key] ? (row[key] ?? '') : trip[key]);
  const agreed = { ...trip, name: pick('name'), city: pick('city') };

  // Stops friends added keep the copy they came with; your own follow your saved place.
  const theirs = new Map(stops.flatMap((s) => (s.place_id ? [[s.place_id, s] as const] : [])));
  const own = new Map(app().places.map((p) => [p.id, p]));
  const copyOf = (stop: string) => {
    const place = own.get(stop);
    const theirCopy = theirs.get(stop);
    return place ? toStopCopy(place) : theirCopy && copyFrom(theirCopy);
  };
  const upload = toSharedTripUpload(agreed, plan, [...gone], copyOf);
  await remote.saveTrips([upload]);

  const merged = upload.stops.map((s): StopRow => ({ ...s, id: s.place_id, trip_id: id }));
  if (app().tripSync.dirty[id] === pushedAt) {
    show(id, { ...agreed, dayCount: plan.length }, merged, pushedAt);
    return;
  }
  // Edited again while this was on its way: that edit was made to `mine`, so it merges from there.
  app().applySharedTrip(
    trip,
    { links: share.links, twins: share.twins, base: { name: agreed.name, city: agreed.city, days: mine } },
    pushedAt,
  );
}

/** Shows a shared trip as downloaded, unless it has changes from here still to upload. */
export function applySharedRow(row: TripRow, stops: StopRow[]): void {
  const share = app().tripShares[row.id];
  if (!share || row.deleted_at) return;
  const pending = app().tripSync.dirty[row.id];
  if (pending !== undefined && share.role !== 'viewer') return;
  const info = {
    name: row.name,
    city: row.city ?? '',
    createdAt: Date.parse(row.created_at),
    dayCount: row.day_count,
  };
  show(row.id, info, stops, pending);
}

/**
 * Downloads in full the shared trips the cursor can't be trusted for: ones this phone only just
 * learned are shared, and ones a viewer changed (their changes go back to how the trip is).
 */
export async function refreshSharedTrips(remote: TripsRemote): Promise<void> {
  const { tripShares, tripSync, trips } = app();
  const here = new Set(trips.map((t) => t.id));
  const ids = Object.entries(tripShares).flatMap(([id, share]) =>
    !share.base || !here.has(id) || (share.role === 'viewer' && id in tripSync.dirty) ? [id] : [],
  );
  if (!ids.length) return;
  const [rows, rawStops] = await Promise.all([remote.trips(ids), remote.stops(ids)]);
  const stops = rawStops.flatMap((raw) => parseStopRow(raw) ?? []);
  for (const row of rows.map(parseTripRow)) {
    if (row)
      applySharedRow(
        row,
        stops.filter((s) => s.trip_id === row.id),
      );
  }
}

const copyFrom = (s: StopRow): StopCopy | undefined =>
  s.name === undefined || s.lat === undefined || s.lng === undefined
    ? undefined
    : {
        name: s.name,
        city: s.city ?? null,
        country_code: s.country_code ?? null,
        category: s.category ?? 'other',
        lat: s.lat,
        lng: s.lng,
      };

/** Puts a plan from the server on this phone, saving a copy of every place it doesn't have yet. */
function show(
  id: string,
  info: Pick<Trip, 'name' | 'city' | 'createdAt'> & { dayCount: number },
  stops: StopRow[],
  pushedAt: number | undefined,
): void {
  const byStop = new Map(stops.flatMap((s) => (s.place_id ? [[s.place_id, s] as const] : [])));
  const links: TripShare['links'] = {};
  const twins: TripShare['twins'] = {};
  const shownAs = new Map<string, string>();
  const placeFor = (stop: string): string | undefined => {
    const found = localPlaceOf(id, stop);
    if (app().places.some((p) => p.id === found)) return found;
    const copy = byStop.get(stop) && copyFrom(byStop.get(stop)!);
    if (!copy) return undefined;
    const [added] = app().addPlaces([
      {
        name: copy.name,
        city: copy.city ?? undefined,
        country: countryName(copy.country_code ?? undefined),
        countryCode: copy.country_code ?? undefined,
        category: byStop.get(stop)!.category ?? 'other',
        lat: copy.lat,
        lng: copy.lng,
        sourcePlatform: 'manual',
      },
    ]);
    return added;
  };

  const base: string[][] = [];
  // Your own stops first, so that when a friend's is the same place, it's yours that is kept.
  const plan = planFromStops(info.dayCount, stops);
  const saved = new Set(app().places.map((p) => p.id));
  const all = plan.flat();
  for (const stop of [...all.filter((s) => saved.has(s)), ...all.filter((s) => !saved.has(s))]) {
    const pid = saved.has(stop) ? stop : placeFor(stop);
    if (!pid) continue;
    const shown = shownAs.get(pid);
    if (shown) {
      twins[stop] = shown;
      continue;
    }
    shownAs.set(pid, stop);
    if (pid !== stop) links[pid] = stop;
  }
  const placeOf = new Map([...shownAs].map(([pid, stop]) => [stop, pid]));
  const days = plan.map((ids, i) => {
    const shown = ids.filter((stop) => placeOf.has(stop));
    base.push(shown);
    return { day: i + 1, placeIds: shown.map((stop) => placeOf.get(stop)!) };
  });
  const { name, city, createdAt } = info;
  const trip = TripSchema.safeParse({ id, name, city, createdAt, days }).data;
  if (trip) app().applySharedTrip(trip, { links, twins, base: { name, city, days: base } }, pushedAt);
}
