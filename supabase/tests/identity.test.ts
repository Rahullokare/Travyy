import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

/** Usernames, bios and who can read profiles (20261202000000_identity.sql). */
const here = new URL('.', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, here), 'utf8');

const ASHA = '00000000-0000-4000-8000-00000000000a';
const BEN = '00000000-0000-4000-8000-00000000000b';
const CARA = '00000000-0000-4000-8000-00000000000c';
const DEV = '00000000-0000-4000-8000-00000000000d';
const VAULT = '00000000-0000-4000-8000-0000000000f1';
let db: PGlite;

async function as(
  user: string | null,
  sql: string,
  params: unknown[] = [],
  role: 'authenticated' | 'anon' = 'authenticated',
) {
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    user ? JSON.stringify({ sub: user }) : '',
  ]);
  await db.exec(`set role ${role}`);
  try {
    return (await db.query<Record<string, unknown>>(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
}
const claim = (user: string, name: string) =>
  as(user, 'select claim_username($1) as username', [name]).then((rows) => rows[0].username);
const status = (user: string, name: string) =>
  as(user, 'select username_status($1) as status', [name]).then((rows) => rows[0].status);
/** Pretends the last username change happened `days` ago. */
const changedDaysAgo = (user: string, days: number) =>
  db.query(`update profiles set username_changed_at = now() - make_interval(days => $2) where id = $1`, [
    user,
    days,
  ]);

before(async () => {
  db = new PGlite();
  await db.exec(read('./supabase-shim.sql'));
  for (const file of readdirSync(new URL('../migrations/', here)).sort()) {
    await db.exec(read(`../migrations/${file}`));
  }
  await db.exec(`insert into auth.users (id) values ('${ASHA}'), ('${BEN}'), ('${CARA}'), ('${DEV}')`);
  await db.exec(`update profiles set display_name = 'Asha' where id = '${ASHA}'`);
  await db.exec(`update profiles set display_name = 'Ben' where id = '${BEN}'`);
  await db.exec(`update profiles set display_name = 'Cara' where id = '${CARA}'`);
});

describe('claiming a username', () => {
  it('checks the format, lower-cases it and drops a leading @', async () => {
    assert.equal(await status(ASHA, 'ab'), 'invalid');
    assert.equal(await status(ASHA, 'a'.repeat(21)), 'invalid');
    assert.equal(await status(ASHA, '.asha'), 'invalid');
    assert.equal(await status(ASHA, 'asha.'), 'invalid');
    assert.equal(await status(ASHA, 'as..ha'), 'invalid');
    assert.equal(await status(ASHA, 'asha k'), 'invalid');
    assert.equal(await status(ASHA, 'āsha'), 'invalid');
    assert.equal(await status(ASHA, '@Asha.K'), 'available');
    assert.equal(await claim(ASHA, '@Asha.K'), 'asha.k');
    assert.equal(await status(ASHA, 'ASHA.K'), 'yours');
    assert.equal(await status(BEN, 'asha.k'), 'taken');
  });

  it('refuses reserved names and anything that would pass for Travyy', async () => {
    assert.equal(await status(BEN, 'admin'), 'reserved');
    assert.equal(await status(BEN, 'travyy_support'), 'reserved');
    await assert.rejects(claim(BEN, 'support'), /username_reserved/);
    await assert.rejects(claim(BEN, 'a b'), /username_invalid/);
  });

  it('gives each name to one person', async () => {
    await assert.rejects(claim(BEN, 'Asha.K'), /username_taken/);
    assert.equal(await claim(BEN, 'ben'), 'ben');
  });

  it('allows one change right away, then one every 30 days', async () => {
    assert.equal(await claim(CARA, 'cara'), 'cara');
    assert.equal(await claim(CARA, 'cara.travels'), 'cara.travels');
    await assert.rejects(claim(CARA, 'cara2'), /username_too_soon/);
    // Claiming the name you already have is not a change.
    assert.equal(await claim(CARA, 'cara.travels'), 'cara.travels');
    await changedDaysAgo(CARA, 31);
    assert.equal(await claim(CARA, 'cara2'), 'cara2');
    // The old name is free again.
    assert.equal(await status(DEV, 'cara'), 'available');
  });

  it('cannot be written around: not by update, not signed out', async () => {
    await assert.rejects(
      as(BEN, `update profiles set username = 'bossman' where id = $1`, [BEN]),
      /permission denied/,
    );
    await assert.rejects(as(null, 'select claim_username($1)', ['ghost'], 'anon'), /permission denied/);
    await assert.rejects(as(null, 'select username_status($1)', ['ghost'], 'anon'), /permission denied/);
  });
});

describe('an account with no profile row', () => {
  // Accounts made before profiles were created automatically had none.
  it('gets one when it claims a username, and the name is really saved', async () => {
    const OLD = '00000000-0000-4000-8000-0000000000e1';
    await db.exec(`insert into auth.users (id) values ('${OLD}')`);
    await db.exec(`update auth.users set created_at = '2026-11-04T09:48:20Z' where id = '${OLD}'`);
    await db.exec(`delete from profiles where id = '${OLD}'`);
    assert.equal(await claim(OLD, 'early.bird'), 'early.bird');
    const rows = await db.query<{ username: string }>('select username from profiles where id = $1', [OLD]);
    assert.deepEqual(rows.rows, [{ username: 'early.bird' }]);
  });

  it('shows when the account was made, not when its profile row was added', async () => {
    const [profile] = await as(null, 'select joined_at from public_profile($1)', ['early.bird'], 'anon');
    assert.equal((profile.joined_at as Date).toISOString(), '2026-11-04T09:48:20.000Z');
  });
});

describe('bio', () => {
  it('is yours to change, up to 160 characters', async () => {
    await as(ASHA, `update profiles set bio = 'Cafés first, sights later' where id = $1`, [ASHA]);
    await assert.rejects(
      as(ASHA, `update profiles set bio = $2 where id = $1`, [ASHA, 'x'.repeat(161)]),
      /check constraint/,
    );
    const changed = await as(BEN, `update profiles set bio = 'hacked' where id = $1 returning id`, [ASHA]);
    assert.equal(changed.length, 0);
  });
});

describe('public profiles', () => {
  it('show name, username and bio to anyone with the link, signed out included', async () => {
    const [profile] = await as(null, 'select * from public_profile($1)', ['@ASHA.K'], 'anon');
    assert.equal(profile.username, 'asha.k');
    assert.equal(profile.display_name, 'Asha');
    assert.equal(profile.bio, 'Cafés first, sights later');
    assert.deepEqual(Object.keys(profile).sort(), ['bio', 'display_name', 'joined_at', 'username']);
  });

  it('only exist for accounts with a username', async () => {
    assert.equal((await as(null, 'select * from public_profile($1)', ['dev'], 'anon')).length, 0);
  });

  it('are not a way to read the profiles table', async () => {
    await assert.rejects(as(null, 'select * from profiles', [], 'anon'), /permission denied/);
  });
});

describe('who can read your profile row', () => {
  it('is you, and people in a shared vault with you', async () => {
    const names = async (user: string) =>
      (await as(user, 'select display_name from profiles order by display_name')).map((r) => r.display_name);
    assert.deepEqual(await names(BEN), ['Ben']);

    await as(ASHA, `insert into vaults (id, name) values ($1, 'Goa weekend')`, [VAULT]);
    const [{ invite_token: token }] = await as(ASHA, 'select invite_token from vaults where id = $1', [
      VAULT,
    ]);
    await as(BEN, 'select join_vault($1)', [token]);

    // Owner and member see each other; someone outside the vault sees neither.
    assert.deepEqual(await names(BEN), ['Asha', 'Ben']);
    assert.deepEqual(await names(ASHA), ['Asha', 'Ben']);
    assert.deepEqual(await names(CARA), ['Cara']);

    await as(CARA, 'select join_vault($1)', [token]);
    // Two members see each other too, not only the owner.
    assert.deepEqual(await names(BEN), ['Asha', 'Ben', 'Cara']);

    // Leaving ends it.
    await as(BEN, 'delete from vault_members where user_id = $1', [BEN]);
    assert.deepEqual(await names(BEN), ['Ben']);
  });
});
