import { describe, expect, it } from '@jest/globals';
import type { Place, Trip, Vault } from '@/domain/models';
import { ALL_VAULT_ID, vaultSummary } from '@/features/places/vaults';
import { planTrip } from '../planner';
import { tripFromVault, tripMadeFrom } from '../vaultTrip';

let n = 0;
const spot = (city: string | undefined, country: string | undefined, lat: number, lng: number): Place => ({
  id: `p${n++}`,
  name: `Spot ${n}`,
  city,
  country,
  lat,
  lng,
  category: 'sight',
  sourcePlatform: 'instagram',
  savedAt: 0,
});
const around = (count: number, city: string, country: string, lat: number, lng: number) =>
  Array.from({ length: count }, (_, i) => spot(city, country, lat + i * 0.002, lng));

const vaultOf = (places: Place[], name = 'Weekend away') => {
  const vault: Vault = { id: 'v', name, placeIds: places.map((p) => p.id), createdAt: 0, updatedAt: 0 };
  return vaultSummary('v', [vault], places)!;
};
const ids = (places: Place[]) => places.map((p) => p.id).sort();

describe('tripFromVault', () => {
  it('takes every spot, though the villages of one holiday are different cities', () => {
    const goa = [
      ...around(2, 'Anjuna', 'India', 15.58, 73.74),
      spot('Panaji', 'India', 15.49, 73.83),
      spot(undefined, undefined, 15.55, 73.76), // A pin dropped on the beach.
    ];
    const plan = tripFromVault(vaultOf(goa, 'Goa weekend'))!;
    expect(plan).toMatchObject({ name: 'Goa weekend', city: 'Anjuna', country: 'India', days: 1 });
    expect([...plan.placeIds].sort()).toEqual(ids(goa));
  });

  it('keeps to the country with the most spots', () => {
    const japan = [...around(3, 'Tokyo', 'Japan', 35.68, 139.76), spot('Kyoto', 'Japan', 35.01, 135.77)];
    const plan = tripFromVault(vaultOf([...around(2, 'Paris', 'France', 48.86, 2.35), ...japan]))!;
    expect(plan.country).toBe('Japan');
    expect([...plan.placeIds].sort()).toEqual(ids(japan));
    expect(plan.days).toBe(2);
  });

  it('has nothing to offer for too few spots in one country, or for All saves', () => {
    const few = [...around(2, 'Paris', 'France', 48.86, 2.35), ...around(2, 'Tokyo', 'Japan', 35.68, 139.76)];
    expect(tripFromVault(vaultOf(few))).toBeUndefined();
    const many = around(6, 'Paris', 'France', 48.86, 2.35);
    expect(tripFromVault(vaultSummary(ALL_VAULT_ID, [], many)!)).toBeUndefined();
  });
});

describe('tripMadeFrom', () => {
  it('finds the trip until the vault has a spot it is missing', () => {
    const places = around(4, 'Paris', 'France', 48.86, 2.35);
    const plan = tripFromVault(vaultOf(places))!;
    const trip = (name: string, stops: Place[]): Trip => ({
      id: name,
      name,
      city: 'Paris',
      days: planTrip(stops, 1),
      createdAt: 0,
    });
    expect(tripMadeFrom(plan, [trip('Other', places), trip('Weekend away', places)])?.id).toBe(
      'Weekend away',
    );
    expect(tripMadeFrom(plan, [trip('Weekend away', places.slice(1))])).toBeUndefined();
  });
});

describe('planTrip across towns', () => {
  const tokyo = around(8, 'Tokyo', 'Japan', 35.68, 139.76);
  const kyoto = around(2, 'Kyoto', 'Japan', 35.01, 135.77);
  const osaka = around(2, 'Osaka', 'Japan', 34.6, 135.2);
  const all = [...tokyo, ...osaka, ...kyoto];
  const townsPerDay = (days: number) =>
    planTrip(all, days).map((d) => [...new Set(d.placeIds.map((id) => all.find((p) => p.id === id)!.city))]);

  it('never mixes towns in a day, and gives spare days to the fullest one', () => {
    expect(townsPerDay(4)).toEqual([['Osaka'], ['Kyoto'], ['Tokyo'], ['Tokyo']]);
  });

  it('joins the closest towns when there are fewer days than towns, losing no spot', () => {
    expect(townsPerDay(2).map((t) => t.sort())).toEqual([['Kyoto', 'Osaka'], ['Tokyo']]);
    expect(planTrip(all, 1)[0].placeIds.slice().sort()).toEqual(ids(all));
  });
});
