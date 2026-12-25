import { beforeEach, expect, it, jest } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { NewPlace } from '@/domain/models';
import { useAppStore } from '@/store';
import { VaultScreen } from '../screens/VaultScreen';

type Effect = () => void | (() => void);
const mockFocus: { effect?: Effect } = {};
const mockFitTo = jest.fn();

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useFocusEffect: (effect: Effect) => {
    mockFocus.effect = effect;
  },
}));
jest.mock('@shopify/flash-list', () => ({
  FlashList: (jest.requireActual('react-native') as typeof import('react-native')).FlatList,
}));
jest.mock('@/shared/map', () => ({
  Map: ({ ref }: { ref?: import('react').Ref<unknown> }) => {
    (jest.requireActual('react') as typeof import('react')).useImperativeHandle(ref, () => ({
      fitTo: mockFitTo,
    }));
    return null;
  },
}));

const spot = (name: string, lng: number): NewPlace => ({
  name,
  lat: 18.9,
  lng,
  city: 'Mumbai',
  category: 'sight',
  sourcePlatform: 'manual',
});
const app = useAppStore.getState;

beforeEach(() => {
  mockFitTo.mockClear();
  app().reset();
});

it('brings new spots into view on return from adding them, and only then', async () => {
  const [first, second, third] = app().addPlaces([spot('A', 72.81), spot('B', 72.82), spot('C', 72.83)]);
  const id = app().createVault({ name: 'Test', placeIds: [first] })!;
  await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      }}
    >
      <QueryClientProvider client={new QueryClient()}>
        <VaultScreen id={id} />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );
  const focus = () => mockFocus.effect!() as () => void;

  let leave = focus();
  // A change that syncs in while you're looking doesn't move the map.
  await act(async () => app().addToVault(id, [second]));
  leave();
  leave = focus();
  expect(mockFitTo).not.toHaveBeenCalled();

  leave();
  await act(async () => app().addToVault(id, [third]));
  focus();
  expect(mockFitTo).toHaveBeenCalledTimes(1);
  expect((mockFitTo.mock.calls[0][0] as { name: string }[]).map((p) => p.name).sort()).toEqual([
    'A',
    'B',
    'C',
  ]);
});
