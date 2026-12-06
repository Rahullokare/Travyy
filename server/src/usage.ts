/**
 * Counts AI imports per account in `public.ai_usage`, which only the server may write: the app
 * reads the count to show what's left, and can't reset it. Needs SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY; without the key nothing is counted and extraction works as before.
 *
 * The key bypasses every row-level security rule. It lives only here, never in the app.
 */
const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

export const usageEnabled = () => !!(SUPABASE_URL && SERVICE_KEY);

/** Calendar month in UTC, 'YYYY-MM': what `ai_usage.month` holds. */
export function usageMonth(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

/**
 * Adds one import to the account's count for this month and returns the new total, or undefined
 * when counting is off or the database didn't answer. Never throws: a missed count must not cost
 * someone the places they just imported.
 */
export async function recordAiImport(
  userId: string,
  options: { url?: string; key?: string; now?: Date; fetch?: typeof fetch } = {},
): Promise<number | undefined> {
  const url = options.url ?? SUPABASE_URL;
  const key = options.key ?? SERVICE_KEY;
  if (!url || !key) return undefined;
  try {
    const res = await (options.fetch ?? fetch)(`${url}/rest/v1/rpc/record_ai_import`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ account: userId, month: usageMonth(options.now) }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return undefined;
    const total = (await res.json()) as unknown;
    return typeof total === 'number' ? total : undefined;
  } catch {
    return undefined;
  }
}
