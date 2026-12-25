import { beforeEach, expect, it, jest } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { BackHandler } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { MapScreen } from '../screens/MapScreen';

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useLocalSearchParams: () => ({}),
  useFocusEffect: (effect: () => void) =>
    (jest.requireActual('react') as typeof import('react')).useEffect(effect, [effect]),
}));
jest.mock('@shopify/flash-list', () => ({
  FlashList: (jest.requireActual('react-native') as typeof import('react-native')).FlatList,
}));
jest.mock('@/shared/map', () => ({ Map: () => null }));

const remove = jest.fn();
const listen = jest.spyOn(BackHandler, 'addEventListener');

beforeEach(() => {
  remove.mockClear();
  listen.mockReset();
  listen.mockReturnValue({ remove } as unknown as ReturnType<typeof BackHandler.addEventListener>);
});

it('puts the pin away on Back instead of leaving the app', async () => {
  await render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      }}
    >
      <MapScreen />
    </SafeAreaProvider>,
  );
  // Nothing to put away yet: Back keeps its normal behaviour.
  expect(listen).not.toHaveBeenCalled();

  await fireEvent.press(screen.getByRole('button', { name: 'Drop a pin to save a spot' }));
  expect(screen.getByRole('button', { name: 'Save here' })).toBeTruthy();

  const onBack = listen.mock.calls[0][1];
  let handled: unknown;
  await act(async () => {
    handled = onBack({} as never);
  });
  expect(handled).toBe(true);
  expect(screen.queryByRole('button', { name: 'Save here' })).toBeNull();
  expect(remove).toHaveBeenCalled();
});
