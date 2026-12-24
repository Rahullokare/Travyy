import { router, Stack } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import type { Place } from '@/domain/models';
import { BookingOffers, PARTNER_IDS } from '@/features/booking/components/BookingOffers';
import { cityOffers } from '@/features/booking/offers';
import { formatMoney } from '@/domain/money';
import { useRefreshProvisionalRates } from '@/features/expenses/api/useRefreshProvisionalRates';
import { StopCostRow } from '@/features/expenses/components/StopCostRow';
import { TripMoney } from '@/features/expenses/components/TripMoney';
import { stopCosts } from '@/features/expenses/ledger';
import { ledgerAsText, tripDeleteMessage } from '@/features/expenses/share';
import { CATEGORY_META } from '@/features/places/categories';
import { PlaceRow } from '@/features/places/components/PlaceRow';
import { plural } from '@/features/places/vault';
import { track } from '@/shared/lib/analytics';
import { formatDistance, totalRouteMeters, walkingMinutes } from '@/shared/lib/geo';
import { confirm, haptics, openWalkingDirections, shareText } from '@/shared/lib/platform';
import { useLayout } from '@/shared/lib/useLayout';
import { Map, type MapHandle, type MapMarker } from '@/shared/map';
import { CONTENT_MAX_WIDTH, lift, makeStyles, radius, spacing, useTheme } from '@/shared/theme';
import {
  Button,
  Chip,
  ChipRow,
  EmptyState,
  Icon,
  IconButton,
  Pill,
  Screen,
  Segmented,
  Text,
} from '@/shared/ui';
import { useAppStore, useCanEditTrip, useLedgerStore } from '@/store';
import { StopEditRow } from '../components/StopEditRow';
import { DAY_COLORS } from '../dayColors';
import type { PlanEdit } from '../dayPlan';
import { useLiveTrip } from '../sharing';

type TripView = 'plan' | 'money';
const VIEW_OPTIONS = [
  { value: 'plan', label: 'Plan' },
  { value: 'money', label: 'Money' },
] as const;

/** Category labels are plural; these read wrong after a 1. */
const SINGULAR: Partial<Record<Place['category'], string>> = {
  sight: 'sight',
  stay: 'stay',
  activity: 'activity',
};

