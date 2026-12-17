import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { SignInScreen } from '@/features/auth/screens/SignInScreen';
import { signInWithProvider } from '@/features/auth/session';

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => ({}),
  useNavigation: () => ({ isFocused: () => true }),
  useFocusEffect: jest.fn(),
}));
jest.mock('@/features/auth/session', () => ({
  signInWithProvider: jest.fn(),
}));

const google = jest.mocked(signInWithProvider);

beforeEach(() => {
  jest.clearAllMocks();
  google.mockResolvedValue(true);
});

describe('signing in', () => {
  it('offers Google only: no email, no code', async () => {
    await render(<SignInScreen />);
    expect(screen.getByText('Continue with Google')).toBeTruthy();
    expect(screen.queryByPlaceholderText('you@example.com')).toBeNull();
    expect(screen.queryByText('Email me a code')).toBeNull();
  });

  it('signs in with Google and closes', async () => {
    await render(<SignInScreen />);
    await fireEvent.press(screen.getByText('Continue with Google'));
    await screen.findByText('Continue with Google');
    expect(google).toHaveBeenCalledWith('google', undefined);
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it('stays open when the Google sheet is closed', async () => {
    google.mockResolvedValue(false);
    await render(<SignInScreen />);
    await fireEvent.press(screen.getByText('Continue with Google'));
    await screen.findByText('Continue with Google');
    expect(router.back).not.toHaveBeenCalled();
  });

  it.each([
    [
      'Unsupported provider: provider is not enabled',
      'Google sign-in isn’t available right now. Try again in a little while.',
    ],
    ['Network request failed', 'No connection. Check your internet and try again.'],
    ['Something odd', 'Something odd'],
  ])('explains a failure (%s) and stays open', async (error, shown) => {
    google.mockRejectedValue(new Error(error));
    await render(<SignInScreen />);
    await fireEvent.press(screen.getByText('Continue with Google'));
    expect(await screen.findByText(shown)).toBeTruthy();
    expect(router.back).not.toHaveBeenCalled();
  });

  it('can try again after a failure', async () => {
    google.mockRejectedValueOnce(new Error('Network request failed'));
    await render(<SignInScreen />);
    await fireEvent.press(screen.getByText('Continue with Google'));
    await screen.findByText('No connection. Check your internet and try again.');
    await fireEvent.press(screen.getByText('Continue with Google'));
    await screen.findByText('Continue with Google');
    expect(screen.queryByText('No connection. Check your internet and try again.')).toBeNull();
    expect(router.back).toHaveBeenCalledTimes(1);
  });
});
