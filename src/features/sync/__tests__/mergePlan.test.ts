import { describe, expect, it } from '@jest/globals';
import { mergePlan, type PlanDays } from '../mergePlan';

/** "ab|c" is a and b on day 1, c on day 2. */
const plan = (text: string): PlanDays => text.split('|').map((day) => [...day]);
const text = (days: PlanDays) => days.map((d) => d.join('')).join('|');
const merge = (base: string, mine: string, theirs: string) => {
  const { days, removed } = mergePlan(plan(base), plan(mine), plan(theirs));
  return [text(days), removed.join('')];
};

describe('merging two people’s changes to a plan', () => {
  it.each([
    ['only I changed it', 'ab|c', 'b|ac', 'ab|c', 'b|ac', ''],
    ['only they changed it', 'ab|c', 'ab|c', 'b|cad', 'b|cad', ''],
    ['both added a stop to the same day', 'ab', 'axb', 'aby', 'axby', ''],
    ['I removed one, they added one', 'abc', 'ac', 'abcd', 'acd', 'b'],
    ['they removed one, I added one', 'abc', 'abcx', 'ac', 'acx', ''],
    ['both removed the same one', 'abc', 'ab', 'ab', 'ab', 'c'],
    ['I moved one to another day, they added one', 'ab|c', 'a|bc', 'ab|cd', 'a|bcd', ''],
    ['both moved the same one: mine, saved later, wins', 'a|b|c', '|ab|c', '|b|ca', '|ab|c', ''],
    ['I put a day in another order, they added one', 'abc', 'cab', 'abcd', 'cabd', ''],
    ['I moved one they had removed', 'ab|c', 'a|cb', 'a|c', 'a|c', ''],
    ['I took the last day off, they added a stop to it', 'ab|c', 'ab', 'ab|cd', 'abd', 'c'],
    ['they added a day', 'a|b', 'ax|b', 'a|b|c', 'ax|b|c', ''],
    ['a save that already arrived is sent again', 'ab', 'abx', 'abx', 'abx', ''],
  ])('%s', (_name, base, mine, theirs, days, removed) => {
    expect(merge(base, mine, theirs)).toEqual([days, removed]);
  });

  it('with nothing known in common, keeps everything from both', () => {
    const { days, removed } = mergePlan(undefined, plan('ba|x'), plan('ab|y'));
    expect(days.flat().sort()).toEqual(['a', 'b', 'x', 'y']);
    expect(text(days)).toBe('ba|xy');
    expect(removed).toEqual([]);
  });

  it('never loses or doubles a stop, whatever both did', () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const change = (days: PlanDays, fresh: string) => {
      const next = days.map((d) => [...d]);
      for (let i = 0; i < 3; i++) {
        const from = next[random(next.length)];
        const [stop] = from.splice(random(from.length || 1), 1);
        if (stop && random(3)) next[random(next.length)].push(stop);
      }
      next[random(next.length)].unshift(fresh);
      return next;
    };
    for (let run = 0; run < 500; run++) {
      const base = plan('abc|def|gh');
      const [mine, theirs] = [change(base, 'x'), change(base, 'y')];
      const { days, removed } = mergePlan(base, mine, theirs);
      const kept = [...'abcdefgh'].filter((s) => mine.flat().includes(s) && theirs.flat().includes(s));
      expect(days.flat().sort()).toEqual([...kept, 'x', 'y'].sort());
      expect(removed.sort()).toEqual([...'abcdefgh'].filter((s) => !mine.flat().includes(s)));
    }
  });
});