export function TripDetailScreen({ id }: { id: string }) {
  const styles = useStyles();
  const { dark } = useTheme();
  const { isWide } = useLayout();
  const trip = useAppStore((s) => s.trips.find((t) => t.id === id));
  const allPlaces = useAppStore((s) => s.places);
  const replanTrip = useAppStore((s) => s.replanTrip);
  const editPlan = useAppStore((s) => s.editPlan);
  const removeTrip = useAppStore((s) => s.removeTrip);
  const ledger = useLedgerStore((s) => s.ledgers[id]);
  const [day, setDay] = useState(0);
  const share = useAppStore((s) => s.tripShares[id]);
  // Someone who joined to look: no edit controls, and no costs. Can change while this is open.
  const canEdit = useCanEditTrip(id);
  const [chosenView, setView] = useState<TripView>('plan');
  const view = canEdit ? chosenView : 'plan';
  const [wantsEdit, setEditing] = useState(false);
  const editing = canEdit && wantsEdit;
  const mapRef = useRef<MapHandle>(null);
  useRefreshProvisionalRates(ledger);
  useLiveTrip(id);

  const byId = useMemo(() => new globalThis.Map(allPlaces.map((p) => [p.id, p])), [allPlaces]);
  const dayIndex = trip ? Math.min(day, trip.days.length - 1) : 0;
  const stops = useMemo(
    () => (trip?.days[dayIndex]?.placeIds ?? []).map((pid) => byId.get(pid)).filter((p): p is Place => !!p),
    [trip, dayIndex, byId],
  );
  const color = DAY_COLORS[dayIndex % DAY_COLORS.length];
  const markers = useMemo<MapMarker[]>(
    () =>
      stops.map((p, i) => ({
        id: p.id,
        coordinate: p,
        color,
        label: String(i + 1),
        accessibilityLabel: `Stop ${i + 1}: ${p.name}`,
      })),
    [stops, color],
  );
  const route = useMemo(() => ({ coordinates: stops, color }), [stops, color]);

  // The map frames a day when it opens. Follow stops that come and go, but not a new order.
  const framed = useRef({ dayIndex, count: stops.length });
  useEffect(() => {
    const last = framed.current;
    framed.current = { dayIndex, count: stops.length };
    if (last.dayIndex === dayIndex && last.count !== stops.length) mapRef.current?.fitTo(stops);
  }, [dayIndex, stops]);

  if (!trip) return <EmptyState icon="airplane" title="Trip not found" body="It may have been deleted." />;

  const meters = totalRouteMeters(stops);
  const daySpend = stops.reduce((total, p) => total + stopCosts(ledger, p.id).totalMinor, 0);

  const edit = (change: PlanEdit) => {
    haptics.selection();
    editPlan(trip.id, change);
    track('plan_edited', { edit: change.type, stops: 1 });
  };

  const moveTo = (p: Place, toDay: number, before?: string) =>
    edit({ type: 'move', placeId: p.id, day: toDay, before });

  const addStops = () =>
    router.push({
      pathname: '/trip/[id]/add',
      params: { id: trip.id, day: String(dayIndex + 1) },
    });

  const onReplan = async () => {
    if (
      await confirm({
        title: 'Re-plan every day?',
        message:
          'Your stops are grouped into days again from scratch. Any changes you made by hand are lost.',
        confirmText: 'Re-plan',
      })
    ) {
      replanTrip(trip.id);
    }
  };

  const shareTrip = () => router.push({ pathname: '/trip/[id]/share', params: { id: trip.id } });
  const openFriends = () => router.push({ pathname: '/trip/[id]/friends', params: { id: trip.id } });

  const shareMoney = () => {
    if (!ledger) return;
    track('money_summary_shared', { expenses: ledger.expenses.length });
    void shareText(ledgerAsText(trip.name, ledger), trip.name);
  };

  const onDelete = async () => {
    if (
      await confirm({
        title: 'Delete trip?',
        message:
          share && share.people > 1
            ? `It’s deleted for everyone on it. ${tripDeleteMessage(ledger)}`
            : tripDeleteMessage(ledger),
        confirmText: 'Delete',
        destructive: true,
      })
    ) {
      router.back();
      removeTrip(trip.id);
    }
  };

  const itinerary = (
    <ScrollView contentContainerStyle={styles.itinerary}>
      <View style={styles.days}>
        <ChipRow>
          {trip.days.map((d, i) => (
            <Chip
              key={d.day}
              label={`Day ${d.day}`}
              selected={i === dayIndex}
              color={DAY_COLORS[i % DAY_COLORS.length]}
              onPress={() => {
                if (i !== dayIndex) haptics.selection();
                setDay(i);
              }}
            />
          ))}
        </ChipRow>
      </View>
      <View style={styles.summary}>
        <View style={styles.titleRow}>
          <Text variant="headline" style={styles.flex}>
            Day {dayIndex + 1} · {stops.length} stop
            {stops.length === 1 ? '' : 's'}
          </Text>
          {canEdit && stops.length > 0 ? (
            <Chip
              label={editing ? 'Done' : 'Edit'}
              icon={editing ? 'checkmark' : 'create-outline'}
              accessibilityLabel={editing ? 'Done editing' : 'Edit day plan'}
              onPress={() => {
                haptics.selection();
                setEditing(!editing);
              }}
            />
          ) : null}
        </View>
        <View style={styles.facts}>
          {stops.length > 0 ? (
            <Pill
              icon="walk"
              label={
                stops.length > 1
                  ? `${formatDistance(meters)} · ~${walkingMinutes(meters)} min on foot`
                  : 'One easy stop'
              }
            />
          ) : null}
          {ledger && daySpend > 0 ? (
            <Pill icon="wallet" tone="brand" label={`${formatMoney(daySpend, ledger.currency)} spent`} />
          ) : null}
        </View>
        <View style={styles.mix}>
          {categoryCounts(stops).map(([c, n]) => (
            <View key={c} style={styles.mixItem}>
              <Icon name={CATEGORY_META[c].icon} size={14} color={CATEGORY_META[c].color} />
              <Text variant="caption" style={styles.tabular}>
                {n}{' '}
                {(n === 1 ? (SINGULAR[c] ?? CATEGORY_META[c].label) : CATEGORY_META[c].label).toLowerCase()}
              </Text>
            </View>
          ))}
        </View>
      </View>
      {stops.length > 0 ? (
        <View style={[styles.stops, lift(dark)]}>
          {stops.map((p, i) => (
            <View key={p.id} style={styles.stop}>
              {i < stops.length - 1 ? (
                <View style={[styles.connector, { backgroundColor: `${color}55` }]} />
              ) : null}
              {editing ? (
                <StopEditRow
                  place={p}
                  index={i + 1}
                  color={color}
                  day={dayIndex + 1}
                  dayCount={trip.days.length}
                  // "Up" goes ahead of the stop above; "down" goes ahead of the one after next.
                  onUp={i > 0 ? () => moveTo(p, dayIndex + 1, stops[i - 1].id) : undefined}
                  onDown={i < stops.length - 1 ? () => moveTo(p, dayIndex + 1, stops[i + 2]?.id) : undefined}
                  onMoveToDay={(to) => moveTo(p, to)}
                  onRemove={() => edit({ type: 'remove', placeId: p.id })}
                />
              ) : (
                <>
                  <PlaceRow
                    place={p}
                    index={i + 1}
                    indexColor={color}
                    onPress={() => router.push(`/place/${p.id}`)}
                  />
                  {canEdit ? (
                    <StopCostRow
                      tripId={trip.id}
                      ledger={ledger}
                      place={p}
                      onOpenMoney={() => setView('money')}
                    />
                  ) : null}
                </>
              )}
            </View>
          ))}
        </View>
      ) : (
        <EmptyState
          icon="calendar-outline"
          title="Nothing planned this day"
          body={
            canEdit ? 'Add a stop from your saves, or move one here from another day.' : 'A free day, so far.'
          }
        />
      )}
      <View style={styles.actions}>
        {canEdit ? <Button title="Add stops" iconName="add" variant="secondary" onPress={addStops} /> : null}
        <Button
          title="Start day in Google Maps"
          iconName="walk"
          disabled={stops.length === 0}
          onPress={() => openWalkingDirections(stops)}
        />
        {canEdit ? (
          <Button title="Re-plan days" iconName="shuffle" variant="ghost" size="md" onPress={onReplan} />
        ) : null}
      </View>
      <View style={styles.booking}>
        <BookingOffers offers={cityOffers(trip.city, PARTNER_IDS)} from="trip" />
      </View>
    </ScrollView>
  );

  // Remount the map per day so its camera frames that day's stops.
  const map = <Map key={dayIndex} ref={mapRef} markers={markers} route={route} initialPoints={stops} />;

  return (
    <Screen>
      <Stack.Screen
        options={{
          title: trip.name,
          headerRight: () => (
            <View style={styles.headerActions}>
              {view === 'money' && ledger ? (
                <IconButton
                  icon="people-outline"
                  variant="tinted"
                  size={18}
                  accessibilityLabel="Manage people"
                  onPress={() => router.push({ pathname: '/trip/[id]/people', params: { id: trip.id } })}
                />
              ) : null}
              {view === 'plan' ? (
                <IconButton
                  icon="share-outline"
                  variant="tinted"
                  size={18}
                  accessibilityLabel="Share trip"
                  onPress={shareTrip}
                />
              ) : ledger ? (
                <IconButton
                  icon="share-outline"
                  variant="tinted"
                  size={18}
                  accessibilityLabel="Share money summary"
                  onPress={shareMoney}
                />
              ) : null}
              {/* A trip you joined isn't yours to delete: leaving it is under who's on it. */}
              {!share || share.role === 'owner' ? (
                <IconButton
                  icon="trash-outline"
                  variant="tinted"
                  size={18}
                  color="danger"
                  accessibilityLabel="Delete trip"
                  onPress={onDelete}
                />
              ) : null}
            </View>
          ),
        }}
      />
      <View style={styles.switcher}>
        {canEdit ? (
          <Segmented
            options={VIEW_OPTIONS}
            value={view}
            accessibilityLabel="Trip view"
            onChange={(next) => {
              if (next !== view) haptics.selection();
              setView(next);
            }}
          />
        ) : null}
        {share ? (
          <View style={styles.sharedRow}>
            <Chip
              icon={share.role === 'viewer' ? 'eye-outline' : 'people'}
              label={`${plural(share.people, 'person', 'people')}${share.role === 'viewer' ? ' · View only' : ' on this trip'}`}
              onPress={openFriends}
            />
          </View>
        ) : null}
      </View>
      {view === 'money' ? (
        <TripMoney trip={trip} />
      ) : isWide ? (
        <View style={styles.split}>
          <View style={styles.panel}>{itinerary}</View>
          <View style={styles.flex}>{map}</View>
        </View>
      ) : (
        <>
          <View style={styles.mapNarrow}>{map}</View>
          <View style={styles.flex}>{itinerary}</View>
        </>
      )}
    </Screen>
  );
}

