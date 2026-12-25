import { beforeEach, expect, it, jest } from '@jest/globals';
import { render, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { AuthCallbackScreen } from '../screens/AuthCallbackScreen';

const mockRoutes: { name: string }[] = [];
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), replace: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({ code: 'abc' }),
  useNavigation: () => ({ getState: () => ({ routes: mockRoutes }) }),
}));
jest.mock('../session', () => ({
  completeOAuth: () => Promise.resolve(),
  takeReturnPath: () => '/',
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockRoutes.length = 0;
});

it('opens the app after signing in from onboarding, which is gone by then', async () => {
  mockRoutes.push({ name: 'onboarding' }, { name: 'auth-callback' });
  await render(<AuthCallbackScreen />);
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
  expect(router.back).not.toHaveBeenCalled();
});

it('goes back to the sign-in screen when it opened over it', async () => {
  mockRoutes.push({ name: 'join-trip' }, { name: 'sign-in' }, { name: 'auth-callback' });
  await render(<AuthCallbackScreen />);
  await waitFor(() => expect(router.back).toHaveBeenCalled());
  expect(router.replace).not.toHaveBeenCalled();
});
