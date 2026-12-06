import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

/** `record_ai_import` (20261127010000_ai_usage_counter.sql): the server counts, nobody else can. */
const here = new URL('.', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, here), 'utf8');

const ASHA = '00000000-0000-4000-8000-00000000000a';
const BEN = '00000000-0000-4000-8000-00000000000b';
let db: PGlite;

async function as(
  user: string | null,
  role: 'authenticated' | 'service_role',
  sql: string,
  params: unknown[] = [],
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
const record = (
  role: 'authenticated' | 'service_role',
  account: string,
  month = '2026-11',
  user: string | null = null,
) => as(user, role, 'select public.record_ai_import($1, $2) as total', [account, month]);

before(async () => {
  db = new PGlite();
  await db.exec(read('./supabase-shim.sql'));
  for (const file of readdirSync(new URL('../migrations/', here)).sort()) {
    await db.exec(read(`../migrations/${file}`));
  }
  await db.exec(`insert into auth.users (id) values ('${ASHA}'), ('${BEN}')`);
});

describe('counting AI imports', () => {
  it('adds one per import for the server, per account and month', async () => {
    assert.equal((await record('service_role', ASHA))[0].total, 1);
    assert.equal((await record('service_role', ASHA))[0].total, 2);
    assert.equal((await record('service_role', ASHA, '2026-12'))[0].total, 1);
    assert.equal((await record('service_role', BEN))[0].total, 1);
  });

  it('is shown to its owner, and only to them', async () => {
    const mine = await as(ASHA, 'authenticated', 'select month, imports from ai_usage order by month');
    assert.deepEqual(mine, [
      { month: '2026-11', imports: 2 },
      { month: '2026-12', imports: 1 },
    ]);
  });

  it('cannot be called by a signed-in user, for themselves or anyone else', async () => {
    await assert.rejects(record('authenticated', ASHA, '2026-11', ASHA), /permission denied/);
    await assert.rejects(record('authenticated', BEN, '2026-11', ASHA), /permission denied/);
    await assert.rejects(
      as(ASHA, 'authenticated', `update ai_usage set imports = 0 where user_id = $1`, [ASHA]),
      /permission denied/,
    );
  });
});
