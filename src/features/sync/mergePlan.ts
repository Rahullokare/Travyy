/**
 * Puts two people's changes to one plan together. A plan here is stop ids per day, in order.
 *
 * `base` is the plan this phone last had in common with the server, `mine` is the plan now, and
 * `theirs` is what the server has. What changed between `base` and `mine` is replayed on top of
 * `theirs`: stops I added or took out, moved to another day, or put in another order. Everything
 * else stays as the others left it, so nobody's stop is lost because two phones saved at once.
 * When both moved the same stop, the later save wins.
 */
export type PlanDays = string[][];

const dayOfEach = (plan: PlanDays) =>
  new Map(plan.flatMap((ids, day) => ids.map((id) => [id, day] as const)));
const samePlan = (a: PlanDays, b: PlanDays) => JSON.stringify(a) === JSON.stringify(b);

export function mergePlan(
  base: PlanDays | undefined,
  mine: PlanDays,
  theirs: PlanDays,
): { days: PlanDays; removed: string[] } {
  const myDay = dayOfEach(mine);
  // Nothing known in common: my arrangement counts as a change, and nothing counts as taken out.
  const common = base ?? theirs.map((ids) => ids.filter((id) => myDay.has(id)));
  const commonDay = dayOfEach(common);
  const removed = [...commonDay.keys()].filter((id) => !myDay.has(id));
  if (samePlan(common, theirs)) return { days: mine.map((ids) => [...ids]), removed };

  const gone = new Set(removed);
  const days = theirs.map((ids) => ids.filter((id) => !gone.has(id)));

  // Days added or taken off the end. Stops others put on a day I took off go to the last one left.
  const count = Math.max(1, mine.length !== common.length ? mine.length : theirs.length);
  while (days.length < count) days.push([]);
  for (const orphans of days.splice(count)) days[count - 1].push(...orphans);

  // A new order within a day: the stops both sides have there take my order in the slots they fill.
  mine.forEach((ids, day) => {
    if (day >= count) return;
    const stayed = ids.filter((id) => commonDay.get(id) === day && days[day].includes(id));
    const members = new Set(stayed);
    const before = (common[day] ?? []).filter((id) => members.has(id));
    if (before.every((id, i) => id === stayed[i])) return;
    let next = 0;
    days[day] = days[day].map((id) => (members.has(id) ? stayed[next++] : id));
  });

  // Stops I added, or moved to another day: placed after the stop they follow in my plan.
  mine.forEach((ids, mineDay) => {
    const day = Math.min(mineDay, count - 1);
    ids.forEach((id, i) => {
      const at = days.findIndex((list) => list.includes(id));
      const was = commonDay.get(id);
      if (was === undefined ? at >= 0 : at < 0 || was === mineDay) return;
      if (at >= 0) days[at] = days[at].filter((other) => other !== id);
      const previous = ids.slice(0, i).findLast((other) => days[day].includes(other));
      days[day].splice(previous === undefined ? 0 : days[day].indexOf(previous) + 1, 0, id);
    });
  });

  return { days, removed };
}
