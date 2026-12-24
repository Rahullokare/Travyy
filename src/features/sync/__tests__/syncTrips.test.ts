import { beforeEach, describe, expect, it } from '@jest/globals';
import type { NewPlace } from '@/domain/models';
import { sanitize, sanitizeLedgers, useAppStore, useLedgerStore } from '@/store';
import { syncPlaces, type PlacesRemote } from '../syncPlaces';
import { syncTrips, type TripsRemote, type TripTable } from '../syncTrips';
import type { PlaceRow } from '../placeRows';

type Row = Record<string, unknown> & { id: string; updated_at: string; deleted_at: string | null };

/** Stand-ins for the tables and the `save_*` functions, stamping writes with their own clock. */
function fakeServer() {
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 10, 27, 0, 0, ++tick)).toISOString();
  const tables: Record<TripTable | 'trip_stops', Map<string, Row>> = {
    trips: new Map(),
    trip_stops: new Map(),
    trip_members: new Map(),
    expenses: new Map(),
    settlements: new Map(),
  };
  const save = (table: TripTable, rows: object[], keep: string[] = []) => {
    const at = now();
    for (const row of rows as Record<string, unknown>[]) {
      const id = row.id as string;
      const old = tables[table].get(id);
      const kept = Object.fromEntries(keep.map((k) => [k, old?.[k] ?? null]));
      tables[table].set(id, { ...old, ...row, ...(old ? kept : {}), id, updated_at: at, deleted_at: null });
    }
  };
  const places = new Map<string, PlaceRow>();
  const placesRemote: PlacesRemote = {
    async upsert(batch) {
      const at = now();
      for (const r of batch) places.set(r.id, { ...r, updated_at: at });
    },
    async softDelete(ids) {
      const at = now();
      for (const id of ids) {
        const r = places.get(id);
        if (r) places.set(id, { ...r, deleted_at: at, updated_at: at });
      }
    },
    async pull(since) {
      return [...places.values()]
        .filter((r) => !since || r.updated_at >= since)
        .sort((a, b) => a.updated_at.localeCompare(b.updated_at));
    },
  };
  const remote: TripsRemote = {
    // Nothing here is shared: see syncSharedTrips.test.ts for trips that are.
    async shares() {
      return [];
    },
    async trips() {
      return [];
    },
    async ofTrips() {
      return [];
    },
    async saveTrips(rows) {
      for (const { stops, ...trip } of rows) {
        save('trips', [trip], ['currency', 'created_at']);
        const at = now();
        const wanted = new Set(stops.map((s) => s.place_id));
        for (const [key, s] of tables.trip_stops) {
          if (s.trip_id === trip.id && !wanted.has(s.place_id as string) && !s.deleted_at) {
            tables.trip_stops.set(key, { ...s, deleted_at: at, updated_at: at });
          }
        }
        for (const s of stops) {
          const key = `${trip.id}:${s.place_id}`;
          tables.trip_stops.set(key, { ...s, id: key, trip_id: trip.id, updated_at: at, deleted_at: null });
        }
      }
    },
    async saveMembers(rows) {
      save(
        'trip_members',
        rows.map(({ is_self, ...m }) => ({ ...m, user_id: is_self ? 'asha' : null })),
      );
    },
    async saveExpenses(rows) {
      save('expenses', rows);
    },
    async saveSettlements(rows) {
      save('settlements', rows);
    },
    async setCurrency(tripId, currency) {
      const trip = tables.trips.get(tripId);
      if (trip) tables.trips.set(tripId, { ...trip, currency, updated_at: now() });
    },
    async softDelete(table, ids) {
      const at = now();
      for (const id of ids) {
        const row = tables[table].get(id);
        if (row) tables[table].set(id, { ...row, deleted_at: at, updated_at: at });
      }
    },
    async pull(table, since, offset, limit) {
      return [...tables[table].values()]
        .filter((r) => !since || r.updated_at >= since)
        .sort((a, b) => a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id))
        .slice(offset, offset + limit);
    },
    async stops(tripIds) {
      return [...tables.trip_stops.values()].filter(
        (s) => tripIds.includes(s.trip_id as string) && !s.deleted_at,
      );
    },
  };
  /** One full round, as `syncNow` runs it. */
  const sync = async () => {
    await syncPlaces(placesRemote, 'asha');
    return syncTrips(remote, 'asha');
  };
  const live = (table: TripTable) => [...tables[table].values()].filter((r) => !r.deleted_at);
  return { tables, sync, live };
}

const spot = (name: string, lat: number): NewPlace => ({
  name,
  lat,
  lng: 73.8,
  city: 'Goa',
  category: 'sight',
  sourcePlatform: 'manual',
});

