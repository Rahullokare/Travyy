import type { TripRole } from '@/store';
import type { PlaceRow } from '../placeRows';
import type { PlacesRemote } from '../syncPlaces';
import type { TripsRemote } from '../syncTrips';

/**
 * A stand-in for the database that several people sync with, following the rules in
 * supabase/migrations/20261224000000_live_trips.sql (which has its own tests, on a real Postgres):
 * who sees and may change what, and `save_trips` taking out only the stops it is told to.
 */
export const ASHA = '00000000-0000-4000-8000-00000000000a';
export const BEN = '00000000-0000-4000-8000-00000000000b';
export const CARA = '00000000-0000-4000-8000-00000000000c';

type Row = Record<string, unknown> & { id: string; updated_at: string; deleted_at: string | null };
type Table = 'trips' | 'trip_stops' | 'trip_members' | 'expenses' | 'settlements';
type Guest = Exclude<TripRole, 'owner'>;

export interface Server {
  remotes(user: string): { places: PlacesRemote; trips: TripsRemote };
  /** `user` joins with a link `owner` made. */
  join(owner: string, user: string, tripId: string, role: Guest): Promise<void>;
  setRole(owner: string, user: string, tripId: string, role: Guest): Promise<void>;
  remove(owner: string, user: string, tripId: string): Promise<void>;
  stop(owner: string, tripId: string): Promise<void>;
}

