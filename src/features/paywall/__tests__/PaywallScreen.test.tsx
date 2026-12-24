import { describe, expect, it, jest } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PaywallScreen } from '../screens/PaywallScreen';
import { billing } from '../billing';

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), canGoBack: () => true, replace: jest.fn() },
}));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual<typeof import('react-native-safe-area-context')>('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('../billing', () => {
  const real = jest.requireActual<typeof import('../billing')>('../billing');
  return { ...real, billing: { ...real.billing, open: true } };
});

const show = async (open: boolean, reason?: string) => {
  (billing as { open: boolean }).open = open;
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  await render(
    <QueryClientProvider client={client}>
      <PaywallScreen reason={reason} />
    </QueryClientProvider>,
  );
};

describe('the plans screen', () => {
  it('sells plans when billing is open', async () => {
    await show(true);
    expect(screen.getByText('Pro yearly')).toBeTruthy();
    expect(screen.getByText('Restore purchases')).toBeTruthy();
  });

  it('shows no price and nothing to buy when it is not', async () => {
    await show(false, 'trip');
    expect(screen.queryByText('Pro yearly')).toBeNull();
    expect(screen.queryByText(/[₹$]\d/)).toBeNull();
    expect(screen.queryByText('Restore purchases')).toBeNull();
    expect(screen.getByText(/Paid plans aren’t open yet/)).toBeTruthy();
  });
});
