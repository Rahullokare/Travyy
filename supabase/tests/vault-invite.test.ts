import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

/** What an invite link shows before joining (20261204000000_vault_invite.sql). */
const here = new URL('.', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, here), 'utf8');

const ASHA = '00000000-0000-4000-8000-00000000000a';
const BEN = '00000000-0000-4000-8000-00000000000b';
const CARA = '00000000-0000-4000-8000-00000000000c';
const DEV = '00000000-0000-4000-8000-00000000000d';
const VAULT = '00000000-0000-4000-8000-0000000000f1';
let db: PGlite;
let token: string;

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
const invite = async (user: string | null, t = token) =>
  (await as(user, 'select * from vault_invite($1)', [t], user ? 'authenticated' : 'anon')).rows[0];

before(async () => {
  db = new PGlite();
  await db.exec(read('./supabase-shim.sql'));
  for (const file of readdirSync(new URL('../migrations/', here)).sort()) {
    await db.exec(read(`../migrations/${file}`));
  }
  await db.exec(`insert into auth.users (id) values ('${ASHA}'), ('${BEN}'), ('${CARA}'), ('${DEV}')`);
  await db.exec(`update profiles set display_name = 'Asha', username = 'asha' where id = '${ASHA}'`);
  await as(ASHA, `insert into vaults (id, name, emoji) values ($1, 'Goa weekend', '🌴')`, [VAULT]);
  token = (await as(ASHA, 'select invite_token from vaults where id = $1', [VAULT])).rows[0]
    .invite_token as string;
  await as(BEN, 'select join_vault($1)', [token]);
  await as(CARA, 'select join_vault($1)', [token]);
  await as(ASHA, 'update vault_members set role = $2 where user_id = $1', [CARA, 'viewer']);
  for (const name of ['Fontainhas', 'Thalassa']) {
    await as(
      BEN,
      `insert into vault_spots (id, vault_id, name, category, lat, lng)
       values (gen_random_uuid(), $1, $2, 'food', 15.5, 73.8)`,
      [VAULT, name],
    );
  }
});

describe('an invite link', () => {
  it('shows a newcomer the vault, whose it is and how big, but not its id', async () => {
    assert.deepEqual(await invite(DEV), {
      vault_id: null,
      name: 'Goa weekend',
      emoji: '🌴',
      owner_name: 'Asha',
      owner_username: 'asha',
      spots: 2,
      people: 3,
      you: null,
    });
  });

  it('works signed out too, so the page can say what you’re joining', async () => {
    const row = await invite(null);
    assert.equal(row.name, 'Goa weekend');
    assert.equal(row.you, null);
    assert.equal(row.vault_id, null);
  });

  it('tells people already in the vault, with their role and the id to open it', async () => {
    assert.deepEqual(
      [await invite(ASHA), await invite(BEN), await invite(CARA)].map((r) => [r.you, r.vault_id]),
      [
        ['owner', VAULT],
        ['editor', VAULT],
        ['viewer', VAULT],
      ],
    );
  });

  it('shows nothing for a made-up, cancelled or deleted link', async () => {
    assert.equal(await invite(DEV, '00000000-0000-4000-8000-000000000999'), undefined);

    await as(ASHA, 'update vaults set invite_token = gen_random_uuid() where id = $1', [VAULT]);
    assert.equal(await invite(DEV), undefined);
    token = (await as(ASHA, 'select invite_token from vaults where id = $1', [VAULT])).rows[0]
      .invite_token as string;
    assert.equal((await invite(DEV)).name, 'Goa weekend');

    await as(ASHA, 'update vaults set deleted_at = now() where id = $1', [VAULT]);
    assert.equal(await invite(DEV), undefined);
    assert.equal(await invite(BEN), undefined);
  });

  it('counts someone who left as gone', async () => {
    await as(ASHA, 'update vaults set deleted_at = null where id = $1', [VAULT]);
    await as(BEN, 'delete from vault_members where user_id = $1', [BEN]);
    const row = await invite(BEN);
    assert.equal(row.you, null);
    assert.equal(row.people, 2);
  });
});