const app = useAppStore.getState;
const ledger = useLedgerStore.getState;

/** A trip with a money view: Asha (on this phone) and Priya, one shared cost. */
function planGoa() {
  const placeIds = app().addPlaces([spot('Fontainhas', 15.49), spot('Anjuna', 15.57), spot('Baga', 15.55)]);
  const tripId = app().createTrip({ name: 'Goa', city: 'Goa', placeIds, days: 2 });
  const me = { id: '20000000-0000-4000-8000-00000000000a', name: 'Asha', isSelf: true };
  const priya = { id: '20000000-0000-4000-8000-00000000000d', name: 'Priya' };
  ledger().saveSetup(tripId, { currency: 'INR', members: [me, priya] });
  ledger().saveExpense(tripId, {
    id: '40000000-0000-4000-8000-000000000001',
    title: 'Scooters',
    category: 'transport',
    spentOn: '2026-12-01',
    amountMinor: 90000,
    payers: [{ memberId: me.id, amountMinor: 90000 }],
    splitMode: 'equal',
    shares: [
      { memberId: me.id, amountMinor: 45000 },
      { memberId: priya.id, amountMinor: 45000 },
    ],
  });
  return { tripId, me, priya };
}

type Phone = 'first' | 'second';

/** Two phones on the same account; the second starts empty. `use` switches which one is in hand. */
function twoPhones() {
  const saved: Partial<Record<Phone, { app: ReturnType<typeof app>; ledger: ReturnType<typeof ledger> }>> =
    {};
  let current: Phone = 'first';
  return {
    use(phone: Phone) {
      if (phone === current) return;
      saved[current] = { app: { ...app() }, ledger: { ...ledger() } };
      const next = saved[phone];
      if (next) {
        useAppStore.setState(next.app);
        useLedgerStore.setState(next.ledger);
      } else {
        useAppStore.setState({
          places: [],
          trips: [],
          sync: { dirty: {}, deleted: [] },
          tripSync: { dirty: {}, deleted: [] },
        });
        useLedgerStore.setState({ ledgers: {}, sync: { dirty: {}, deleted: [], cursors: {} } });
      }
      current = phone;
    },
  };
}

beforeEach(() => {
  useAppStore.setState({ sync: { dirty: {}, deleted: [] }, tripSync: { dirty: {}, deleted: [] } });
  app().reset();
  useLedgerStore.setState({ ledgers: {}, sync: { dirty: {}, deleted: [], cursors: {} } });
});

describe('backing up trips and costs', () => {
  it('uploads trips, plans, people and costs made before signing in', async () => {
    const server = fakeServer();
    const { tripId } = planGoa();
    await server.sync();

    expect(server.tables.trips.get(tripId)).toMatchObject({ name: 'Goa', day_count: 2, currency: 'INR' });
    expect(server.live('trip_members').map((m) => [m.name, m.user_id])).toEqual([
      ['Asha', 'asha'],
      ['Priya', null],
    ]);
    expect(server.live('expenses')).toHaveLength(1);
    expect([...server.tables.trip_stops.values()]).toHaveLength(3);
    expect(app().tripSync.dirty).toEqual({});
    expect(ledger().sync.dirty).toEqual({});
  });

  it('then uploads only what changed', async () => {
    const server = fakeServer();
    const { tripId, me, priya } = planGoa();
    await server.sync();
    const id = ledger().addSettlement(tripId, {
      fromId: priya.id,
      toId: me.id,
      amountMinor: 45000,
      paidOn: '2026-12-03',
    });
    const { uploaded } = await server.sync();
    expect(uploaded).toBe(1);
    expect(server.tables.settlements.get(id)).toMatchObject({ from_member: priya.id, amount_minor: 45000 });
  });

  it('a removed place leaves the plan on the server too', async () => {
    const server = fakeServer();
    planGoa();
    await server.sync();
    app().removePlace(app().places.find((p) => p.name === 'Baga')!.id);
    await server.sync();
    expect(
      [...server.tables.trip_stops.values()]
        .filter((s) => !s.deleted_at)
        .map((s) => s.name)
        .sort(),
    ).toEqual(['Anjuna', 'Fontainhas']);
  });

  it('hand edits to a plan reach another phone, an emptied day included', async () => {
    const server = fakeServer();
    const { tripId } = planGoa();
    await server.sync();
    const [first, second] = app().trips[0].days;
    for (const placeId of second.placeIds) app().editPlan(tripId, { type: 'move', day: 1, placeId });
    app().editPlan(tripId, { type: 'remove', placeId: first.placeIds[0] });
    const edited = app().trips[0].days;
    expect(edited.map((d) => d.placeIds.length)).toEqual([2, 0]);
    expect(app().tripSync.dirty).toHaveProperty(tripId);
    await server.sync();

    twoPhones().use('second');
    await server.sync();
    expect(app().trips[0].days).toEqual(edited);
  });
});

