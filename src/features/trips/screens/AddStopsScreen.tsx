import { router, Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CATEGORY_META } from '@/features/places/categories';
import { CheckRow } from '@/features/places/components/CheckRow';
import { SearchField } from '@/features/places/components/SearchField';
import { fold, plural, searchSaves } from '@/features/places/vault';
import { track } from '@/shared/lib/analytics';
import { haptics } from '@/shared/lib/platform';
import { CONTENT_MAX_WIDTH, makeStyles, spacing } from '@/shared/theme';
import { Button, EmptyState, IconBadge, Screen } from '@/shared/ui';
import { areaOf, cityOf, useAppStore, useCanEditTrip } from '@/store';

/** Add saved spots to one day of a trip. Spots already in the trip aren't offered. */
export function AddStopsScreen({ tripId, day }: { tripId: string; day: number }) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const trip = useAppStore((s) => s.trips.find((t) => t.id === tripId));
  const places = useAppStore((s) => s.places);
  const editPlan = useAppStore((s) => s.editPlan);
  const canEdit = useCanEditTrip(tripId);
  const [query, setQuery] = useState('');
  /** In the order they were ticked, which is the order they join the day. */
  const [chosen, setChosen] = useState<string[]>([]);

  const available = useMemo(() => {
    const planned = new Set(trip?.days.flatMap((d) => d.placeIds));
    return places.filter((p) => !planned.has(p.id));
  }, [trip, places]);

  const shown = useMemo(() => {
    if (query.trim()) return searchSaves(available, query, (c) => CATEGORY_META[c].label);
    // The trip's own city first, then the newest saves.
    const city = fold(trip?.city.trim() ?? '');
    const away = (p: (typeof available)[number]) => Number(fold(cityOf(p)) !== city);
    return [...available].sort((a, b) => away(a) - away(b) || b.savedAt - a.savedAt);
  }, [available, query, trip]);

  if (!trip?.days.some((d) => d.day === day)) {
    return <EmptyState icon="airplane" title="Trip not found" body="It may have been deleted." />;
  }

  if (!canEdit) {
    return (
      <EmptyState
        icon="eye-outline"
        title="View only"
        body="You can look at this trip, but not change it. Ask whoever made it if you’d like to edit."
      />
    );
  }

  // One could be deleted on another phone while this is open.
  const adding = chosen.filter((id) => available.some((p) => p.id === id));

  const toggle = (id: string) =>
    setChosen((prev) => (prev.includes(id) ? prev.filter((other) => other !== id) : [...prev, id]));

  const done = () => {
    editPlan(trip.id, { type: 'add', day, placeIds: adding });
    track('plan_edited', { edit: 'add', stops: adding.length });
    haptics.success();
    // Opened straight from a link, there's nothing underneath to go back to.
    if (router.canGoBack()) router.back();
    else router.replace(`/trip/${trip.id}`);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: `Add to day ${day}` }} />
      {available.length > 0 ? (
        <View style={styles.search}>
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder={`Search ${plural(available.length, 'spot')}`}
          />
        </View>
      ) : null}
      <FlatList
        data={shown}
        keyExtractor={(p) => p.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          available.length ? (
            <EmptyState icon="search" title="No matches" body="Try a different search." />
          ) : (
            <EmptyState
              icon="bookmark"
              title="No saves to add"
              body="Spots already in this trip aren't shown. Save a new one, then add it here."
              action={
                <Button
                  title="Search for a place"
                  iconName="search"
                  onPress={() => router.push('/search-place')}
                />
              }
            />
          )
        }
        renderItem={({ item, index }) => {
          const meta = CATEGORY_META[item.category];
          return (
            <CheckRow
              first={index === 0}
              checked={chosen.includes(item.id)}
              onPress={() => toggle(item.id)}
              leading={<IconBadge icon={meta.icon} color={meta.color} size={42} />}
              title={item.name}
              subtitle={`${meta.label} · ${areaOf(item)}`}
            />
          );
        }}
      />
      {available.length > 0 ? (
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
          <View style={styles.footerInner}>
            <Button
              title={adding.length ? `Add ${plural(adding.length, 'stop')}` : 'Pick a spot to add'}
              iconName={adding.length ? 'checkmark' : undefined}
              disabled={adding.length === 0}
              onPress={done}
            />
          </View>
        </View>
      ) : null}
    </Screen>
  );
}

const useStyles = makeStyles((t) => ({
  search: {
    paddingHorizontal: spacing.gutter,
    paddingVertical: spacing.md,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  list: {
    paddingBottom: spacing.xl,
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
  footer: {
    borderTopWidth: 1,
    borderTopColor: t.colors.border,
    backgroundColor: t.colors.background,
    paddingHorizontal: spacing.gutter,
    paddingTop: spacing.md,
  },
  footerInner: {
    width: '100%',
    maxWidth: CONTENT_MAX_WIDTH,
    alignSelf: 'center',
  },
}));
