import { afterEach, expect, it, jest } from '@jest/globals';
import { searchPlaces } from '../api/geocoding';

afterEach(() => {
  jest.restoreAllMocks();
});

it('tells the geocoder only roughly where the person is', async () => {
  const fetch = jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue({ ok: true, json: async () => [] } as Response);
  await searchPlaces('cafe', { near: { lat: 15.49873, lng: 73.82784 } });
  const url = new URL(String(fetch.mock.calls[0][0]));
  // Centred on 15.5, 73.8: the box says which area, not which street.
  expect(url.searchParams.get('viewbox')).toBe('73.5,15.8,74.1,15.2');
  expect(url.href).not.toMatch(/15\.49|73\.82/);
});
