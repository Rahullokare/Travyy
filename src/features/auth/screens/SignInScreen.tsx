import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useRef } from 'react';
import { View } from 'react-native';
import { makeStyles } from '@/shared/theme';
import { Icon, ScreenScroll, Text } from '@/shared/ui';
import { PrivacyNote } from '@/features/legal/PrivacyNote';
import { GoogleSignIn } from '../components/GoogleSignIn';

/**
 * Signing in from somewhere other than onboarding (an invite link opened signed out). `next` is
 * where the web returns after Google's page; phones close this screen.
 */
export function SignInScreen() {
  const styles = useStyles();
  const { next } = useLocalSearchParams<{ next?: string }>();
  const navigation = useNavigation();
  const signedIn = useRef(false);

  // On Android the callback route can open over this screen; once it closes, so does this one.
  useFocusEffect(
    useCallback(() => {
      if (signedIn.current && router.canGoBack()) router.back();
    }, []),
  );

  return (
    <ScreenScroll>
      <View style={styles.intro}>
        <View style={styles.badge}>
          <Icon name="person" size={28} color="onPrimary" />
        </View>
        <Text variant="title">Sign in to Travyy</Text>
        <Text variant="callout" color="textMuted">
          Your saves, vaults and trips are kept in your account and on all your phones. No password.
        </Text>
      </View>
      <GoogleSignIn
        next={next}
        onSignedIn={() => {
          signedIn.current = true;
          if (navigation.isFocused() && router.canGoBack()) router.back();
        }}
      />
      <PrivacyNote />
    </ScreenScroll>
  );
}

const useStyles = makeStyles((t) => ({
  intro: { gap: 8 },
  badge: {
    width: 60,
    height: 60,
    borderRadius: 20,
    backgroundColor: t.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
}));
