import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { deleteAccount } from './account.ts';

const URL = 'https://project.supabase.co';
const USER = '00000000-0000-4000-8000-00000000000a';

function recorder(responses: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init! });
    const next = responses.shift() ?? new Response('', { status: 500 });
    if (next instanceof Error) throw next;
    return next;
  };
  return { calls, fetch: fetch as typeof globalThis.fetch };
}

describe('deleteAccount', () => {
  it("deletes the account's data, then its sign-in, as the server", async () => {
    const { calls, fetch } = recorder([
      new Response(null, { status: 204 }),
      new Response('{}', { status: 200 }),
    ]);
    assert.deepEqual(await deleteAccount(USER, { url: URL, key: 'service-key', fetch }), { ok: true });

    assert.equal(calls[0].url, `${URL}/rest/v1/rpc/delete_account`);
    assert.equal(calls[0].init.method, 'POST');
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), { account: USER });
    assert.equal(calls[1].url, `${URL}/auth/v1/admin/users/${USER}`);
    assert.equal(calls[1].init.method, 'DELETE');
    for (const call of calls) {
      assert.equal((call.init.headers as Record<string, string>).Authorization, 'Bearer service-key');
    }
  });

  it('keeps the sign-in when the data could not be deleted, so the user can try again', async () => {
    const { calls, fetch } = recorder([new Response('{}', { status: 500 })]);
    assert.deepEqual(await deleteAccount(USER, { url: URL, key: 'k', fetch }), {
      ok: false,
      step: 'data',
      status: 500,
    });
    assert.equal(calls.length, 1);
  });

  it('reports a failed sign-in deletion, and counts one already gone as done', async () => {
    const failed = recorder([new Response(null, { status: 204 }), new Error('network down')]);
    assert.deepEqual(await deleteAccount(USER, { url: URL, key: 'k', fetch: failed.fetch }), {
      ok: false,
      step: 'auth',
    });
    const gone = recorder([new Response(null, { status: 204 }), new Response('{}', { status: 404 })]);
    assert.deepEqual(await deleteAccount(USER, { url: URL, key: 'k', fetch: gone.fetch }), { ok: true });
  });

  it('does nothing without the service key', async () => {
    const { calls, fetch } = recorder([]);
    assert.deepEqual(await deleteAccount(USER, { url: URL, key: '', fetch }), { ok: false, step: 'config' });
    assert.equal(calls.length, 0);
  });
});
