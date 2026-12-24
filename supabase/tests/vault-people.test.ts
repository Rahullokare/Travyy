import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

/** Who is in a shared vault and what each of them may do (20261203000000_vault_people.sql). */
const here = new URL('.', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, here), 'utf8');

const ASHA = '00000000-0000-4000-8000-00000000000a';
const BEN = '00000000-0000-4000-8000-00000000000b';
const CARA = '00000000-0000-4000-8000-00000000000c';
const DEV = '00000000-0000-4000-8000-00000000000d';
const VAULT = '00000000-0000-4000-8000-0000000000f1';
let db: PGlite;

async function as(user: string | null, sql: string, params: unknown[] = [], role = 'authenticated') {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    user ? JSON.stringify({ sub: user }) : '',
  ]);
  await db.exec(`set role ${role}`);
  try {
    return await db.query<Record<string, unknown>>(sql, params);
  } finally {
    await db.exec('reset role');
  }
}
const people = async (user: string) =>
  (await as(user, 'select * from vault_people($1)', [VAULT])).rows.map((r) => ({
    name: r.display_name,
    username: r.username,
    role: r.role,
    spots: r.spots,
  }));
let spot = 0;
const addSpot = (user: string) =>
  as(
    user,
    `insert into vault_spots (id, vault_id, name, category, lat, lng)
     values (gen_random_uuid(), $1, $2, 'cafe', 15.6, 73.7) returning id`,
    [VAULT, `Spot ${++spot}`],
  );

before(async () => {
  db = new PGlite();
  await db.exec(read('./supabase-shim.sql'));
  for (const file of readdirSync(new URL('../migrations/', here)).sort()) {
    await db.exec(read(`../migrations/${file}`));
  }
  await db.exec(`insert into auth.users (id) values ('${ASHA}'), ('${BEN}'), ('${CARA}'), ('${DEV}')`);
  await db.exec(`update profiles set display_name = 'Asha', username = 'asha' where id = '${ASHA}'`);
  await db.exec(`update profiles set display_name = 'Ben' where id = '${BEN}'`);
  await db.exec(`update profiles set display_name = 'Cara', username = 'cara.k' where id = '${CARA}'`);

  await as(ASHA, `insert into vaults (id, name) values ($1, 'Goa weekend')`, [VAULT]);
  const token = (await as(ASHA, 'select invite_token from vaults where id = $1', [VAULT])).rows[0]
    .invite_token;
  await as(BEN, 'select join_vault($1)', [token]);
  await as(CARA, 'select join_vault($1)', [token]);
});

describe('the people in a vault', () => {
  it('are listed for everyone in it: owner first, with names, usernames and spot counts', async () => {
    await addSpot(ASHA);
    await addSpot(ASHA);
    await addSpot(BEN);
    const expected = [
      { name: 'Asha', username: 'asha', role: 'owner', spots: 2 },
      { name: 'Ben', username: null, role: 'editor', spots: 1 },
      { name: 'Cara', username: 'cara.k', role: 'editor', spots: 0 },
    ];
    assert.deepEqual(await people(ASHA), expected);
    assert.deepEqual(await people(CARA), expected);
  });

  it('are nobody else’s business', async () => {
    assert.deepEqual(await people(DEV), []);
    await assert.rejects(as(null, 'select * from vault_people($1)', [VAULT], 'anon'), /permission denied/);
  });

  it('don’t count spots that were taken out', async () => {
    const [{ id }] = (await addSpot(CARA)).rows;
    assert.equal((await people(ASHA))[2].spots, 1);
    await as(CARA, 'update vault_spots set deleted_at = now() where id = $1', [id]);
    assert.equal((await people(ASHA))[2].spots, 0);
  });
});

describe('roles', () => {
  it('are set by the owner only', async () => {
    const setCara = (user: string, role: string) =>
      as(user, 'update vault_members set role = $2 where vault_id = $1 and user_id = $3', [
        VAULT,
        role,
        CARA,
      ]);
    // A member can't change anyone's role, their own included.
    assert.equal((await setCara(BEN, 'viewer')).affectedRows, 0);
    assert.equal((await setCara(CARA, 'viewer')).affectedRows, 0);
    assert.equal((await setCara(ASHA, 'viewer')).affectedRows, 1);
    await assert.rejects(setCara(ASHA, 'admin'), /check constraint/);
    // Only the role can change, not who or which vault.
    await assert.rejects(
      as(ASHA, 'update vault_members set user_id = $2 where user_id = $1', [CARA, DEV]),
      /permission denied/,
    );
    assert.equal((await people(ASHA))[2].role, 'viewer');
  });

  it('decide who can add and take out spots: viewers only look', async () => {
    await assert.rejects(addSpot(CARA), /row-level security/);
    const [{ id }] = (await addSpot(BEN)).rows;
    assert.equal(
      (await as(CARA, 'update vault_spots set deleted_at = now() where id = $1', [id])).affectedRows,
      0,
    );
    // A viewer still sees everything, and can still leave.
    assert.ok((await as(CARA, 'select id from vault_spots')).rows.length > 0);
    assert.equal((await as(CARA, 'delete from vault_members where user_id = $1', [CARA])).affectedRows, 1);
    assert.deepEqual(
      (await people(ASHA)).map((p) => p.name),
      ['Asha', 'Ben'],
    );
  });

  it('survive leaving: a viewer who rejoins is still a viewer, until the owner says otherwise', async () => {
    const token = (await as(ASHA, 'select invite_token from vaults where id = $1', [VAULT])).rows[0]
      .invite_token;
    const cara = async () => (await people(ASHA)).find((p) => p.name === 'Cara')?.role;
    const leave = (user: string) =>
      as(user, 'delete from vault_members where vault_id = $1 and user_id = $2', [VAULT, CARA]);
    // Cara left as a viewer in the test above.
    await as(CARA, 'select join_vault($1)', [token]);
    assert.equal(await cara(), 'viewer');
    await leave(CARA);
    await as(CARA, 'select join_vault($1)', [token]);
    await as(CARA, 'select join_vault($1)', [token]);
    assert.equal(await cara(), 'viewer');

    // Made an editor: leaving and coming back keeps that.
    await as(ASHA, `update vault_members set role = 'editor' where vault_id = $1 and user_id = $2`, [
      VAULT,
      CARA,
    ]);
    await leave(CARA);
    await as(CARA, 'select join_vault($1)', [token]);
    assert.equal(await cara(), 'editor');

    // Removed by the owner and invited again: a fresh start.
    await as(ASHA, `update vault_members set role = 'viewer' where vault_id = $1 and user_id = $2`, [
      VAULT,
      CARA,
    ]);
    await leave(ASHA);
    await as(CARA, 'select join_vault($1)', [token]);
    assert.equal(await cara(), 'editor');
    await assert.rejects(as(CARA, 'select * from private.vault_left_as_viewer'), /permission denied/);
  });

  it('start as editor for anyone who joins by link', async () => {
    const token = (await as(ASHA, 'select invite_token from vaults where id = $1', [VAULT])).rows[0]
      .invite_token;
    await as(DEV, 'select join_vault($1)', [token]);
    const dev = (await people(ASHA)).at(-1);
    assert.equal(dev?.role, 'editor');
    // No name yet is fine: the app shows a placeholder.
    assert.equal(dev?.name, null);
  });
});
