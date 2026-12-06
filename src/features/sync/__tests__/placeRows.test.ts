import { describe, expect, it } from '@jest/globals';
import type { Place } from '@/domain/models';
import { toRow } from '../placeRows';

const place = (name: string): Place => ({
  id: '00000000-0000-4000-8000-000000000001',
  name,
  category: 'food',
  lat: 38.7,
  lng: -9.1,
  sourcePlatform: 'manual',
  savedAt: Date.UTC(2026, 10, 27),
});

describe('toRow', () => {
  it('keeps a name within the 200 characters `places.name` accepts', () => {
    expect(toRow(place('x'.repeat(500))).name).toHaveLength(200);
  });

  it('leaves a normal name alone', () => {
    expect(toRow(place('Cervejaria Ramiro')).name).toBe('Cervejaria Ramiro');
  });
});