export async function makeServer(): Promise<Server> {
  let tick = 0;
  let ids = 0;
  const now = () => new Date(Date.UTC(2026, 11, 24, 0, 0, ++tick)).toISOString();
  const newId = () => `90000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`;
  const tables: Record<Table, Map<string, Row>> = {
    trips: new Map(),
    trip_stops: new Map(),
    trip_members: new Map(),
    expenses: new Map(),
    settlements: new Map(),
  };
  const places = new Map<string, PlaceRow & { owner: string }>();
  const shared = new Set<string>();

  const rows = (table: Table) => [...tables[table].values()];
  const put = (table: Table, id: string, change: object) => {
    const old = tables[table].get(id);
    tables[table].set(id, { deleted_at: null, ...old, ...change, id, updated_at: now() });
  };
  const roleOf = (user: string, tripId: string): TripRole | undefined =>
    tables.trips.get(tripId)?.owner_id === user
      ? 'owner'
      : (rows('trip_members').find((m) => m.trip_id === tripId && m.user_id === user && !m.deleted_at)
          ?.role as TripRole | undefined);
  const canEdit = (user: string, tripId: string) => (roleOf(user, tripId) ?? 'viewer') !== 'viewer';
  const guests = (tripId: string) =>
    rows('trip_members').filter(
      (m) =>
        m.trip_id === tripId &&
        m.user_id &&
        m.user_id !== tables.trips.get(tripId)?.owner_id &&
        !m.deleted_at,
    );
  const refuse = () => {
    throw new Error('new row violates row-level security policy');
  };
  const visible = (user: string, table: Table) =>
    rows(table).filter((r) => {
      const tripId = (table === 'trips' ? r.id : r.trip_id) as string;
      return table === 'expenses' || table === 'settlements'
        ? canEdit(user, tripId)
        : roleOf(user, tripId) !== undefined;
    });
  const since = (list: Row[], from: string | undefined, offset: number, limit: number) =>
    list
      .filter((r) => !from || r.updated_at >= from)
      .sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id))
      .slice(offset, offset + limit);

  const placesOf = (user: string): PlacesRemote => ({
    async upsert(batch) {
      for (const r of batch) {
        const old = places.get(r.id);
        if (old && old.owner !== user) refuse();
        places.set(r.id, { ...r, owner: user, updated_at: now() });
      }
    },
    async softDelete(list) {
      for (const id of list) {
        const r = places.get(id);
        if (r?.owner === user) places.set(id, { ...r, deleted_at: now(), updated_at: now() });
      }
    },
    async pull(from, offset, limit) {
      return since(
        [...places.values()].filter((p) => p.owner === user) as unknown as Row[],
        from,
        offset,
        limit,
      );
    },
  });

  const tripsOf = (user: string): TripsRemote => {
    const saveCosts = async (table: Table, list: { id: string; trip_id: string }[]) => {
      for (const r of list) {
        if (!canEdit(user, r.trip_id)) refuse();
        put(table, r.id, { ...r, deleted_at: null });
      }
    };
    return {
      async shares() {
        return rows('trips').flatMap((t) => {
          const role = roleOf(user, t.id);
          const people = 1 + guests(t.id).length;
          if (!role || t.deleted_at || (role === 'owner' && people === 1 && !shared.has(t.id))) return [];
          return [{ trip_id: t.id, role, people }];
        });
      },
      async trips(list) {
        return visible(user, 'trips').filter((t) => list.includes(t.id));
      },
      async ofTrips(table, tripIds) {
        return visible(user, table).filter((r) => tripIds.includes(r.trip_id as string));
      },
      async stops(tripIds) {
        return visible(user, 'trip_stops').filter(
          (s) => tripIds.includes(s.trip_id as string) && !s.deleted_at,
        );
      },
      async pull(table, from, offset, limit) {
        return since(visible(user, table), from, offset, limit);
      },
      async saveTrips(list) {
        for (const { stops, removed, ...trip } of list) {
          const old = tables.trips.get(trip.id);
          if (old && !canEdit(user, trip.id)) refuse();
          const owner = !old || old.owner_id === user;
          put('trips', trip.id, {
            ...trip,
            owner_id: old?.owner_id ?? user,
            currency: old?.currency ?? null,
            created_at: old?.created_at ?? trip.created_at,
            deleted_at: owner ? null : old?.deleted_at,
          });
          const wanted = new Set(stops.map((s) => s.place_id));
          for (const s of rows('trip_stops').filter((r) => r.trip_id === trip.id && !r.deleted_at)) {
            const id = s.place_id as string;
            if (removed ? removed.includes(id) : !wanted.has(id))
              put('trip_stops', s.id, { deleted_at: now() });
          }
          for (const s of stops) {
            put('trip_stops', `${trip.id}:${s.place_id}`, { ...s, trip_id: trip.id, deleted_at: null });
          }
        }
      },
      async saveMembers(list) {
        for (const { is_self, ...m } of list) {
          if (!canEdit(user, m.trip_id)) refuse();
          const old = tables.trip_members.get(m.id);
          if (old?.user_id && old.user_id !== user) continue;
          const linked = rows('trip_members').some(
            (o) => o.trip_id === m.trip_id && o.user_id === user && o.id !== m.id,
          );
          put('trip_members', m.id, {
            role: 'editor',
            ...m,
            user_id: old?.user_id ?? (is_self && !linked ? user : null),
            deleted_at: null,
          });
        }
      },
      saveExpenses: (list) => saveCosts('expenses', list),
      saveSettlements: (list) => saveCosts('settlements', list),
      async setCurrency(tripId, currency) {
        if (canEdit(user, tripId)) put('trips', tripId, { currency });
      },
      async softDelete(table, list) {
        for (const id of list) {
          const row = tables[table].get(id);
          const tripId = (table === 'trips' ? id : row?.trip_id) as string;
          const allowed =
            table === 'trips' ? roleOf(user, tripId) === 'owner' : canEdit(user, tripId) && !row?.user_id;
          if (row && allowed) put(table, id, { deleted_at: now() });
        }
      },
    };
  };

  const unlink = (user: string, tripId: string) => {
    const m = guests(tripId).find((g) => g.user_id === user);
    if (!m) return;
    const used = rows('expenses').some((e) => !e.deleted_at && JSON.stringify(e).includes(m.id));
    put('trip_members', m.id, { user_id: null, role: 'editor', deleted_at: used ? null : now() });
  };

  return {
    remotes: (user) => ({ places: placesOf(user), trips: tripsOf(user) }),
    async join(owner, user, tripId, role) {
      shared.add(tripId);
      const on = (who: string) =>
        rows('trip_members').some((m) => m.trip_id === tripId && m.user_id === who && !m.deleted_at);
      if (!on(owner)) {
        put('trip_members', newId(), { trip_id: tripId, name: 'Asha', user_id: owner, role: 'editor' });
      }
      put('trip_members', newId(), { trip_id: tripId, name: 'Friend', user_id: user, role });
      put('trips', tripId, {});
    },
    async setRole(_owner, user, tripId, role) {
      put('trip_members', guests(tripId).find((g) => g.user_id === user)!.id, { role });
      put('trips', tripId, {});
    },
    async remove(_owner, user, tripId) {
      unlink(user, tripId);
    },
    async stop(_owner, tripId) {
      shared.delete(tripId);
      for (const g of guests(tripId)) unlink(g.user_id as string, tripId);
    },
  };
}
