import type { Trip } from '@/domain/models';
import { groupByCountry, UNKNOWN_COUNTRY } from '@/features/places/vault';
import { ALL_VAULT_ID, type VaultSummary } from '@/features/places/vaults';
import { knownCities } from '@/store';
import { nearbyGroups, suggestedTripDays } from './planner';

/** Fewer spots than this and a plan isn't worth making. */
const MIN_SPOTS = 3;

export interface VaultTrip {
  name: string;
  city: string;
  /** Where the trip is, when the spots say. */
  country?: string;
  placeIds: string[];
  days: number;
}

/**
 * The trip one tap makes from a vault: every spot in it, however many towns they're in. Only a
 * vault that spans countries is narrowed, to the country with the most spots, because "Bucket
 * list" isn't one trip. Undefined when there's too little to plan, and for All saves, which is
 * everything rather than somewhere to go.
 */
export function tripFromVault(vault: VaultSummary): VaultTrip | undefined {
  if (vault.id === ALL_VAULT_ID || vault.places.length < MIN_SPOTS) return undefined;

  // By area first, so a dropped pin with no country, or a town across a border, stays with the
  // spots around it.
  const byCountry = new Map<string, VaultSummary['places']>();
  for (const area of nearbyGroups(vault.places)) {
    const country = groupByCountry(area)[0].country;
    byCountry.set(country, [...(byCountry.get(country) ?? []), ...area]);
  }
  const [country, places] = [...byCountry].reduce((a, b) => (b[1].length > a[1].length ? b : a));
  if (places.length < MIN_SPOTS) return undefined;

  const known = country === UNKNOWN_COUNTRY ? undefined : country;
  const city = knownCities(places)[0]?.city ?? known ?? vault.name;
  return {
    name: vault.custom ? vault.name : `${city} getaway`,
    city,
    country: known,
    placeIds: places.map((p) => p.id),
    days: suggestedTripDays(places),
  };
}

/** The trip already made from this vault, unless the vault has spots since that it's missing. */
export function tripMadeFrom(plan: VaultTrip, trips: Trip[]): Trip | undefined {
  return trips.find((t) => {
    if (t.name !== plan.name) return false;
    const stops = new Set(t.days.flatMap((d) => d.placeIds));
    return plan.placeIds.every((id) => stops.has(id));
  });
}
