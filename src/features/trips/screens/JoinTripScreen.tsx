import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useHomeHref } from '@/features/auth/home';
import { useSession } from '@/features/auth/session';
import { plural } from '@/features/places/vault';
import { track } from '@/shared/lib/analytics';
import { haptics } from '@/shared/lib/platform';
import { makeStyles, spacing } from '@/shared/theme';
import { Button, Chip, EmptyState, Text } from '@/shared/ui';
import { useAppStore } from '@/store';
import { useImportInbox } from '../importInbox';
import {
  joinTrip,
  liveTripsAvailable,
  previewTripInvite,
  TripSharingError,
  type TripInvite,
} from '../sharing';

/**
 * Where a trip invite lands: says which trip and whose, gets the person signed in, and joins. If the
 * organiser already added names for splitting costs, asks which one is you, so nobody is on it twice.
 */
export function JoinTripScreen({ token }: { token: string }) {
  const styles = useStyles();
  const session = useSession();
  const userId = session?.user.id;
  const onboarded = useAppStore((s) => s.onboarded);
  const home = useHomeHref();
  const queryClient = useQueryClient();
  const [claim, setClaim] = useState<string>();
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string>();
  const [joined, setJoined] = useState<string>();
  const invite = useQuery({
    queryKey: ['trip-invite', token, userId ?? null],
    queryFn: async () => (await previewTripInvite(token)) ?? null,
    enabled: liveTripsAvailable && session !== undefined,
    retry: 1,
    // Who's on it changes (you, a moment ago): never show an old answer.
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
  });

  // Leave only once onboarding is recorded: until then the tabs don't exist to go to.
  useEffect(() => {
    if (joined && onboarded) {
      useImportInbox.getState().hold(joined);
      router.replace('/');
    }
  }, [joined, onboarded]);

  if (!liveTripsAvailable) {
    return (
      <SafeAreaView style={styles.safe}>
        <EmptyState
          icon="people"
          title="Shared trips aren’t available here"
          body="This version of Travyy can’t join trips. Ask your friend to send a copy instead."
          action={<Button title="Open Travyy" onPress={() => router.replace(home)} />}
        />
      </SafeAreaView>
    );
  }

  if (session === undefined || invite.isPending) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.body}>
          <Text style={styles.brand}>travyy</Text>
          <Text variant="callout" color="textMuted" align="center">
            Opening your invite…
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (invite.isError) {
    return (
      <SafeAreaView style={styles.safe}>
        <EmptyState
          icon="cloud-offline"
          title="Couldn’t open this invite"
          body="Check your connection and try again."
          action={<Button title="Try again" onPress={() => invite.refetch()} />}
        />
      </SafeAreaView>
    );
  }

  const trip = invite.data;
  if (!trip) {
    return (
      <SafeAreaView style={styles.safe}>
        <EmptyState
          icon="link"
          title="This invite link has expired"
          body="It was cancelled, or the trip was deleted. Ask whoever sent it for a new link."
          action={<Button title="Open Travyy" variant="secondary" onPress={() => router.replace(home)} />}
        />
      </SafeAreaView>
    );
  }

  // An edit link still means something to someone who can only look.
  const alreadyIn = !!trip.you && !(trip.you === 'viewer' && trip.role === 'editor');

  const signIn = () => {
    // A new visitor skips the intro: they came for a trip.
    if (!onboarded) useAppStore.getState().completeOnboarding();
    router.push({ pathname: '/sign-in', params: { next: `/join-trip?t=${encodeURIComponent(token)}` } });
  };

  const join = async () => {
    setJoining(true);
    setError(undefined);
    try {
      const here = trip.tripId;
      const open = alreadyIn && here && useAppStore.getState().trips.some((t) => t.id === here);
      const id = open ? here : await joinTrip(token, claim);
      if (!alreadyIn) {
        track('trip_joined', { role: trip.role });
        haptics.success();
      }
      if (!onboarded) useAppStore.getState().completeOnboarding();
      queryClient.removeQueries({ queryKey: ['trip-invite'] });
      setJoined(id);
    } catch (e) {
      setError(e instanceof TripSharingError ? e.message : 'Couldn’t join right now. Try again.');
      setJoining(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.body}>
        <Text style={styles.brand}>travyy</Text>
        <EmptyState
          icon="airplane"
          title={alreadyIn ? `You’re already on ${trip.name}` : trip.name}
          body={describeInvite(trip)}
          action={
            <View style={styles.actions}>
              {session && !trip.you && trip.names.length > 0 ? (
                <View style={styles.names}>
                  <Text variant="label" align="center">
                    Is one of these you?
                  </Text>
                  <View style={styles.chips}>
                    {trip.names.map((n) => (
                      <Chip
                        key={n.id}
                        label={n.name}
                        selected={claim === n.id}
                        onPress={() => setClaim(claim === n.id ? undefined : n.id)}
                      />
                    ))}
                  </View>
                  <Text variant="caption" color="textMuted" align="center">
                    Pick your name to take over the costs already under it. Not there? Just join.
                  </Text>
                </View>
              ) : null}
              {!session ? (
                <Button title="Sign in to join" iconName="log-in-outline" onPress={signIn} />
              ) : (
                <Button
                  title={alreadyIn ? 'Open trip' : 'Join trip'}
                  iconName={alreadyIn ? 'arrow-forward' : 'enter-outline'}
                  loading={joining}
                  onPress={join}
                />
              )}
              {error ? (
                <Text variant="caption" color="danger" align="center">
                  {error}
                </Text>
              ) : alreadyIn ? null : (
                <Text variant="caption" color="textSubtle" align="center">
                  {session ? 'Free.' : 'Free. Sign in with Google, no password.'}
                </Text>
              )}
            </View>
          }
        />
      </ScrollView>
    </SafeAreaView>
  );
}

/** "Asha invited you · 3 days in Goa · 12 stops · 2 people.", and what joining lets you do. */
export function describeInvite(trip: TripInvite): string {
  const size = [
    `${plural(trip.days, 'day')}${trip.city ? ` in ${trip.city}` : ''}`,
    plural(trip.stops, 'stop'),
    plural(trip.people, 'person', 'people'),
  ].join(' · ');
  if (trip.you === 'owner') return `It’s your trip. ${size}.`;
  if (trip.you === 'editor') return `${size}. You can change the plan and share the costs.`;
  if (trip.you === 'viewer' && trip.role === 'viewer') return `${size}. You can see the plan as it changes.`;
  const can =
    trip.role === 'editor'
      ? 'Join to change the plan together and split the costs.'
      : 'Join to follow the plan as it changes.';
  return `${trip.from ? `${trip.from} invited you` : 'You’re invited'} · ${size}. ${can}`;
}

const useStyles = makeStyles((t) => ({
  safe: { flex: 1, backgroundColor: t.colors.background },
  body: { flexGrow: 1, justifyContent: 'center', padding: spacing.gutter },
  brand: {
    fontSize: 20,
    fontWeight: '800',
    color: t.colors.primary,
    letterSpacing: -0.7,
    textAlign: 'center',
  },
  actions: { gap: spacing.sm, alignSelf: 'stretch' },
  names: { gap: spacing.sm, paddingBottom: spacing.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'center' },
}));
