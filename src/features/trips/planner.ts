import type { Place, TripDay } from '@/domain/models';
import { centroid, distanceMeters, orderRoute } from '@/shared/lib/geo';

/** The longest trip the planner is asked for. */
export const MAX_DAYS = 14;

/** Spots further apart than this, with nothing saved in between, aren't a day out together. */
const DAY_TRIP_METERS = 30_000;

/** Default pacing when suggesting a trip length: ~5 stops a day, capped at a week. */
export function suggestedDays(stops: number): number {
  return Math.min(7, Math.max(1, Math.round(stops / 5)));
}

/** The same pacing for spots that may be in several towns: each town gets days of its own. */
export function suggestedTripDays(places: Place[]): number {
  const days = nearbyGroups(places).reduce((sum, group) => sum + suggestedDays(group.length), 0);
  return Math.min(MAX_DAYS, Math.max(1, days));
}

/**
 * Splits places into areas you could get around in a day: each spot is within day-trip reach of
 * another in its area, and out of reach of every other area.
 */
export function nearbyGroups(places: Place[]): Place[][] {
  const left = new Set(places);
  const groups: Place[][] = [];
  for (const first of places) {
    if (!left.delete(first)) continue;
    const group = [first];
    // `group` grows while it's walked, so reach spreads from spot to spot.
    for (const from of group) {
      for (const p of left) {
        if (distanceMeters(from, p) > DAY_TRIP_METERS) continue;
        left.delete(p);
        group.push(p);
      }
    }
    groups.push(group);
  }
  return groups;
}

/**
 * Turn a pile of saved places into a day-by-day plan.
 *
 * Towns too far apart for one day get days of their own, visited in a short route. Within a town,
 * places are grouped into geographic clusters (so each day stays in one neighbourhood), clusters
 * are rebalanced so no day is overloaded, and each day is ordered into a short walking route.
 */
export function planTrip(places: Place[], dayCount: number): TripDay[] {
  const days = Math.max(1, Math.min(dayCount, places.length || 1));
  if (places.length === 0) return [{ day: 1, placeIds: [] }];

  const areas = orderRoute(
    mergeNearest(nearbyGroups(places), days)
      .map((group) => ({ ...centroid(group), group, days: 1 }))
      .sort((a, b) => a.lng - b.lng),
  );
  // Every area has a day; each one left goes where the days are fullest.
  for (let spare = days - areas.length; spare > 0; spare--) {
    areas.reduce((a, b) => (b.group.length / b.days > a.group.length / a.days ? b : a)).days += 1;
  }
  return areas
    .flatMap((area) => planArea(area.group, area.days))
    .map((route, i) => ({ day: i + 1, placeIds: route.map((p) => p.id) }));
}

/** More areas than days: the closest two share, until there's a day for each. */
function mergeNearest(groups: Place[][], max: number): Place[][] {
  const merged = groups.map((group) => ({ group, at: centroid(group) }));
  while (merged.length > max) {
    let pair = [0, 1];
    let nearest = Infinity;
    for (let i = 0; i < merged.length; i++) {
      for (let j = i + 1; j < merged.length; j++) {
        const d = distanceMeters(merged[i].at, merged[j].at);
        if (d < nearest) {
          nearest = d;
          pair = [i, j];
        }
      }
    }
    const [i, j] = pair;
    const group = [...merged[i].group, ...merged[j].group];
    merged[i] = { group, at: centroid(group) };
    merged.splice(j, 1);
  }
  return merged.map((m) => m.group);
}

/** One area's days, as ordered walking routes. */
function planArea(places: Place[], days: number): Place[][] {
  const clusters = balance(kMeans(places, days), Math.ceil(places.length / days));

  // Days flow west → east so consecutive days are near each other.
  return clusters
    .filter((c) => c.length > 0)
    .map((c) => orderRoute(c))
    .sort((a, b) => meanLng(a) - meanLng(b));
}

function meanLng(ps: Place[]): number {
  return ps.reduce((s, p) => s + p.lng, 0) / ps.length;
}

function kMeans(places: Place[], k: number): Place[][] {
  // Deterministic farthest-point seeding: stable plans for the same input.
  const seeds = [places.reduce((w, p) => (p.lng < w.lng ? p : w))];
  while (seeds.length < k) {
    let far = places[0];
    let farD = -1;
    for (const p of places) {
      const d = Math.min(...seeds.map((s) => distanceMeters(s, p)));
      if (d > farD) {
        farD = d;
        far = p;
      }
    }
    seeds.push(far);
  }
  let centres = seeds.map((s) => ({ lat: s.lat, lng: s.lng }));
  let assignment: number[] = [];

  for (let iter = 0; iter < 25; iter++) {
    const next = places.map((p) => nearestIndex(p, centres));
    const changed = next.some((c, i) => c !== assignment[i]);
    assignment = next;
    centres = centres.map((c, ci) => {
      const members = places.filter((_, i) => assignment[i] === ci);
      if (members.length === 0) return c;
      return {
        lat: members.reduce((s, p) => s + p.lat, 0) / members.length,
        lng: members.reduce((s, p) => s + p.lng, 0) / members.length,
      };
    });
    if (!changed) break;
  }
  return centres.map((_, ci) => places.filter((_, i) => assignment[i] === ci));
}

function nearestIndex(p: { lat: number; lng: number }, centres: { lat: number; lng: number }[]): number {
  let best = 0;
  let bestD = Infinity;
  centres.forEach((c, i) => {
    const d = distanceMeters(p, c);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** Move the outermost stops of overloaded days into the nearest day with room. */
function balance(clusters: Place[][], cap: number): Place[][] {
  const result = clusters.map((c) => [...c]);
  const centre = (c: Place[]) => ({
    lat: c.reduce((s, p) => s + p.lat, 0) / Math.max(1, c.length),
    lng: c.reduce((s, p) => s + p.lng, 0) / Math.max(1, c.length),
  });

  // Empty clusters (duplicate seeds) take from the largest day first.
  for (const empty of result.filter((c) => c.length === 0)) {
    const largest = result.reduce((a, b) => (b.length > a.length ? b : a));
    if (largest.length > 1) empty.push(largest.pop()!);
  }

  for (let guard = 0; guard < 200; guard++) {
    const over = result.findIndex((c) => c.length > cap);
    if (over === -1) break;
    const c = centre(result[over]);
    // Evict the stop furthest from its own day's centre.
    result[over].sort((a, b) => distanceMeters(a, c) - distanceMeters(b, c));
    const moving = result[over].pop()!;
    const targets = result
      .map((cl, i) => ({ i, d: cl.length ? distanceMeters(moving, centre(cl)) : 0, size: cl.length }))
      .filter((t) => t.i !== over && t.size < cap)
      .sort((a, b) => a.d - b.d);
    if (targets.length === 0) {
      result[over].push(moving);
      break;
    }
    result[targets[0].i].push(moving);
  }
  return result;
}
