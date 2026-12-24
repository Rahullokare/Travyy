import type { TripDay } from '@/domain/models';

/**
 * One change to a trip's day plan. Plain data that names places, never positions, so the same edit
 * still means the same thing when the plan has changed underneath it (another phone, a friend on
 * the trip), and applying it twice does no more than applying it once.
 */
export type PlanEdit =
  /** Puts stops on a day, last. Ones already in the trip stay where they are. */
  | { type: 'add'; day: number; placeIds: string[] }
  /** Puts a stop on a day, ahead of `before`, or last without it. */
  | { type: 'move'; day: number; placeId: string; before?: string }
  /** Takes a stop out of the trip. The place stays saved. */
  | { type: 'remove'; placeId: string };

/**
 * Applies an edit, leaving every other stop in its order. Days are never added or dropped: one
 * emptied by hand stays, ready to be filled. Returns the same array when nothing changed.
 */
export function editDays(days: TripDay[], edit: PlanEdit): TripDay[] {
  const planned = new Set(days.flatMap((d) => d.placeIds));

  if (edit.type === 'add') {
    const fresh = [...new Set(edit.placeIds)].filter((id) => !planned.has(id));
    if (!fresh.length || !days.some((d) => d.day === edit.day)) return days;
    return days.map((d) => (d.day === edit.day ? { ...d, placeIds: [...d.placeIds, ...fresh] } : d));
  }

  const { placeId } = edit;
  if (!planned.has(placeId)) return days;

  if (edit.type === 'move' && (edit.before === placeId || !days.some((d) => d.day === edit.day))) {
    return days;
  }

  const next = days.map((d) => {
    const placeIds = d.placeIds.filter((id) => id !== placeId);
    if (edit.type === 'move' && d.day === edit.day) {
      const at = edit.before === undefined ? -1 : placeIds.indexOf(edit.before);
      placeIds.splice(at === -1 ? placeIds.length : at, 0, placeId);
    }
    return { ...d, placeIds };
  });
  const same = next.every((d, i) => d.placeIds.join() === days[i].placeIds.join());
  return same ? days : next;
}
