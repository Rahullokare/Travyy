import { monthKey, useAppStore, type AppState } from '@/store';
import { billing } from './billing';

/**
 * What each plan allows. Screens ask these questions and never read `isPro` themselves, so the
 * plans can change here without touching a screen. See docs/RESEARCH.md (4. Monetisation).
 *
 * Saving spots and splitting costs are never limited: they're how the app spreads. The free plan
 * limits what costs money to run (AI imports) and what's worth paying for (a second trip). The trip
 * limit waits for real billing: while purchases are a preview, everyone plans as many as they like.
 */
export const FREE_LIMITS = { trips: 1, aiImportsPerMonth: 15 } as const;

export type Plan = 'free' | 'pass' | 'pro';

type EntitlementState = Pick<AppState, 'isPro' | 'tripPasses' | 'passUntil' | 'aiImports' | 'trips'> &
  Partial<Pick<AppState, 'account' | 'tripShares'>>;

/**
 * This phone's plan combined with what the server says the signed-in account has. Either one is
 * enough to unlock something, and AI use is the higher of the two counts: the server counts
 * every phone's imports, the phone also counts ones made signed out. Until purchases are written
 * by the server, a purchase made on this phone only lives here.
 */
export function entitlementsOf(state: EntitlementState, now = Date.now()) {
  const account = state.account ?? {};
  const month = monthKey(new Date(now));
  const isPro = state.isPro || (account.isPro === true && (account.proUntil ?? Infinity) > now);
  const passUntilAt = Math.max(state.passUntil, account.passUntil ?? 0);
  const passActive = passUntilAt > now;
  const unlimitedAi = isPro || passActive;
  const aiUsed = Math.max(
    state.aiImports.month === month ? state.aiImports.count : 0,
    account.aiImports?.month === month ? account.aiImports.count : 0,
  );
  // Trips added from a shared link, or a friend's trip you joined, aren't trips you planned.
  const joined = (id: string) => (state.tripShares?.[id]?.role ?? 'owner') !== 'owner';
  const planned = state.trips.filter((t) => !t.shared && !joined(t.id)).length;
  const tripsAllowed = !billing.preview
    ? FREE_LIMITS.trips + Math.max(state.tripPasses, account.tripPasses ?? 0)
    : undefined;
  const plan: Plan = isPro ? 'pro' : passActive ? 'pass' : 'free';
  return {
    plan,
    isPro,
    passUntil: passActive ? passUntilAt : undefined,
    canCreateTrip: isPro || tripsAllowed === undefined || planned < tripsAllowed,
    tripsPlanned: planned,
    /** Undefined when there's no limit for now. */
    tripsAllowed,
    canUseAi: unlimitedAi || aiUsed < FREE_LIMITS.aiImportsPerMonth,
    aiImportsUsed: aiUsed,
    /** Undefined when unlimited. */
    aiImportsLeft: unlimitedAi ? undefined : Math.max(0, FREE_LIMITS.aiImportsPerMonth - aiUsed),
  };
}

export type Entitlements = ReturnType<typeof entitlementsOf>;

export function useEntitlements(): Entitlements {
  const isPro = useAppStore((s) => s.isPro);
  const tripPasses = useAppStore((s) => s.tripPasses);
  const passUntil = useAppStore((s) => s.passUntil);
  const aiImports = useAppStore((s) => s.aiImports);
  const trips = useAppStore((s) => s.trips);
  const account = useAppStore((s) => s.account);
  const tripShares = useAppStore((s) => s.tripShares);
  return entitlementsOf({ isPro, tripPasses, passUntil, aiImports, trips, account, tripShares });
}

/** For code that runs outside React (a mutation, a share handler). */
export function currentEntitlements(): Entitlements {
  return entitlementsOf(useAppStore.getState());
}
