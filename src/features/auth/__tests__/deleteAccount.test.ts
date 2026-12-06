import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { deleteAccount } from '@/features/auth/deleteAccount';

const API = 'https://api.travyy.test';
const signedIn = async () => ({ Authorization: 'Bearer token-1' });
const realFetch = globalThis.fetch;

function answer(status: number) {
  const fetch = jest.fn(async (_url: string, _init?: RequestInit) => new Response('{}', { status }));
  globalThis.fetch = fetch as unknown as typeof globalThis.fetch;
  return fetch;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('deleting your account', () => {
  it('asks the Travyy server to delete it, as the signed-in user', async () => {
    const fetch = answer(200);
    await deleteAccount({ apiUrl: API, headers: signedIn });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`${API}/account/delete`);
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer token-1');
  });

  it('fails, and sends nothing, when not signed in', async () => {
    const fetch = answer(200);
    await expect(deleteAccount({ apiUrl: API, headers: async () => ({}) })).rejects.toThrow(/Sign in again/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fails when the server could not delete it', async () => {
    answer(502);
    await expect(deleteAccount({ apiUrl: API, headers: signedIn })).rejects.toThrow(/try again/);
    answer(401);
    await expect(deleteAccount({ apiUrl: API, headers: signedIn })).rejects.toThrow(/Sign in again/);
  });
});
