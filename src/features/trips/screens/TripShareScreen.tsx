import { router, Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useSession } from '@/features/auth/session';
import { plural } from '@/features/places/vault';
import { track } from '@/shared/lib/analytics';
import { confirm, haptics, notify, shareText } from '@/shared/lib/platform';
import { makeStyles, radius, spacing } from '@/shared/theme';
import { Button, Card, EmptyState, IconBadge, Pill, ScreenScroll, Segmented, Text } from '@/shared/ui';
import { useAppStore } from '@/store';
import { tripAsText } from '../share';
import { tripShareUrl, webBase } from '../shareLink';
import {
  inviteToTrip,
  liveTripsAvailable,
  stopSharingTrip,
  TripSharingError,
  type InviteRole,
} from '../sharing';

const ROLES = [
  { value: 'editor', label: 'Can edit' },
  { value: 'viewer', label: 'View only' },
] as const;

/** Two ways to share a trip: plan it together (friends join the same trip) or send a copy. */
export function TripShareScreen({ id }: { id: string }) {
  const styles = useStyles();
  const trip = useAppStore((s) => s.trips.find((t) => t.id === id));
  const places = useAppStore((s) => s.places);
  const share = useAppStore((s) => s.tripShares[id]);
  const session = useSession();
  const byId = useMemo(() => new Map(places.map((p) => [p.id, p])), [places]);
  const [role, setRole] = useState<InviteRole>('editor');
  const [busy, setBusy] = useState<'invite' | 'stop'>();

  if (!trip) return <EmptyState icon="airplane" title="Trip not found" body="It may have been deleted." />;

  const sendCopy = () => {
    const link = tripShareUrl(trip, byId);
    track('trip_shared', { stops: trip.days.reduce((n, d) => n + d.placeIds.length, 0), link: !!link });
    void shareText(tripAsText(trip, byId, link), trip.name);
  };

  const run = async (what: 'invite' | 'stop', failed: string, action: () => Promise<void>) => {
    setBusy(what);
    try {
      await action();
    } catch (error) {
      notify(
        failed,
        error instanceof TripSharingError ? error.message : 'Check your connection and try again.',
      );
    } finally {
      setBusy(undefined);
    }
  };

  const invite = () => {
    if (!session) {
      router.push({ pathname: '/sign-in', params: { next: `/trip/${id}/share` } });
      return;
    }
    void run('invite', 'Couldn’t make the invite', async () => {
      const url = await inviteToTrip(id, role);
      track('trip_invite_sent', { role });
      haptics.success();
      await shareText(
        role === 'editor'
          ? `Plan ${trip.name} with me on Travyy:\n${url}`
          : `Follow our plan for ${trip.name} on Travyy:\n${url}`,
        trip.name,
      );
    });
  };

  const stop = async () => {
    const ok = await confirm({
      title: 'Stop sharing?',
      message:
        'Everyone else loses the trip and the invite links stop working. The plan and the costs stay with you.',
      confirmText: 'Stop sharing',
      destructive: true,
    });
    if (!ok) return;
    void run('stop', 'Couldn’t stop sharing', async () => {
      await stopSharingTrip(id);
      haptics.success();
    });
  };

  return (
    <ScreenScroll>
      <Stack.Screen options={{ title: 'Share trip' }} />

      {liveTripsAvailable && share?.role !== 'viewer' ? (
        <Card style={styles.option}>
          <View style={styles.head}>
            <IconBadge icon="people" color="#22945F" size={44} />
            <View style={styles.flex}>
              <View style={styles.titleRow}>
                <Text variant="heading">Plan it together</Text>
                {share ? (
                  <Pill
                    tone="success"
                    icon="people"
                    label={share.people > 1 ? plural(share.people, 'person', 'people') : 'Waiting'}
                  />
                ) : null}
              </View>
              <Text variant="caption">
                Friends who open the link join this same trip, and everyone’s changes show up for the group.
              </Text>
            </View>
          </View>
          <Segmented
            options={ROLES}
            value={role}
            accessibilityLabel="What friends with this link can do"
            onChange={(next) => {
              if (next !== role) haptics.selection();
              setRole(next);
            }}
          />
          <Text variant="caption" color="textMuted">
            {role === 'editor'
              ? 'They can change the plan, and add and see costs.'
              : 'They see the plan as it changes. They can’t edit it and don’t see the costs.'}
          </Text>
          <Button
            title={session ? 'Send invite link' : 'Sign in to invite friends'}
            iconName={session ? 'person-add' : 'log-in-outline'}
            loading={busy === 'invite'}
            disabled={!!busy}
            onPress={invite}
          />
          {share ? (
            <Button
              title="See who’s on this trip"
              variant="secondary"
              size="md"
              onPress={() => router.push({ pathname: '/trip/[id]/friends', params: { id } })}
            />
          ) : null}
          {share?.role === 'owner' ? (
            <Button
              title="Stop sharing"
              variant="ghost"
              size="md"
              loading={busy === 'stop'}
              disabled={!!busy}
              onPress={stop}
            />
          ) : null}
        </Card>
      ) : null}

      <Card style={styles.option}>
        <View style={styles.head}>
          <IconBadge icon="paper-plane" color="#2F6FE0" size={44} />
          <View style={styles.flex}>
            <Text variant="heading">Send a copy</Text>
            <Text variant="caption">
              {webBase()
                ? 'Friends see the plan as it is now, even without an account, and can add it to their own Travyy. Later changes don’t reach them.'
                : 'Sends the plan as text friends can read anywhere. Later changes don’t reach them.'}
            </Text>
          </View>
        </View>
        <Button title="Share a copy" iconName="share-outline" variant="secondary" onPress={sendCopy} />
      </Card>
    </ScreenScroll>
  );
}

const useStyles = makeStyles(() => ({
  flex: { flex: 1 },
  option: { gap: spacing.md, borderRadius: radius.lg },
  head: { flexDirection: 'row', gap: 14, alignItems: 'flex-start' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 2 },
}));
