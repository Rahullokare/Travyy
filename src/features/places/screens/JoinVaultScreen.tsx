import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useHomeHref } from '@/features/auth/home';
import { useSession } from '@/features/auth/session';
import { useImportInbox } from '@/features/trips/importInbox';
import { track } from '@/shared/lib/analytics';
import { haptics } from '@/shared/lib/platform';
import { makeStyles, spacing } from '@/shared/theme';
import { Button, EmptyState, Text } from '@/shared/ui';
import { useAppStore } from '@/store';
import { joinVault, previewInvite, SharingError, sharingAvailable, type InvitePreview } from '../sharing';
import { plural } from '../vault';

/**
 * Where an invite link lands. Says which vault it is and whose, gets the person signed in, and
 * joins. Someone already in the vault (its owner too) gets a way in instead of a second join; a
 * cancelled or made-up link says so.
 */
export function JoinVaultScreen({ token }: { token: string }) {
  const styles = useStyles();
  const session = useSession();
  const onboarded = useAppStore((s) => s.onboarded);
  const home = useHomeHref();
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string>();
  const [joined, setJoined] = useState<string>();
  const userId = session?.user.id;
  const invite = useQuery({
    queryKey: ['invite', token, userId ?? null],
    queryFn: async () => (await previewInvite(token)) ?? null,
    enabled: sharingAvailable && session !== undefined,
    retry: 1,
    // Who's in it changes (you, a moment ago): never show an old answer.
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
  });
  const queryClient = useQueryClient();

  // Leave only once onboarding is recorded: until then the tabs don't exist to go to.
  useEffect(() => {
    if (joined && onboarded) {
      useImportInbox.getState().holdVault(joined);
      router.replace('/');
    }
  }, [joined, onboarded]);

  if (!sharingAvailable) {
    return (
      <SafeAreaView style={styles.safe}>
        <EmptyState
          icon="people"
          title="Shared vaults aren’t available here"
          body="This version of Travyy can’t join shared vaults. Ask your friend to send a copy instead."
          action={<Button title="Open Travyy" onPress={() => router.replace('/')} />}
        />
      </SafeAreaView>
    );
  }

  const signIn = () => {
    // A new visitor skips the intro: they came for a vault.
    if (!onboarded) useAppStore.getState().completeOnboarding();
    router.push({ pathname: '/sign-in', params: { next: `/join-vault?t=${encodeURIComponent(token)}` } });
  };

  const join = async () => {
    // Already here: straight in.
    const here = invite.data?.vaultId;
    const state = useAppStore.getState();
    if (here && state.shared[here] && state.vaults.some((v) => v.id === here)) {
      setJoined(here);
      return;
    }
    setJoining(true);
    setError(undefined);
    try {
      const already = !!invite.data?.you;
      const id = await joinVault(token);
      if (!already) {
        const spots = useAppStore.getState().vaults.find((v) => v.id === id)?.placeIds.length ?? 0;
        track('vault_joined', { spots });
        haptics.success();
      }
      if (!onboarded) useAppStore.getState().completeOnboarding();
      queryClient.removeQueries({ queryKey: ['invite'] });
      setJoined(id);
    } catch (e) {
      setError(e instanceof SharingError ? e.message : 'Couldn’t join right now. Try again.');
      setJoining(false);
    }
  };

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

  const preview = invite.data;
  if (!preview) {
    return (
      <SafeAreaView style={styles.safe}>
        <EmptyState
          icon="link"
          title="This invite link has expired"
          body="It was cancelled, or the vault was deleted. Ask whoever sent it for a new link."
          action={<Button title="Open Travyy" variant="secondary" onPress={() => router.replace(home)} />}
        />
      </SafeAreaView>
    );
  }

  const title = `${preview.emoji ? `${preview.emoji} ` : ''}${preview.name}`;
  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.body}>
        <Text style={styles.brand}>travyy</Text>
        <EmptyState
          icon="people"
          title={preview.you ? `You’re already in ${title}` : title}
          body={describe(preview)}
          action={
            <View style={styles.actions}>
              {preview.you ? (
                <Button title="Open vault" iconName="arrow-forward" loading={joining} onPress={join} />
              ) : session ? (
                <Button title="Join vault" iconName="enter-outline" loading={joining} onPress={join} />
              ) : (
                <Button title="Sign in to join" iconName="log-in-outline" onPress={signIn} />
              )}
              {error ? (
                <Text variant="caption" color="danger" align="center">
                  {error}
                </Text>
              ) : preview.you ? null : (
                <Text variant="caption" color="textSubtle" align="center">
                  {session ? 'Free.' : 'Free. Sign in with Google, no password.'}
                </Text>
              )}
            </View>
          }
        />
      </View>
    </SafeAreaView>
  );
}

/** "Asha invited you · 12 spots · 3 people", and what joining means or what you can do in it. */
export function describe(preview: InvitePreview): string {
  const size = `${plural(preview.spots, 'spot')} · ${plural(preview.people, 'person', 'people')}`;
  switch (preview.you) {
    case 'owner':
      return `It’s your vault. ${size}.`;
    case 'editor':
      return `${size}. You can see every spot and add your own.`;
    case 'viewer':
      return `${size}. You can see every spot; ${preview.from ?? 'the owner'} decides who can add.`;
    default:
      return `${preview.from ? `${preview.from} invited you` : 'You’re invited'} · ${size}. Join to see every spot on a map and add your own. You keep your own visited and ❤ marks.`;
  }
}

const useStyles = makeStyles((t) => ({
  safe: { flex: 1, backgroundColor: t.colors.background },
  body: { flex: 1, justifyContent: 'center', padding: spacing.gutter },
  brand: {
    fontSize: 20,
    fontWeight: '800',
    color: t.colors.primary,
    letterSpacing: -0.7,
    textAlign: 'center',
  },
  actions: { gap: spacing.sm, alignSelf: 'stretch' },
}));
