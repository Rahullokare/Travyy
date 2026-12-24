import { beforeEach, expect, it, jest } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useSession } from '@/features/auth/session';
import { JoinTripScreen } from '../screens/JoinTripScreen';
import { joinTrip, previewTripInvite, type TripInvite } from '../sharing';

jest.mock('expo-router', () => ({ router: { push: jest.fn(), replace: jest.fn() } }));
jest.mock('@/features/auth/session', () => ({ authEnabled: true, useSession: jest.fn() }));
jest.mock('../sharing', () => ({
  liveTripsAvailable: true,
  TripSharingError: class extends Error {},
  joinTrip: jest.fn(),
  previewTripInvite: jest.fn(),
}));

const session = useSession as jest.MockedFunction<typeof useSession>;
const preview = previewTripInvite as jest.MockedFunction<typeof previewTripInvite>;
const join = joinTrip as jest.MockedFunction<typeof joinTrip>;
const invite: TripInvite = {
  name: 'Goa weekend',
  city: 'Goa',
  days: 3,
  stops: 12,
  people: 2,
  from: 'Asha',
  role: 'editor',
  names: [{ id: 'priya', name: 'Priya' }],
};
const open = () =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      }}
    >
      <QueryClientProvider client={new QueryClient()}>
        <JoinTripScreen token="a b" />
      </QueryClientProvider>
    </SafeAreaProvider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  session.mockReturnValue({ user: { id: 'ben' } } as ReturnType<typeof useSession>);
  preview.mockResolvedValue(invite);
  join.mockResolvedValue('trip');
});

it('says whose trip it is, and joins as the name you pick', async () => {
  await open();
  expect(await screen.findByText(/Asha invited you · 3 days in Goa · 12 stops · 2 people/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Priya' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Join trip' }));
  expect(join).toHaveBeenCalledWith('a b', 'priya');
});

it('gets a signed-out visitor signed in, and back to the invite', async () => {
  session.mockReturnValue(null);
  preview.mockResolvedValue({ ...invite, names: [] });
  await open();
  await fireEvent.press(await screen.findByRole('button', { name: 'Sign in to join' }));
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/sign-in',
    params: { next: '/join-trip?t=a%20b' },
  });
});

it('says so when the link was cancelled', async () => {
  preview.mockResolvedValue(undefined);
  await open();
  expect(await screen.findByText('This invite link has expired')).toBeTruthy();
});
