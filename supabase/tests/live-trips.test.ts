import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { beforeEach, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

/**
 * Trips friends join from a link (20261224000000_live_trips.sql): what an editor and a viewer may
 * do, that neither can give themselves more, and that two people saving at once keep both changes.
 */
const here = new URL('.', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, here), 'utf8');

const ASHA = '00000000-0000-4000-8000-00000000000a';
const BEN = '00000000-0000-4000-8000-00000000000b';
const CARA = '00000000-0000-4000-8000-00000000000c';
const TRIP = '10000000-0000-4000-8000-000000000001';
const SELF = '20000000-0000-4000-8000-00000000000a';
const PRIYA = '20000000-0000-4000-8000-00000000000d';
const FORT = '30000000-0000-4000-8000-000000000001';
const BEACH = '30000000-0000-4000-8000-000000000002';
const CAFE = '30000000-0000-4000-8000-000000000003';
const EXPENSE = '40000000-0000-4000-8000-000000000001';

type Row = Record<string, unknown>;
let db: PGlite;

async function as(user: string | null, sql: string, params: unknown[] = []) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    user ? JSON.stringify({ sub: user }) : '',
  ]);
  await db.exec(`set role ${user ? 'authenticated' : 'anon'}`);
  try {
    const result = await db.query<Row>(sql, params);
    return { rows: result.rows, count: result.affectedRows ?? 0 };
  } finally {
    await db.exec('reset role');
  }
}
const save = (user: string, fn: string, payload: unknown) =>
  as(user, `select public.${fn}($1::jsonb)`, [JSON.stringify(payload)]);
const link = async (user: string, role: 'editor' | 'viewer') =>
  (await as(user, 'select trip_invite_link($1, $2) as t', [TRIP, role])).rows[0].t as string;
const join = (user: string, token: string, claim: string | null = null) =>
  as(user, 'select join_trip($1, $2)', [token, claim]);
const count = async (user: string, table: string) => (await as(user, `select * from ${table}`)).rows.length;

const stop = (place_id: string, day = 1, position = 0) => ({
  place_id,
  day,
  position,
  name: 'Stop',
  city: 'Goa',
  country_code: 'IN',
  category: 'sight',
  lat: 15.5,
  lng: 73.8,
});
const trip = (stops: object[], extra: Row = {}) => ({
  id: TRIP,
  name: 'Goa',
  city: 'Goa',
  day_count: 2,
  stops,
  ...extra,
});
const expense = (id = EXPENSE, member = SELF) => ({
  id,
  trip_id: TRIP,
  title: 'Dinner',
  category: 'food',
  spent_on: '2026-12-20',
  amount_minor: 100,
  payers: [{ memberId: member, amountMinor: 100 }],
  split_mode: 'equal',
  shares: [{ memberId: member, amountMinor: 100 }],
});
const live = async () =>
  (await as(ASHA, 'select place_id from trip_stops where deleted_at is null order by place_id')).rows.map(
    (r) => r.place_id,
  );

let template: Blob | undefined;
beforeEach(async () => {
  if (template) {
    db = new PGlite({ loadDataDir: template });
    return;
  }
  db = new PGlite();
  await db.exec(read('./supabase-shim.sql'));
  for (const file of readdirSync(new URL('../migrations/', here)).sort()) {
    await db.exec(read(`../migrations/${file}`));
  }
  await db.exec(`insert into auth.users (id) values ('${ASHA}'), ('${BEN}'), ('${CARA}');
    update profiles set display_name = 'Asha' where id = '${ASHA}';
    update profiles set display_name = 'Ben' where id = '${BEN}';`);
  await save(ASHA, 'save_trips', [trip([stop(FORT), stop(BEACH, 2)])]);
  await as(ASHA, `update trips set currency = 'INR'`);
  await save(ASHA, 'save_trip_members', [
    { id: SELF, trip_id: TRIP, name: 'Asha', is_self: true },
    { id: PRIYA, trip_id: TRIP, name: 'Priya', is_self: false },
  ]);
  await save(ASHA, 'save_expenses', [expense()]);
  template = await db.dumpDataDir('none');
});

