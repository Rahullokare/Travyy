import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

/**
 * `delete_account` (20261205000000_delete_account.sql): the server deletes everything of the
 * caller's, then their sign-in. Asha deletes her account; Ben, who shares a vault and a trip each
 * way with her, keeps everything of his.
 */
const here = new URL('.', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, here), 'utf8');

const ASHA = '00000000-0000-4000-8000-00000000000a';
const BEN = '00000000-0000-4000-8000-00000000000b';
const ASHA_PLACE = '30000000-0000-4000-8000-00000000000a';
const BEN_PLACE = '30000000-0000-4000-8000-00000000000b';
const ASHA_VAULT = '50000000-0000-4000-8000-00000000000a';
const BEN_VAULT = '50000000-0000-4000-8000-00000000000b';
const ASHA_TRIP = '10000000-0000-4000-8000-00000000000a';
const BEN_TRIP = '10000000-0000-4000-8000-00000000000b';
// People on each trip: [trip owner, the other one].
const A_SELF = '20000000-0000-4000-8000-0000000000a1';
const A_BEN = '20000000-0000-4000-8000-0000000000a2';
const B_SELF = '20000000-0000-4000-8000-0000000000b1';
const B_ASHA = '20000000-0000-4000-8000-0000000000b2';

type Row = Record<string, unknown>;
let db: PGlite;

async function as(user: string | null, role: 'anon' | 'authenticated' | 'service_role', sql: string) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    user ? JSON.stringify({ sub: user }) : '',
  ]);
  await db.exec(`set role ${role}`);
  try {
    return (await db.query<Row>(sql)).rows;
  } finally {
    await db.exec('reset role');
  }
}
const deleteAccount = (
  role: 'anon' | 'authenticated' | 'service_role',
  account: string,
  user: string | null = null,
) => as(user, role, `select public.delete_account('${account}')`);

const rows = async (sql: string) => (await db.query<Row>(sql)).rows;

/** Every row in a public table with a uuid column holding `id`, as "table.column". */
async function mentionsOf(id: string): Promise<string[]> {
  const columns = await rows(`
    select table_name, column_name from information_schema.columns
    where table_schema = 'public' and data_type = 'uuid' order by table_name, column_name`);
  const found: string[] = [];
  for (const { table_name, column_name } of columns) {
    const [{ n }] = await rows(
      `select count(*)::int as n from public.${table_name as string} where ${column_name as string} = '${id}'`,
    );
    if ((n as number) > 0) found.push(`${table_name}.${column_name}`);
  }
  return found;
}

/** What Ben has, in full, apart from the shared trip rows that may only lose their link to Asha. */
const bensThings = () =>
  rows(`
    select jsonb_build_object(
      'profile', (select to_jsonb(p) from profiles p where id = '${BEN}'),
      'places', (select jsonb_agg(to_jsonb(p) order by id) from places p where user_id = '${BEN}'),
      'vault', (select to_jsonb(v) from vaults v where id = '${BEN_VAULT}'),
      'spots', (select jsonb_agg(to_jsonb(s) order by id) from vault_spots s where added_by = '${BEN}' and vault_id = '${BEN_VAULT}'),
      'trip', (select to_jsonb(t) from trips t where id = '${BEN_TRIP}'),
      'entitlements', (select to_jsonb(e) from entitlements e where user_id = '${BEN}'),
      'ai_usage', (select jsonb_agg(to_jsonb(u)) from ai_usage u where user_id = '${BEN}')
    ) as things`);

const place = (id: string, user: string) =>
  `insert into places (id, user_id, name, category, lat, lng, source_platform)
   values ('${id}', '${user}', 'Cafe', 'cafe', 15.5, 73.8, 'manual');`;
const spot = (n: number, vault: string, user: string) =>
  `insert into vault_spots (id, vault_id, name, category, lat, lng, added_by)
   values ('60000000-0000-4000-8000-00000000000${n}', '${vault}', 'Spot ${n}', 'sight', 15.5, 73.8, '${user}');`;
const trip = (
  id: string,
  owner: string,
  self: string,
  other: string,
  selfName: string,
  otherName: string,
  otherUser: string,
) => `
  insert into trips (id, owner_id, name) values ('${id}', '${owner}', 'Goa');
  insert into trip_members (id, trip_id, name, user_id) values
    ('${self}', '${id}', '${selfName}', '${owner}'), ('${other}', '${id}', '${otherName}', '${otherUser}');`;
/** An expense and a payment on `tripId`, both entered by `by`, paid by `payer` for both people. */
const money = (n: number, tripId: string, payer: string, other: string, by: string) => `
  insert into trip_stops (id, trip_id, day, name, category, lat, lng, added_by)
  values ('70000000-0000-4000-8000-00000000000${n}', '${tripId}', 1, 'Fort', 'sight', 15.5, 73.8, '${by}');
  insert into expenses (id, trip_id, title, category, spent_on, amount_minor, payers, split_mode, shares, created_by)
  values ('40000000-0000-4000-8000-00000000000${n}', '${tripId}', 'Dinner', 'food', '2026-11-01', 1000,
    '[{"memberId": "${payer}", "amountMinor": 1000}]', 'equal',
    '[{"memberId": "${payer}", "amountMinor": 500}, {"memberId": "${other}", "amountMinor": 500}]', '${by}');
  insert into settlements (id, trip_id, from_member, to_member, amount_minor, paid_on, created_by)
  values ('80000000-0000-4000-8000-00000000000${n}', '${tripId}', '${other}', '${payer}', 500, '2026-11-02', '${by}');`;

