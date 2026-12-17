/**
 * Deleting an account, for `POST /account/delete`. The caller is the signed-in user (their token
 * is checked in index.ts); only they can delete their own account.
 *
 * Two steps, both with the service role key: `delete_account` removes every row of theirs (see
 * supabase/migrations/20261205000000_delete_account.sql), then Supabase's admin API deletes their
 * sign-in. The key bypasses every security rule. It lives only here, never in the app.
 */
const SUPABASE_URL = process.env.SUPABASE_URL?.replace(/\/$/, '');
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

export const accountDeletionEnabled = () => !!(SUPABASE_URL && SERVICE_KEY);

export type DeleteResult = { ok: true } | { ok: false; step: 'config' | 'data' | 'auth'; status?: number };

/**
 * Deletes the account's data, then its sign-in. Safe to call again after a failure: both steps
 * do nothing for what is already gone.
 */
export async function deleteAccount(
  userId: string,
  options: { url?: string; key?: string; fetch?: typeof fetch } = {},
): Promise<DeleteResult> {
  const url = options.url ?? SUPABASE_URL;
  const key = options.key ?? SERVICE_KEY;
  if (!url || !key) return { ok: false, step: 'config' };
  const doFetch = options.fetch ?? fetch;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };

  try {
    const data = await doFetch(`${url}/rest/v1/rpc/delete_account`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ account: userId }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!data.ok) return { ok: false, step: 'data', status: data.status };
  } catch {
    return { ok: false, step: 'data' };
  }

  try {
    const auth = await doFetch(`${url}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    // 404: already gone, from an earlier try that lost its answer.
    if (!auth.ok && auth.status !== 404) return { ok: false, step: 'auth', status: auth.status };
  } catch {
    return { ok: false, step: 'auth' };
  }
  return { ok: true };
}
