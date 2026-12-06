import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { recordAiImport, usageMonth } from './usage.ts';

const URL = 'https://project.supabase.co';

describe('recordAiImport', () => {
  it('counts the import against the account and month, as the server', async () => {
    let sent: { url: string; init: RequestInit } | undefined;
    const total = await recordAiImport('user-1', {
      url: URL,
      key: 'service-key',
      now: new Date('2026-11-30T23:30:00Z'),
      fetch: async (url, init) => {
        sent = { url: String(url), init: init! };
        return new Response('4', { status: 200 });
      },
    });
    assert.equal(total, 4);
    assert.equal(sent?.url, `${URL}/rest/v1/rpc/record_ai_import`);
    assert.deepEqual(JSON.parse(String(sent?.init.body)), { account: 'user-1', month: '2026-11' });
    assert.equal((sent?.init.headers as Record<string, string>).Authorization, 'Bearer service-key');
  });

  it('does nothing without the service key', async () => {
    let called = false;
    const total = await recordAiImport('user-1', {
      url: URL,
      key: '',
      fetch: async () => {
        called = true;
        return new Response('1');
      },
    });
    assert.equal(total, undefined);
    assert.equal(called, false);
  });

  it('never throws when the database fails or is unreachable', async () => {
    const options = { url: URL, key: 'k' };
    assert.equal(
      await recordAiImport('u', { ...options, fetch: async () => new Response('nope', { status: 500 }) }),
      undefined,
    );
    assert.equal(
      await recordAiImport('u', {
        ...options,
        fetch: async () => {
          throw new Error('offline');
        },
      }),
      undefined,
    );
  });
});

describe('usageMonth', () => {
  it('is the UTC calendar month', () => {
    assert.equal(usageMonth(new Date('2026-01-01T00:00:00Z')), '2026-01');
    assert.equal(usageMonth(new Date('2026-12-31T23:59:59Z')), '2026-12');
  });
});
