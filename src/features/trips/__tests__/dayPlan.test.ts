import { describe, expect, it } from '@jest/globals';
import { editDays, type PlanEdit } from '../dayPlan';

const days = [
  { day: 1, placeIds: ['a', 'b', 'c'] },
  { day: 2, placeIds: ['d'] },
];
const after = (edit: PlanEdit, from = days) => editDays(from, edit).map((d) => d.placeIds.join(''));

describe('editDays', () => {
  it('reorders a stop within its day', () => {
    expect(after({ type: 'move', day: 1, placeId: 'b', before: 'a' })).toEqual(['bac', 'd']);
    expect(after({ type: 'move', day: 1, placeId: 'a', before: 'c' })).toEqual(['bac', 'd']);
    expect(after({ type: 'move', day: 1, placeId: 'a' })).toEqual(['bca', 'd']);
  });

  it('moves a stop to another day, last unless told where', () => {
    expect(after({ type: 'move', day: 2, placeId: 'b' })).toEqual(['ac', 'db']);
    expect(after({ type: 'move', day: 2, placeId: 'b', before: 'd' })).toEqual(['ac', 'bd']);
  });

  it('keeps a day whose last stop left', () => {
    expect(editDays(days, { type: 'move', day: 1, placeId: 'd' })).toEqual([
      { day: 1, placeIds: ['a', 'b', 'c', 'd'] },
      { day: 2, placeIds: [] },
    ]);
    expect(after({ type: 'remove', placeId: 'd' })).toEqual(['abc', '']);
  });

  it('adds stops in the order given, skipping ones already in the trip', () => {
    expect(after({ type: 'add', day: 2, placeIds: ['x', 'a', 'y', 'x'] })).toEqual(['abc', 'dxy']);
  });

  it('gives the same plan when an edit is applied twice', () => {
    const edits: PlanEdit[] = [
      { type: 'move', day: 2, placeId: 'b', before: 'd' },
      { type: 'move', day: 1, placeId: 'a' },
      { type: 'add', day: 1, placeIds: ['x'] },
      { type: 'remove', placeId: 'c' },
    ];
    for (const edit of edits) {
      const once = editDays(days, edit);
      expect(editDays(once, edit)).toBe(once);
    }
  });

  it('still lands when the plan changed underneath it', () => {
    // The stop it should go ahead of has left that day: last is the closest thing.
    expect(after({ type: 'move', day: 2, placeId: 'b', before: 'gone' })).toEqual(['ac', 'db']);
  });

  it('changes nothing for a stop or a day that is not there', () => {
    expect(editDays(days, { type: 'remove', placeId: 'gone' })).toBe(days);
    expect(editDays(days, { type: 'move', day: 1, placeId: 'gone' })).toBe(days);
    expect(editDays(days, { type: 'move', day: 9, placeId: 'a' })).toBe(days);
    expect(editDays(days, { type: 'move', day: 1, placeId: 'a', before: 'a' })).toBe(days);
    expect(editDays(days, { type: 'add', day: 9, placeIds: ['x'] })).toBe(days);
  });
});
