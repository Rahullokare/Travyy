import { useState } from 'react';
import { View } from 'react-native';
import { GoogleSignIn } from '@/features/auth/components/GoogleSignIn';
import { useSession } from '@/features/auth/session';
import { useDeleteAccount } from '@/features/auth/useDeleteAccount';
import { env } from '@/shared/config/env';
import { makeStyles } from '@/shared/theme';
import { Button, ScreenScroll, Text } from '@/shared/ui';

/**
 * Deleting a Travyy account from a browser. Google Play requires a public page for it that works
 * without the app installed; its address goes in Play Console › Data safety.
 */
export function DeleteAccountScreen() {
  const styles = useStyles();
  const session = useSession();
  const [deleted, setDeleted] = useState(false);
  const { deleting, start } = useDeleteAccount(() => setDeleted(true));

  return (
    <ScreenScroll>
      <View style={styles.block}>
        <Text variant="title" accessibilityRole="header">
          Delete your Travyy account
        </Text>
        <Text color="textMuted">
          {deleted
            ? 'Your account is deleted, and everything in it is gone.'
            : 'You can do it here, without the app. It happens straight away and can’t be undone.'}
        </Text>
      </View>
      {deleted ? null : session ? (
        <View style={styles.block}>
          <Text color="textMuted">Signed in as {session.user.email}.</Text>
          <Button
            title="Delete my account"
            iconName="person-remove-outline"
            variant="danger"
            loading={deleting}
            onPress={start}
          />
        </View>
      ) : (
        <View style={styles.block}>
          <Text color="textMuted">First sign in, so we know which account is yours.</Text>
          <GoogleSignIn next="/delete-account" />
        </View>
      )}
      <View style={styles.block}>
        <Text variant="heading" accessibilityRole="header">
          What gets deleted
        </Text>
        <Text color="textMuted">
          Your profile, saved places, vaults, trips, costs and usage counts, on every phone. Vaults and trips
          you made are deleted for the people in them too.
        </Text>
        <Text color="textMuted">
          On trips other people made, your name stays on their costs as a plain name, no longer linked to you.
        </Text>
      </View>
      <View style={styles.block}>
        <Text variant="heading" accessibilityRole="header">
          Other ways
        </Text>
        <Text color="textMuted">In the app: open your profile, then Delete account.</Text>
        {env.contactEmail ? (
          <Text color="textMuted">
            Can’t sign in? Email {env.contactEmail} and we’ll delete it within 30 days.
          </Text>
        ) : null}
      </View>
    </ScreenScroll>
  );
}

const useStyles = makeStyles(() => ({ block: { gap: 8, marginBottom: 12 } }));
