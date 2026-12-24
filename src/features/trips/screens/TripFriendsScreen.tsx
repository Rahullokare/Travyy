import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { plural } from '@/features/places/vault';
import { confirm, haptics, notify } from '@/shared/lib/platform';
import { makeStyles, radius, spacing } from '@/shared/theme';
import {
  Avatar,
  Button,
  Card,
  EmptyState,
  IconButton,
  Pill,
  ScreenScroll,
  Segmented,
  Text,
} from '@/shared/ui';
import { useAppStore } from '@/store';
import {
  leaveTrip,
  removeFromTrip,
  setTripRole,
  TripSharingError,
  useRefreshTripPeople,
  useTripPeople,
  type InviteRole,
  type TripPerson,
} from '../sharing';

const ROLES = [
  { value: 'editor', label: 'Can edit' },
  { value: 'viewer', label: 'View only' },
] as const;

/**
 * Who has joined a shared trip. Its owner decides who edits and can take people out; anyone else can
 * leave. (The people costs are split between, who may have no account, are on the Money tab.)
 */
export function TripFriendsScreen({ id }: { id: string }) {
  const styles = useStyles();
  const trip = useAppStore((s) => s.trips.find((t) => t.id === id));
  const share = useAppStore((s) => s.tripShares[id]);
  const query = useTripPeople(id, !!share);
  const refresh = useRefreshTripPeople(id);
  const [busy, setBusy] = useState<string>();

  if (!trip || !share) {
    return (
      <EmptyState
        icon="people-outline"
        title="Not shared"
        body="This trip isn’t shared, or you’re no longer on it."
      />
    );
  }

  const run = async (key: string, failed: string, action: () => Promise<void>) => {
    setBusy(key);
    try {
      await action();
      haptics.success();
    } catch (error) {
      notify(
        failed,
        error instanceof TripSharingError ? error.message : 'Check your connection and try again.',
      );
    } finally {
      setBusy(undefined);
    }
  };

  const changeRole = (person: TripPerson, role: InviteRole) =>
    run(person.userId, 'Couldn’t change that', async () => {
      await setTripRole(id, person.userId, role);
      await refresh();
    });

  const remove = async (person: TripPerson) => {
    const ok = await confirm({
      title: `Remove ${person.name}?`,
      message:
        'The trip goes from their phone. Their costs stay, under their name. Invite links you sent before stop working, so send a new one to anyone still joining.',
      confirmText: 'Remove',
      destructive: true,
    });
    if (!ok) return;
    await run(person.userId, 'Couldn’t remove them', async () => {
      await removeFromTrip(id, person.userId);
      await refresh();
    });
  };

  const leave = async () => {
    const ok = await confirm({
      title: `Leave ${trip.name}?`,
      message:
        'The trip goes from your phone. Its places stay in your saves, and your costs stay on the trip.',
      confirmText: 'Leave',
      destructive: true,
    });
    if (!ok) return;
    await run('leave', 'Couldn’t leave', async () => {
      await leaveTrip(id);
      router.replace('/trips');
    });
  };

  const people = query.data ?? [];
  const isOwner = share.role === 'owner';

  return (
    <ScreenScroll contentStyle={styles.content}>
      <Stack.Screen options={{ title: 'On this trip' }} />

      {query.isPending ? (
        <Text variant="callout" color="textMuted" align="center">
          Loading who’s here…
        </Text>
      ) : query.isError ? (
        <EmptyState
          icon="cloud-offline"
          title="Couldn’t load people"
          body="Check your connection and try again."
          action={<Button title="Try again" variant="secondary" size="md" onPress={() => query.refetch()} />}
        />
      ) : (
        <>
          <Text variant="caption" color="textMuted">
            {plural(people.length, 'person', 'people')} on {trip.name}
          </Text>
          {people.map((person) => (
            <Card key={person.userId} style={styles.card}>
              <View style={styles.row}>
                <Avatar name={person.name} seed={person.username ?? person.userId} size={44} />
                <View style={styles.flex}>
                  <View style={styles.nameRow}>
                    <Text variant="bodyStrong" numberOfLines={1} style={styles.shrink}>
                      {person.name}
                    </Text>
                    {person.role === 'owner' ? <Pill tone="brand" label="Owner" /> : null}
                    {person.isYou ? <Pill label="You" /> : null}
                  </View>
                  <Text variant="caption" color="textMuted" numberOfLines={1}>
                    {[
                      person.username ? `@${person.username}` : undefined,
                      person.role === 'viewer' ? 'View only' : 'Can edit',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
              </View>
              {isOwner && person.role !== 'owner' ? (
                <View style={styles.row}>
                  <View style={styles.flex}>
                    <Segmented
                      options={ROLES}
                      value={person.role}
                      accessibilityLabel={`What ${person.name} can do`}
                      onChange={(role) => {
                        if (role !== person.role && !busy) void changeRole(person, role);
                      }}
                    />
                  </View>
                  <IconButton
                    icon="person-remove-outline"
                    variant="tinted"
                    color="danger"
                    accessibilityLabel={`Remove ${person.name}`}
                    disabled={!!busy}
                    onPress={() => remove(person)}
                  />
                </View>
              ) : null}
            </Card>
          ))}
        </>
      )}

      <View style={styles.actions}>
        {share.role !== 'viewer' ? (
          <Button
            title="Invite friends"
            iconName="person-add"
            variant={isOwner ? 'primary' : 'secondary'}
            onPress={() => router.push({ pathname: '/trip/[id]/share', params: { id } })}
          />
        ) : null}
        {!isOwner ? (
          <Button
            title="Leave trip"
            variant="ghost"
            size="md"
            loading={busy === 'leave'}
            disabled={!!busy}
            onPress={leave}
          />
        ) : null}
      </View>
    </ScreenScroll>
  );
}

const useStyles = makeStyles(() => ({
  content: { gap: spacing.md, paddingTop: spacing.lg },
  card: { gap: spacing.md, borderRadius: radius.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  actions: { gap: spacing.sm, paddingTop: spacing.sm },
  flex: { flex: 1 },
  shrink: { flexShrink: 1 },
}));