describe('an edit link', () => {
  it('lets a friend change the plan and the costs of the same trip', async () => {
    await join(BEN, await link(ASHA, 'editor'));
    await save(BEN, 'save_trips', [trip([stop(FORT), stop(BEACH, 2), stop(CAFE, 2, 1)], { removed: [] })]);
    await save(BEN, 'save_expenses', [expense(crypto.randomUUID())]);
    assert.deepEqual(await live(), [FORT, BEACH, CAFE]);
    assert.equal(await count(ASHA, 'expenses'), 2);
  });

  it('keeps a stop one person added while the other was saving', async () => {
    await join(BEN, await link(ASHA, 'editor'));
    await save(ASHA, 'save_trips', [trip([stop(FORT), stop(BEACH, 2), stop(CAFE)], { removed: [] })]);
    // Ben hasn't seen the café yet, and takes the beach out.
    await save(BEN, 'save_trips', [trip([stop(FORT)], { removed: [BEACH] })]);
    assert.deepEqual(await live(), [FORT, CAFE]);
  });

  it('can’t delete the trip, or bring back one its owner deleted', async () => {
    await join(BEN, await link(ASHA, 'editor'));
    await as(BEN, 'update trips set deleted_at = now()');
    assert.equal((await as(ASHA, 'select deleted_at from trips')).rows[0].deleted_at, null);
    await as(ASHA, 'update trips set deleted_at = now()');
    await save(BEN, 'save_trips', [trip([stop(FORT)], { removed: [] })]);
    assert.notEqual((await as(ASHA, 'select deleted_at from trips')).rows[0].deleted_at, null);
    // The owner still can, as before.
    await save(ASHA, 'save_trips', [trip([stop(FORT)])]);
    assert.equal((await as(ASHA, 'select deleted_at from trips')).rows[0].deleted_at, null);
  });

  it('saves the people on a trip even when some have accounts', async () => {
    await join(BEN, await link(ASHA, 'editor'), PRIYA);
    await save(ASHA, 'save_trip_members', [
      { id: SELF, trip_id: TRIP, name: 'Asha L', is_self: true },
      { id: PRIYA, trip_id: TRIP, name: 'Not Ben', is_self: false },
    ]);
    const { rows } = await as(ASHA, 'select name, user_id from trip_members order by id');
    assert.deepEqual(rows, [
      { name: 'Asha L', user_id: ASHA },
      { name: 'Priya', user_id: BEN },
    ]);
  });

  it('makes the trip new to the phones of whoever joined', async () => {
    const before = (await as(ASHA, 'select updated_at from trips')).rows[0].updated_at as Date;
    await join(BEN, await link(ASHA, 'editor'));
    const after = (await as(BEN, 'select updated_at from trips')).rows[0].updated_at as Date;
    assert.ok(after > before);
  });
});

describe('a view-only link', () => {
  beforeEach(async () => {
    await join(CARA, await link(ASHA, 'viewer'));
  });

  it('shows the plan and the people, not the costs', async () => {
    assert.equal(await count(CARA, 'trips'), 1);
    assert.equal(await count(CARA, 'trip_stops'), 2);
    assert.equal(await count(CARA, 'trip_members'), 3);
    assert.equal(await count(CARA, 'expenses'), 0);
  });

  it('changes nothing', async () => {
    await assert.rejects(save(CARA, 'save_trips', [trip([], { removed: [FORT] })]), /duplicate key/);
    assert.equal((await as(CARA, `update trips set name = 'Mine'`)).count, 0);
    assert.equal((await as(CARA, 'update trip_stops set deleted_at = now()')).count, 0);
    assert.equal((await as(CARA, 'delete from trip_stops')).count, 0);
    await assert.rejects(save(CARA, 'save_expenses', [expense(crypto.randomUUID())]), /row-level security/);
    await assert.rejects(
      save(CARA, 'save_trip_members', [{ id: crypto.randomUUID(), trip_id: TRIP, name: 'X' }]),
      /row-level security/,
    );
    assert.deepEqual(await live(), [FORT, BEACH]);
  });

  it('can’t be turned into editing', async () => {
    await assert.rejects(as(CARA, `update trip_members set role = 'editor'`), /permission denied/);
    await assert.rejects(link(CARA, 'editor'), /not_an_editor/);
    await assert.rejects(as(CARA, 'select * from trip_invites'), /permission denied/);
    // The token on the trip row, which everyone on the trip can read, opens nothing.
    const { rows } = await as(CARA, 'select invite_token from trips');
    await assert.rejects(join(CARA, rows[0].invite_token as string), /no longer valid/);
    // Taking over an unclaimed name, whose role is editor.
    assert.equal(
      (await as(CARA, 'update trip_members set user_id = $1 where id = $2', [CARA, PRIYA])).count,
      0,
    );
    await assert.rejects(
      as(CARA, 'select set_trip_role($1, $2, $3)', [TRIP, CARA, 'editor']),
      /only_the_owner/,
    );
  });

  it('is raised by an edit link, and an edit link is never lowered by a view link', async () => {
    await join(CARA, await link(ASHA, 'editor'));
    await join(CARA, await link(ASHA, 'viewer'));
    assert.equal((await as(CARA, 'select role from my_shared_trips()')).rows[0].role, 'editor');
    assert.equal(await count(CARA, 'expenses'), 1);
  });
});