before(async () => {
  db = new PGlite();
  await db.exec(read('./supabase-shim.sql'));
  for (const file of readdirSync(new URL('../migrations/', here)).sort()) {
    await db.exec(read(`../migrations/${file}`));
  }
  // As the database owner, outside row-level security: just the starting state.
  await db.exec(`
    insert into auth.users (id) values ('${ASHA}'), ('${BEN}');
    update profiles set display_name = 'Asha', username = 'asha', bio = 'Hi' where id = '${ASHA}';
    update profiles set display_name = 'Ben', username = 'ben' where id = '${BEN}';
    ${place(ASHA_PLACE, ASHA)}
    ${place(BEN_PLACE, BEN)}

    insert into vaults (id, user_id, name, place_ids) values
      ('${ASHA_VAULT}', '${ASHA}', 'Asha''s Goa', '{${ASHA_PLACE}}'),
      ('${BEN_VAULT}', '${BEN}', 'Ben''s Goa', '{${BEN_PLACE}}');
    insert into vault_members (vault_id, user_id) values ('${ASHA_VAULT}', '${BEN}'), ('${BEN_VAULT}', '${ASHA}');
    ${spot(1, ASHA_VAULT, ASHA)}
    ${spot(2, ASHA_VAULT, BEN)}
    ${spot(3, BEN_VAULT, ASHA)}
    ${spot(4, BEN_VAULT, BEN)}

    ${trip(ASHA_TRIP, ASHA, A_SELF, A_BEN, 'Asha', 'Ben', BEN)}
    ${money(1, ASHA_TRIP, A_SELF, A_BEN, ASHA)}
    ${trip(BEN_TRIP, BEN, B_SELF, B_ASHA, 'Ben', 'Asha', ASHA)}
    ${money(2, BEN_TRIP, B_ASHA, B_SELF, ASHA)}
    ${money(3, BEN_TRIP, B_SELF, B_ASHA, BEN)}

    insert into entitlements (user_id, is_pro) values ('${ASHA}', true), ('${BEN}', true);
    insert into ai_usage (user_id, month, imports) values ('${ASHA}', '2026-11', 3), ('${BEN}', '2026-11', 2);
  `);
});

describe('deleting an account', () => {
  it('can be done only by the server, not by a signed-in user or anyone else', async () => {
    await assert.rejects(deleteAccount('authenticated', ASHA, ASHA), /permission denied/);
    await assert.rejects(deleteAccount('authenticated', BEN, ASHA), /permission denied/);
    await assert.rejects(deleteAccount('anon', ASHA), /permission denied/);
    assert.ok((await mentionsOf(ASHA)).length > 5, 'nothing was deleted');
  });

  let bensBefore: Row[];
  it('leaves nothing of the account behind', async () => {
    bensBefore = await bensThings();
    await deleteAccount('service_role', ASHA);

    assert.deepEqual(await mentionsOf(ASHA), []);
    for (const id of [ASHA_PLACE, ASHA_VAULT, ASHA_TRIP, A_SELF, A_BEN]) {
      assert.deepEqual(await mentionsOf(id), [], `${id} is still referenced`);
    }
    // Her username, name and bio went with her profile.
    assert.deepEqual(
      await rows(`select id from profiles where username = 'asha' or display_name = 'Asha'`),
      [],
    );
    // What Supabase's admin API does next: her sign-in goes too, with nothing left pointing at it.
    await db.exec(`delete from auth.users where id = '${ASHA}'`);
  });

  it("leaves everything of Ben's as it was", async () => {
    assert.deepEqual(await bensThings(), bensBefore);
    assert.deepEqual(
      (await rows(`select name from vault_spots order by name`)).map((r) => r.name),
      ['Spot 4'],
      "Ben's spot in Asha's vault went with her vault; hers in his went with her",
    );
  });

  it("keeps Ben's trip ledger whole, with Asha as a plain name", async () => {
    assert.deepEqual(
      await rows(`select id, name, user_id from trip_members where trip_id = '${BEN_TRIP}' order by id`),
      [
        { id: B_SELF, name: 'Ben', user_id: BEN },
        { id: B_ASHA, name: 'Asha', user_id: null },
      ],
    );
    assert.deepEqual(
      await rows(`select id, created_by from expenses where trip_id = '${BEN_TRIP}' order by id`),
      [
        { id: '40000000-0000-4000-8000-000000000002', created_by: null },
        { id: '40000000-0000-4000-8000-000000000003', created_by: BEN },
      ],
    );
    assert.deepEqual(await rows(`select count(*)::int as n from settlements where trip_id = '${BEN_TRIP}'`), [
      { n: 2 },
    ]);
    assert.deepEqual(
      await rows(`select added_by from trip_stops where trip_id = '${BEN_TRIP}' order by id`),
      [{ added_by: null }, { added_by: BEN }],
    );
  });

  it('can run again, for a retry, without failing', async () => {
    await deleteAccount('service_role', ASHA);
    assert.deepEqual(await mentionsOf(ASHA), []);
  });
});
