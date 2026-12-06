import { View } from 'react-native';
import { env } from '@/shared/config/env';
import { makeStyles } from '@/shared/theme';
import { ScreenScroll, Text } from '@/shared/ui';
import { PRIVACY_UPDATED, privacySections } from '../privacyPolicy';

/** The privacy policy: open to everyone, signed in or not (stores and Google link to /privacy). */
export function PrivacyScreen() {
  const styles = useStyles();
  return (
    <ScreenScroll>
      <View style={styles.head}>
        <Text variant="title" accessibilityRole="header">
          Privacy policy
        </Text>
        <Text variant="caption" color="textSubtle">
          Last updated {PRIVACY_UPDATED}
        </Text>
      </View>
      {privacySections(env.contactEmail).map((section) => (
        <View key={section.title} style={styles.section}>
          <Text variant="heading" accessibilityRole="header">
            {section.title}
          </Text>
          {section.body.map((line) =>
            line.startsWith('• ') ? (
              <View key={line} style={styles.item}>
                <Text color="textMuted">•</Text>
                <Text color="textMuted" style={styles.flex}>
                  {line.slice(2)}
                </Text>
              </View>
            ) : (
              <Text key={line} color="textMuted">
                {line}
              </Text>
            ),
          )}
        </View>
      ))}
    </ScreenScroll>
  );
}

const useStyles = makeStyles(() => ({
  head: { gap: 4, marginBottom: 8 },
  section: { gap: 8, marginTop: 12 },
  item: { flexDirection: 'row', gap: 8, paddingRight: 8 },
  flex: { flex: 1 },
}));
