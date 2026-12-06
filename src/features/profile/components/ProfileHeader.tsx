import type { ReactNode } from 'react';
import { View } from 'react-native';
import { makeStyles, spacing } from '@/shared/theme';
import { Avatar, Text } from '@/shared/ui';

/**
 * Who someone is, at the top of a profile: picture, name, @username and bio. The same on your
 * own profile and on anyone else's, so you see yourself as others do. `actions` sits underneath.
 */
export function ProfileHeader({
  name,
  username,
  bio,
  joinedAt,
  actions,
}: {
  name?: string;
  username?: string;
  bio?: string;
  joinedAt?: string;
  actions?: ReactNode;
}) {
  const styles = useStyles();
  const title = name || (username ? `@${username}` : 'You');
  const since = joinedAt ? new Date(joinedAt) : undefined;
  return (
    <View style={styles.root}>
      <Avatar name={title.replace(/^@/, '')} seed={username ?? name ?? 'you'} size={88} />
      <View style={styles.names}>
        <Text variant="title" style={styles.center} numberOfLines={2}>
          {title}
        </Text>
        {username && name ? (
          <Text variant="callout" color="textMuted" style={styles.center}>
            @{username}
          </Text>
        ) : null}
      </View>
      {bio ? (
        <Text variant="body" style={styles.center}>
          {bio}
        </Text>
      ) : null}
      {since && !Number.isNaN(since.getTime()) ? (
        <Text variant="caption" color="textSubtle" style={styles.center}>
          On Travyy since {since.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </Text>
      ) : null}
      {actions ? <View style={styles.actions}>{actions}</View> : null}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  root: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.md },
  names: { alignItems: 'center', gap: 2 },
  center: { textAlign: 'center' },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm, alignSelf: 'stretch' },
}));
