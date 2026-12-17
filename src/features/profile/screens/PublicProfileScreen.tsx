import { useQuery } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { Platform, View } from 'react-native';
import { shareText } from '@/shared/lib/platform';
import { makeStyles, radius, spacing } from '@/shared/theme';
import { Button, EmptyState, ScreenScroll, Text } from '@/shared/ui';
import { useHomeHref } from '@/features/auth/home';
import { useAppStore } from '@/store';
import { ProfileHeader } from '../components/ProfileHeader';
import { fetchPublicProfile, normalizeUsername, profileUrl } from '../username';

/**
 * Someone's page, as anyone with the link sees it (travyy.netlify.app/@asha). For now: who they
 * are. Their Travel Card and public vaults join it in later phases (docs/SOCIAL_PLAN.md).
 */
export function PublicProfileScreen({ username }: { username: string }) {
  const styles = useStyles();
  const handle = normalizeUsername(username);
  const mine = useAppStore((s) => s.profile.username === handle);
  const onboarded = useAppStore((s) => s.onboarded);
  const query = useQuery({
    queryKey: ['public-profile', handle],
    queryFn: () => fetchPublicProfile(handle),
    staleTime: 60_000,
  });

  const home = useHomeHref();
  const goHome = () => router.replace(home);

  if (query.isPending) {
    return (
      <ScreenScroll contentStyle={styles.content}>
        <Stack.Screen options={{ title: `@${handle}` }} />
        <Text variant="callout" color="textMuted" style={styles.center}>
          Loading @{handle}…
        </Text>
      </ScreenScroll>
    );
  }

  if (query.isError || !query.data) {
    return (
      <ScreenScroll contentStyle={styles.content}>
        <Stack.Screen options={{ title: `@${handle}` }} />
        <EmptyState
          icon={query.isError ? 'cloud-offline' : 'person'}
          title={query.isError ? 'Couldn’t load this profile' : `No one is @${handle} yet`}
          body={query.isError ? 'Check your connection and try again.' : 'The link may be old or mistyped.'}
          action={
            query.isError ? (
              <Button title="Try again" variant="secondary" size="md" onPress={() => query.refetch()} />
            ) : (
              <Button title={onboarded ? 'Back to your map' : 'Start your map'} size="md" onPress={goHome} />
            )
          }
        />
      </ScreenScroll>
    );
  }

  const profile = query.data;
  const url = profileUrl(profile.username);
  const share = () =>
    shareText(
      url ? `${profile.name ?? `@${profile.username}`} on Travyy: ${url}` : `@${profile.username} on Travyy`,
      `@${profile.username}`,
    );

  return (
    <ScreenScroll contentStyle={styles.content}>
      <Stack.Screen options={{ title: `@${profile.username}` }} />
      <ProfileHeader
        name={profile.name}
        username={profile.username}
        bio={profile.bio}
        joinedAt={profile.joinedAt}
        actions={
          <>
            {mine ? (
              <Button
                title="Edit profile"
                variant="secondary"
                size="md"
                style={styles.flex}
                onPress={() => router.push('/edit-profile')}
              />
            ) : null}
            <Button
              title="Share"
              iconName="share-outline"
              variant="secondary"
              size="md"
              style={styles.flex}
              onPress={share}
            />
          </>
        }
      />
      {!mine && (Platform.OS === 'web' || !onboarded) ? (
        <View style={styles.cta}>
          <Text variant="heading" style={styles.center}>
            Every reel becomes a pin
          </Text>
          <Text variant="callout" color="textMuted" style={styles.center}>
            Save spots from reels, plan trips with friends and split the costs. Free.
          </Text>
          <Button title={onboarded ? 'Open your map' : 'Start your own map'} onPress={goHome} />
        </View>
      ) : null}
    </ScreenScroll>
  );
}

const useStyles = makeStyles((t) => ({
  content: { gap: spacing.xl, paddingTop: spacing.lg },
  center: { textAlign: 'center' },
  flex: { flex: 1 },
  cta: {
    gap: spacing.sm,
    padding: spacing.xl,
    borderRadius: radius.xl,
    backgroundColor: t.colors.surfaceSunken,
  },
}));
