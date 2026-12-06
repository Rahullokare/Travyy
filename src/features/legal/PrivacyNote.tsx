import { router } from 'expo-router';
import { Text } from '@/shared/ui';

/** The line under a sign-in button: what signing in means for your data, and where to read more. */
export function PrivacyNote() {
  return (
    <Text variant="caption" color="textSubtle" align="center">
      Your saves stay private unless you share them. Read our{' '}
      <Text
        variant="caption"
        color="primary"
        accessibilityRole="link"
        onPress={() => router.push('/privacy')}
        suppressHighlighting
      >
        privacy policy
      </Text>
      .
    </Text>
  );
}