function categoryCounts(stops: Place[]): [Place['category'], number][] {
  const counts = new globalThis.Map<Place['category'], number>();
  for (const s of stops) counts.set(s.category, (counts.get(s.category) ?? 0) + 1);
  return [...counts.entries()];
}

const useStyles = makeStyles((t) => ({
  flex: { flex: 1 },
  switcher: {
    paddingHorizontal: spacing.gutter,
    paddingBottom: spacing.md,
    gap: spacing.sm,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  stops: {
    marginHorizontal: spacing.gutter,
    paddingVertical: 4,
    borderRadius: radius.lg,
    backgroundColor: t.colors.surface,
    borderWidth: t.dark ? 1 : 0,
    borderColor: t.colors.border,
    overflow: 'hidden',
  },
  stop: { paddingBottom: 10 },
  // Joins each stop number to the next, so the day reads as a route rather than a list.
  connector: { position: 'absolute', left: 36, width: 2, top: 50, bottom: -18, borderRadius: 1 },
  sharedRow: { flexDirection: 'row' },
  split: { flex: 1, flexDirection: 'row' },
  panel: { width: 420, borderRightWidth: 1, borderRightColor: t.colors.border },
  mapNarrow: { height: 240 },
  headerActions: { flexDirection: 'row', gap: 8, paddingHorizontal: 4 },
  itinerary: { paddingBottom: spacing.xxxl, width: '100%', maxWidth: CONTENT_MAX_WIDTH, alignSelf: 'center' },
  days: { paddingTop: spacing.lg, paddingBottom: spacing.md },
  summary: { paddingHorizontal: spacing.gutter, gap: 10, paddingBottom: spacing.lg },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 38 },
  facts: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  mix: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 6 },
  mixItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  tabular: { fontVariant: ['tabular-nums'] },
  actions: { paddingHorizontal: spacing.gutter, paddingTop: spacing.xl, gap: spacing.sm },
  booking: { paddingHorizontal: spacing.gutter, paddingTop: spacing.xl },
}));
