import { useState } from 'react';
import { Platform, View } from 'react-native';
import { track } from '@/shared/lib/analytics';
import { haptics } from '@/shared/lib/platform';
import { makeStyles, radius } from '@/shared/theme';
import { Button, Icon, Text } from '@/shared/ui';
import { signInWithProvider } from '../session';

/** Supabase and network errors are English sentences already; the common ones get a friendlier one. */
export function signInMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (/provider is not enabled|unsupported provider/i.test(text))
    return 'Google sign-in isn’t available right now. Try again in a little while.';
  if (/network|fetch/i.test(text)) return 'No connection. Check your internet and try again.';
  return text || 'Couldn’t sign in. Try again.';
}

/**
 * The one way into Travyy: Google. Phones open Google in a browser sheet and come back signed in;
 * the web leaves for Google's page and returns to `next` (a path in this app).
 */
export function GoogleSignIn({ next, onSignedIn }: { next?: string; onSignedIn?: () => void }) {
  const styles = useStyles();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const signIn = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const done = await signInWithProvider('google', Platform.OS === 'web' ? (next ?? '/') : undefined);
      if (!done) return; // Closed the sheet, or the web page is on its way to Google.
      track('signed_in', { method: 'google' });
      haptics.success();
      onSignedIn?.();
    } catch (e) {
      setError(signInMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.wrap}>
      <Button
        title="Continue with Google"
        variant="secondary"
        icon={<Icon name="logo-google" size={20} color="#4285F4" />}
        onPress={signIn}
        loading={busy}
        style={styles.button}
        testID="google-sign-in"
      />
      {error ? (
        <Text variant="callout" color="danger" align="center">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((t) => ({
  wrap: { gap: 10, alignSelf: 'stretch' },
  button: {
    backgroundColor: t.dark ? t.colors.surface : '#FFFFFF',
    borderWidth: 1,
    borderColor: t.colors.borderStrong,
    borderRadius: radius.lg,
  },
}));
