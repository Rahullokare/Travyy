import { env } from '@/shared/config/env';
import { fetchWithTimeout } from '@/shared/lib/http';
import { authHeaders } from './session';

/**
 * Deletes the signed-in account and everything in it, on the server (POST /account/delete in
 * server/src/index.ts). Only the server holds the key that can delete a sign-in, so the app asks
 * it to, as the signed-in user. Resolves once it is gone; throws when it isn't, and nothing changed
 * on the phone, so the user can try again.
 */
export async function deleteAccount(
  options: { apiUrl?: string; headers?: () => Promise<Record<string, string>> } = {},
): Promise<void> {
  const apiUrl = options.apiUrl ?? env.apiUrl;
  if (!apiUrl) throw new Error('No Travyy server is set up for this build.');
  const auth = await (options.headers ?? authHeaders)();
  if (!auth.Authorization) throw new Error('Sign in again, then try once more.');
  const res = await fetchWithTimeout(`${apiUrl}/account/delete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: '{}',
    timeoutMs: 75_000, // tolerates a free-tier cold start (≤60 s)
  });
  if (!res.ok) {
    throw new Error(
      res.status === 401
        ? 'Sign in again, then try once more.'
        : 'Check your connection and try again. Nothing was deleted on this phone.',
    );
  }
}
