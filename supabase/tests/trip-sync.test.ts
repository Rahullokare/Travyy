import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

/**
 * The `save_*` functions the phone syncs trips through (20261127000000_trip_sync.sql), called the
 * way Supabase's API calls them: as the signed-in user, under row-level security.
 */
const here = new URL('.', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, here), 'utf8');

const ASHA = '00000000-0000-4000-8000-00000000000a';
const BEN = '00000000-0000-4000-8000-00000000000b';
const TRIP = '10000000-0000-4000-8000-000000000001';
const OTHER_TRIP = '10000000-0000-4000-8000-000000000002';
const SELF = '20000000-0000-4000-8000-00000000000a';
const PRIYA = '20000000-0000-4000-8000-00000000000d';
const PLACE_A = '30000000-0000-4000-8000-000000000001';
const PLACE_B = '30000000-0000-4000-8000-000000000002';
const EXPENSE = '40000000-0000-4000-8000-000000000001';
const PAYMENT = '80000000-0000-4000-8000-000000000001';

type Row = Record<string, unknown>;
let db: PGlite;

async function as(user: string, sql: string, params: unknown[] = []) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: user })]);
  await db.exec('set role authenticated');
  try {
    return (await db.query<Row>(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
const call = (user: string, fn: string, payload: unknown) =>
  as(user, `select public.${fn}($1::jsonb)`, [JSON.stringify(payload)]);

const stop = (place_id: string, day: number, position: number, name: string) => ({
  place_id,
  day,
  position,
  name,
  city: 'Goa',
  country_code: 'IN',
  category: 'sight',
  lat: 15.49,
  lng: 73.83,
});
const trip = (stops: ReturnType<typeof stop>[], extra: Row = {}) => ({
  id: TRIP,
  name: 'Goa',
  city: 'Goa',
  day_count: 2,
  from_link: false,
  created_at: '2026-11-01T00:00:00.000Z',
  stops,
  ...extra,
});
const expense = (extra: Row = {}) => ({
  id: EXPENSE,
  trip_id: TRIP,
  title: 'Scooters',
  category: 'transport',
  spent_on: '2026-12-01',
  amount_minor: 90000,
  original: null,
  payers: [{ memberId: SELF, amountMinor: 90000 }],
  split_mode: 'equal',
  shares: [
    { memberId: SELF, amountMinor: 45000 },
    { memberId: PRIYA, amountMinor: 45000, input: 1 },
  ],
  stop: { placeId: PLACE_A, name: 'Fontainhas' },
  created_at: '2026-11-02T00:00:00.000Z',
  ...extra,
});

before(async () => {
  db = new PGlite();
  await db.exec(read('./supabase-shim.sql'));
  for (const file of readdirSync(new URL('../migrations/', here)).sort()) {
    await db.exec(read(`../migrations/${file}`));
  }
  await db.exec(`insert into auth.users (id) values ('${ASHA}'), ('${BEN}')`);
});

describe('saving a trip', () => {
  it('creates it with its plan, as its owner', async () => {
    await call(ASHA, 'save_trips', [
      trip([stop(PLACE_A, 1, 0, 'Fontainhas'), stop(PLACE_B, 2, 0, 'Anjuna')]),
    ]);
    const [row] = await as(ASHA, 'select owner_id, name, day_count, from_link, created_at from trips');
    assert.equal(row.owner_id, ASHA);
    assert.equal(row.day_count, 2);
    assert.equal((row.created_at as Date).toISOString(), '2026-11-01T00:00:00.000Z');
    const stops = await as(
      ASHA,
      'select place_id, day from trip_stops where deleted_at is null order by day',
    );
    assert.deepEqual(stops, [
      { place_id: PLACE_A, day: 1 },
      { place_id: PLACE_B, day: 2 },
    ]);
  });

  it('again replaces the plan: moved stops keep their row, dropped ones are marked deleted', async () => {
    const before = await as(ASHA, 'select id from trip_stops where place_id = $1', [PLACE_A]);
    await call(ASHA, 'save_trips', [trip([stop(PLACE_A, 2, 1, 'Fontainhas')], { name: 'Goa trip' })]);
    const rows = await as(ASHA, 'select id, place_id, day, deleted_at from trip_stops order by place_id');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].id, before[0].id);
    assert.equal(rows[0].day, 2);
    assert.equal(rows[0].deleted_at, null);
    assert.notEqual(rows[1].deleted_at, null);
    assert.equal((await as(ASHA, 'select name from trips'))[0].name, 'Goa trip');
  });

  it('brings back a stop that was dropped earlier', async () => {
    await call(ASHA, 'save_trips', [
      trip([stop(PLACE_A, 1, 0, 'Fontainhas'), stop(PLACE_B, 1, 1, 'Anjuna')]),
    ]);
    assert.equal((await as(ASHA, 'select id from trip_stops where deleted_at is null')).length, 2);
  });

  it('cannot overwrite someone else’s trip', async () => {
    await assert.rejects(call(BEN, 'save_trips', [trip([], { name: 'Ben’s now' })]), /duplicate key/);
    assert.equal((await as(ASHA, 'select name from trips'))[0].name, 'Goa');
  });
});

describe('saving costs', () => {
  it('links the person holding the phone to their account, and only once per trip', async () => {
    await as(ASHA, `update trips set currency = 'INR' where id = $1`, [TRIP]);
    await call(ASHA, 'save_trip_members', [
      { id: SELF, trip_id: TRIP, name: 'Asha', is_self: true },
      { id: PRIYA, trip_id: TRIP, name: 'Priya', is_self: false },
    ]);
    // A second phone made its own "me" for the same trip: it stays a name.
    const second = '20000000-0000-4000-8000-0000000000aa';
    await call(ASHA, 'save_trip_members', [{ id: second, trip_id: TRIP, name: 'Asha (2)', is_self: true }]);
    const rows = await as(ASHA, 'select id, user_id from trip_members order by id');
    assert.deepEqual(rows, [
      { id: SELF, user_id: ASHA },
      { id: PRIYA, user_id: null },
      { id: second, user_id: null },
    ]);
  });

  it('stores an expense as the phone has it, and updates it in place', async () => {
    await call(ASHA, 'save_expenses', [expense()]);
    await call(ASHA, 'save_expenses', [expense({ title: 'Scooter hire' })]);
    const [row] = await as(ASHA, 'select title, original, shares, stop, amount_minor from expenses');
    assert.equal(row.title, 'Scooter hire');
    assert.equal(row.original, null);
    assert.deepEqual((row.shares as Row[])[1], { memberId: PRIYA, amountMinor: 45000, input: 1 });
    assert.deepEqual(row.stop, { placeId: PLACE_A, name: 'Fontainhas' });
    assert.equal(Number(row.amount_minor), 90000);
  });

  it('still refuses an expense that does not add up', async () => {
    await assert.rejects(call(ASHA, 'save_expenses', [expense({ amount_minor: 1 })]), /payers_add_up/);
  });

  it('stores a payment between two people on the trip', async () => {
    const payment = {
      id: PAYMENT,
      trip_id: TRIP,
      from_member: PRIYA,
      to_member: SELF,
      amount_minor: 45000,
      paid_on: '2026-12-03',
      created_at: '2026-12-03T10:00:00.000Z',
    };
    await call(ASHA, 'save_settlements', [payment]);
    await call(ASHA, 'save_settlements', [{ ...payment, amount_minor: 40000 }]);
    const [row] = await as(ASHA, 'select amount_minor from settlements');
    assert.equal(Number(row.amount_minor), 40000);
  });

  it('never moves a record to another trip', async () => {
    await call(ASHA, 'save_trips', [trip([], { id: OTHER_TRIP, name: 'Elsewhere' })]);
    await call(ASHA, 'save_expenses', [expense({ trip_id: OTHER_TRIP, title: 'Moved?' })]);
    const [row] = await as(ASHA, 'select trip_id, title from expenses');
    assert.deepEqual(row, { trip_id: TRIP, title: 'Scooter hire' });
  });

  it('is refused on a trip you are not on', async () => {
    await assert.rejects(
      call(BEN, 'save_expenses', [expense({ id: crypto.randomUUID() })]),
      /row-level security/,
    );
    await assert.rejects(
      call(BEN, 'save_trip_members', [
        { id: crypto.randomUUID(), trip_id: TRIP, name: 'Ben', is_self: true },
      ]),
      /row-level security/,
    );
  });

  it('brings back a record deleted on another phone when it is saved again', async () => {
    await as(ASHA, 'update expenses set deleted_at = now()');
    await call(ASHA, 'save_expenses', [expense()]);
    assert.equal((await as(ASHA, 'select deleted_at from expenses'))[0].deleted_at, null);
  });
});