describe('what a link shows before joining', () => {
  it('names the trip to anyone, and its id and names only to who should have them', async () => {
    const token = await link(ASHA, 'editor');
    const open = async (user: string | null) =>
      (await as(user, 'select * from trip_invite($1)', [token])).rows[0];
    const out = await open(null);
    assert.equal(out.name, 'Goa');
    assert.equal(out.owner_name, 'Asha');
    assert.deepEqual([out.trip_id, out.role, out.stops, out.people, out.names], [null, 'editor', 2, 1, []]);
    assert.deepEqual((await open(BEN)).names, [{ id: PRIYA, name: 'Priya' }]);
    assert.equal((await open(ASHA)).you, 'owner');
    assert.equal((await as(null, 'select * from trip_invite(gen_random_uuid())')).rows.length, 0);
    await assert.rejects(as(null, 'select join_trip($1)', [token]), /permission denied/);
  });
});

describe('leaving and being taken out', () => {
  it('keeps a name that has costs, and tidies away one that has none', async () => {
    const token = await link(ASHA, 'editor');
    await join(BEN, token, PRIYA);
    await join(CARA, token);
    await save(BEN, 'save_expenses', [expense(crypto.randomUUID(), PRIYA)]);
    await as(BEN, 'select leave_trip($1)', [TRIP]);
    await as(CARA, 'select leave_trip($1)', [TRIP]);
    assert.equal(await count(BEN, 'trips'), 0);
    const { rows } = await as(ASHA, 'select name from trip_members where deleted_at is null order by name');
    assert.deepEqual(rows, [{ name: 'Asha' }, { name: 'Priya' }]);
    await assert.rejects(as(ASHA, 'select leave_trip($1)', [TRIP]), /owner_cannot_leave/);
  });

  it('is the owner’s call, and the old link doesn’t let them back in', async () => {
    const token = await link(ASHA, 'editor');
    await join(BEN, token);
    await join(CARA, token);
    await assert.rejects(as(CARA, 'select remove_from_trip($1, $2)', [TRIP, BEN]), /only_the_owner/);
    await as(ASHA, 'select remove_from_trip($1, $2)', [TRIP, BEN]);
    assert.equal(await count(BEN, 'trips'), 0);
    await assert.rejects(join(BEN, token), /no longer valid/);
  });

  it('making someone view-only cancels the edit link they hold', async () => {
    const token = await link(ASHA, 'editor');
    await join(BEN, token);
    await as(ASHA, 'select set_trip_role($1, $2, $3)', [TRIP, BEN, 'viewer']);
    await assert.rejects(join(BEN, token), /no longer valid/);
    assert.equal(await count(BEN, 'expenses'), 0);
    assert.equal(await count(BEN, 'trip_stops'), 2);
  });

  it('stopping takes everyone out', async () => {
    await join(BEN, await link(ASHA, 'editor'));
    const viewLink = await link(ASHA, 'viewer');
    await join(CARA, viewLink);
    await assert.rejects(as(BEN, 'select stop_sharing_trip($1)', [TRIP]), /only_the_owner/);
    await as(ASHA, 'select stop_sharing_trip($1)', [TRIP]);
    assert.equal((await count(BEN, 'trips')) + (await count(CARA, 'trips')), 0);
    assert.equal((await as(ASHA, 'select * from my_shared_trips()')).rows.length, 0);
    await assert.rejects(join(BEN, viewLink), /no longer valid/);
  });
});

describe('who and when', () => {
  it('lists people and shared trips only to those on them', async () => {
    assert.equal((await as(ASHA, 'select * from my_shared_trips()')).rows.length, 0);
    await join(BEN, await link(ASHA, 'editor'));
    const { rows } = await as(BEN, 'select display_name, role from trip_people($1)', [TRIP]);
    assert.deepEqual(rows, [
      { display_name: 'Asha', role: 'owner' },
      { display_name: 'Ben', role: 'editor' },
    ]);
    assert.equal((await as(CARA, 'select * from trip_people($1)', [TRIP])).rows.length, 0);
    assert.deepEqual((await as(ASHA, 'select role, people from my_shared_trips()')).rows, [
      { role: 'owner', people: 2 },
    ]);
  });

  it('says when a trip last changed, and nothing to outsiders', async () => {
    const at = async (user: string) =>
      (await as(user, 'select trip_changed_at($1) as at', [TRIP])).rows[0].at as Date | null;
    const before = await at(ASHA);
    await save(ASHA, 'save_expenses', [expense(crypto.randomUUID())]);
    assert.ok((await at(ASHA))! > before!);
    assert.equal(await at(BEN), null);
  });
});
