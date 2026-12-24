import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as baseRender, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import type { ReactElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { NewPlace } from '@/domain/models';
import { confirm } from '@/shared/lib/platform';
import { useAppStore } from '@/store';
import { AddStopsScreen } from '../screens/AddStopsScreen';
import { TripDetailScreen } from '../screens/TripDetailScreen';

jest.mock('expo-router', () => ({
  router: {
    back: jest.fn(),
    canGoBack: () => true,
    push: jest.fn(),
    replace: jest.fn(),
  },
  Stack: { Screen: () => null },
  useFocusEffect: jest.fn(),
}));
jest.mock('@/shared/map', () => ({ Map: () => null }));
jest.mock('@/shared/lib/platform', () => ({
  ...(jest.requireActual('@/shared/lib/platform') as object),
  confirm: jest.fn(),
}));

const answer = confirm as jest.MockedFunction<typeof confirm>;
const spot = (name: string, lng: number, city = 'Lisbon'): NewPlace => ({
  name,
  lat: 38.7,
  lng,
  city,
  category: 'sight',
  sourcePlatform: 'manual',
});

const render = (ui: ReactElement) =>
  baseRender(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, right: 0, bottom: 0, left: 0 },
      }}
    >
      <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
    </SafeAreaProvider>,
  );
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

let tripId: string;
const app = useAppStore.getState;
const plan = () => {
  const names = new Map(app().places.map((p) => [p.id, p.name]));
  return app().trips[0].days.map((d) => d.placeIds.map((id) => names.get(id)));
};

beforeEach(() => {
  jest.clearAllMocks();
  useAppStore.setState({ tripShares: {} });
  app().reset();
  // Two tight groups, so the planner puts A, B and C on day 1 and D, E and F on day 2.
  const placeIds = app().addPlaces([
    spot('A', -9.3),
    spot('B', -9.299),
    spot('C', -9.298),
    spot('D', -9.1),
    spot('E', -9.099),
    spot('F', -9.098),
  ]);
  tripId = app().createTrip({
    name: 'Lisbon',
    city: 'Lisbon',
    placeIds,
    days: 2,
  });
});

describe('editing a day plan', () => {
  it('reorders, moves to another day and removes, touching nothing else', async () => {
    expect(plan()).toEqual([
      ['A', 'B', 'C'],
      ['D', 'E', 'F'],
    ]);
    await render(<TripDetailScreen id={tripId} />);
    expect(screen.queryByRole('button', { name: 'Move A later' })).toBeNull();
    await press('Edit day plan');
    expect(screen.getByRole('button', { name: 'Move A earlier' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move C later' })).toBeDisabled();

    await press('Move A later');
    expect(plan()[0]).toEqual(['B', 'A', 'C']);
    await press('Move C earlier');
    expect(plan()[0]).toEqual(['B', 'C', 'A']);

    await press('Move C to another day');
    await press('Move C to day 2');
    expect(plan()).toEqual([
      ['B', 'A'],
      ['D', 'E', 'F', 'C'],
    ]);

    await press('Remove B from trip');
    expect(plan()[0]).toEqual(['A']);
    // Only the plan lost it: it's still saved.
    expect(app().places.map((p) => p.name)).toContain('B');

    await press('Done editing');
    expect(screen.queryByRole('button', { name: 'Remove A from trip' })).toBeNull();
  });

  it('keeps an emptied day and offers to fill it', async () => {
    for (const placeId of app().trips[0].days[0].placeIds)
      app().editPlan(tripId, { type: 'remove', placeId });
    await render(<TripDetailScreen id={tripId} />);
    expect(screen.getByText('Nothing planned this day')).toBeOnTheScreen();
    await press('Add stops');
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/trip/[id]/add',
      params: { id: tripId, day: '1' },
    });
  });

  it('asks before a re-plan throws hand edits away', async () => {
    app().editPlan(tripId, {
      type: 'move',
      day: 2,
      placeId: app().trips[0].days[0].placeIds[0],
    });
    const edited = plan();
    await render(<TripDetailScreen id={tripId} />);
    answer.mockResolvedValueOnce(false);
    await press('Re-plan days');
    expect(plan()).toEqual(edited);
    answer.mockResolvedValueOnce(true);
    await press('Re-plan days');
    expect(plan()).toEqual([
      ['A', 'B', 'C'],
      ['D', 'E', 'F'],
    ]);
  });
});

describe('AddStopsScreen', () => {
  it('offers only spots not in the trip, its own city first, and adds them to that day', async () => {
    app().addPlaces([spot('G', -9.2)]);
    app().addPlaces([spot('Porto bridge', -8.6, 'Porto')]);
    await render(<AddStopsScreen tripId={tripId} day={2} />);
    const rows = screen.getAllByRole('checkbox');
    expect(rows.map((r) => r.props.accessibilityLabel)).toEqual(['G', 'Porto bridge']);

    expect(screen.getByRole('button', { name: 'Pick a spot to add' })).toBeDisabled();
    await fireEvent.press(rows[1]);
    await fireEvent.press(rows[0]);
    await press('Add 2 stops');
    expect(plan()).toEqual([
      ['A', 'B', 'C'],
      ['D', 'E', 'F', 'Porto bridge', 'G'],
    ]);
    expect(router.back).toHaveBeenCalled();
  });
});

describe('a trip you joined to look at', () => {
  const share = (role: 'editor' | 'viewer') =>
    useAppStore.setState({ tripShares: { [tripId]: { role, people: 3, links: {}, twins: {} } } });

  it('shows the plan with nothing to change it, and no costs', async () => {
    share('viewer');
    await render(<TripDetailScreen id={tripId} />);
    expect(screen.getByText('A')).toBeTruthy();
    expect(screen.getByRole('button', { name: '3 people · View only' })).toBeTruthy();
    for (const name of ['Edit day plan', 'Add stops', 'Re-plan days', 'Add cost for A', 'Delete trip']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(screen.queryByText('Money')).toBeNull();
  });

  it('can’t be added to from a link to the add screen either', async () => {
    share('viewer');
    await render(<AddStopsScreen tripId={tripId} day={1} />);
    expect(screen.getByText('View only')).toBeTruthy();
  });

  it('has everything but delete for a friend who can edit', async () => {
    share('editor');
    await render(<TripDetailScreen id={tripId} />);
    expect(screen.getByRole('button', { name: 'Edit day plan' })).toBeTruthy();
    expect(screen.getByText('Money')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Delete trip' })).toBeNull();
  });
});
