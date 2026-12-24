import { Pressable, View } from 'react-native';
import { haptics } from '@/shared/lib/platform';
import { makeStyles } from '@/shared/theme';
import { Icon, Text } from '@/shared/ui';

/** A row you tick: a check on the left, what it is, and a line of detail. */
export function CheckRow({
  checked,
  onPress,
  leading,
  title,
  subtitle,
  first,
}: {
  checked: boolean;
  onPress: () => void;
  leading: React.ReactNode;
  title: string;
  subtitle?: string;
  first?: boolean;
}) {
  const styles = useStyles();
  return (
    <Pressable
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      aria-checked={checked}
      accessibilityLabel={title}
      style={({ pressed }) => [styles.row, !first && styles.divider, pressed && styles.pressed]}
    >
      {leading}
      <View style={styles.flex}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="caption" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <Icon
        name={checked ? 'checkmark-circle' : 'ellipse-outline'}
        size={26}
        color={checked ? 'primary' : 'textSubtle'}
      />
    </Pressable>
  );
}

const useStyles = makeStyles((t) => ({
  flex: { flex: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 12,
    paddingHorizontal: 16,
    minHeight: 68,
  },
  divider: { borderTopWidth: 1, borderTopColor: t.colors.border },
  pressed: { backgroundColor: t.colors.surfacePressed },
}));
