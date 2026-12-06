import { z } from 'zod';
import { useAppStore, type AccountState } from '@/store';

/**
 * Reads the account's plan (`entitlements`) and AI usage (`ai_usage`). Read only: the server is
 * the only writer of both, so a phone can't grant itself Pro or reset its count. A missing row
 * means nothing granted or nothing used yet.
 */
export interface AccountRemote {
  entitlements(): Promise<unknown>;
  /** The account's most recent months of AI usage. */
  aiUsage(): Promise<unknown[]>;
}

const Entitlements = z.object({
  is_pro: z.boolean(),
  pro_until: z.string().nullable(),
  trip_passes: z.number().int().nonnegative(),
  pass_until: z.string().nullable(),
});
const Usage = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/), imports: z.number().int().nonnegative() });

const time = (iso: string | null) => {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(ms) ? ms : undefined;
};

export async function syncAccount(remote: AccountRemote): Promise<AccountState> {
  const [rawPlan, rawUsage] = await Promise.all([remote.entitlements(), remote.aiUsage()]);
  const plan = Entitlements.safeParse(rawPlan).data;
  const latest = rawUsage
    .map((r) => Usage.safeParse(r).data)
    .filter((u) => u !== undefined)
    .sort((a, b) => b.month.localeCompare(a.month))[0];
  const account: AccountState = {
    ...(plan?.is_pro ? { isPro: true, proUntil: time(plan.pro_until) } : {}),
    ...(plan?.trip_passes ? { tripPasses: plan.trip_passes } : {}),
    ...(time(plan?.pass_until ?? null) ? { passUntil: time(plan!.pass_until) } : {}),
    ...(latest ? { aiImports: { month: latest.month, count: latest.imports } } : {}),
  };
  useAppStore.getState().applyAccount(account);
  return account;
}