describe('a second phone on the same account', () => {
  it('gets the trip, its plan and its costs, and knows which person is you', async () => {
    const server = fakeServer();
    const { tripId, me } = planGoa();
    const plan = app().trips[0].days;
    const names = (ids: string[]) => ids.map((id) => app().places.find((p) => p.id === id)?.name);
    const firstPlan = plan.map((d) => names(d.placeIds));
    await server.sync();

    twoPhones().use('second');
    await server.sync();
    const trip = app().trips.find((t) => t.id === tripId);
    expect(trip?.name).toBe('Goa');
    expect(trip?.days.map((d) => names(d.placeIds))).toEqual(firstPlan);
    const goa = ledger().ledgers[tripId];
    expect(goa.currency).toBe('INR');
    expect(goa.members.find((m) => m.id === me.id)?.isSelf).toBe(true);
    expect(goa.expenses[0]).toMatchObject({ title: 'Scooters', amountMinor: 90000 });
    // Downloading isn't a local change: nothing is queued to go straight back up.
    expect(app().tripSync.dirty).toEqual({});
    expect(ledger().sync.dirty).toEqual({});
  });

  it('keeps costs added on both phones at once', async () => {
    const server = fakeServer();
    const { tripId, me } = planGoa();
    await server.sync();
    const phones = twoPhones();
    phones.use('second');
    await server.sync();

    const cost = (id: string, title: string) => ({
      id,
      title,
      category: 'food' as const,
      spentOn: '2026-12-02',
      amountMinor: 1000,
      payers: [{ memberId: me.id, amountMinor: 1000 }],
      splitMode: 'equal' as const,
      shares: [{ memberId: me.id, amountMinor: 1000 }],
    });
    // Both offline, each adds a cost.
    ledger().saveExpense(tripId, cost('40000000-0000-4000-8000-000000000002', 'Fish thali'));
    phones.use('first');
    ledger().saveExpense(tripId, cost('40000000-0000-4000-8000-000000000003', 'Feni'));
    await server.sync(); // first uploads Feni
    phones.use('second');
    await server.sync(); // second uploads Fish thali and gets Feni
    const titles = () =>
      ledger()
        .ledgers[tripId].expenses.map((e) => e.title)
        .sort();
    expect(titles()).toEqual(['Feni', 'Fish thali', 'Scooters']);
    phones.use('first');
    await server.sync(); // first gets Fish thali
    expect(titles()).toEqual(['Feni', 'Fish thali', 'Scooters']);
  });

  it('hears about deleted costs and deleted trips', async () => {
    const server = fakeServer();
    const { tripId } = planGoa();
    await server.sync();
    const phones = twoPhones();
    phones.use('second');
    await server.sync();
    expect(ledger().ledgers[tripId].expenses).toHaveLength(1);

    phones.use('first');
    ledger().removeExpense(tripId, '40000000-0000-4000-8000-000000000001');
    await server.sync();
    phones.use('second');
    await server.sync();
    expect(ledger().ledgers[tripId].expenses).toHaveLength(0);

    app().removeTrip(tripId);
    await server.sync();
    expect(server.tables.trips.get(tripId)?.deleted_at).not.toBeNull();
    phones.use('first');
    await server.sync();
    expect(app().trips.find((t) => t.id === tripId)).toBeUndefined();
    expect(ledger().ledgers[tripId]).toBeUndefined();
  });
});

describe('an install from before trips synced', () => {
  it('queues the trips and costs it already has, when an account is attached', () => {
    const { tripId } = planGoa();
    const saved = JSON.parse(JSON.stringify({ app: app(), ledger: ledger() }));
    delete saved.app.tripSync;
    delete saved.ledger.sync;

    const signedIn = sanitize({ ...saved.app, sync: { ownerId: 'asha', dirty: {}, deleted: [] } });
    expect(Object.keys(signedIn.tripSync?.dirty ?? {})).toEqual([tripId]);
    expect(sanitize(saved.app).tripSync?.dirty).toEqual({});

    const costs = sanitizeLedgers(saved.ledger);
    expect(Object.keys(costs.sync?.dirty ?? {}).sort()).toEqual(
      [
        `currency:${tripId}`,
        'expense:40000000-0000-4000-8000-000000000001',
        'member:20000000-0000-4000-8000-00000000000a',
        'member:20000000-0000-4000-8000-00000000000d',
      ].sort(),
    );
  });
});
