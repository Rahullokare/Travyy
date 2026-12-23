import { useState } from 'react';
import { View } from 'react-native';
import type { Place } from '@/domain/models';
import { makeStyles } from '@/shared/theme';
import { Chip, ChipRow, IconButton, Text } from '@/shared/ui';
import { DAY_COLORS } from '../dayColors';

/**
 * A stop while its day is being edited. Buttons rather than drag and drop: they work the same with
 * a screen reader, a mouse and a thumb, and need no native module.
 */
export function StopEditRow({
  place,
  index,
  color,
  day,
  dayCount,
  onUp,
  onDown,
  onMoveToDay,
  onRemove,
}: {
  place: Place;
  index: number;
  color: string;
  day: number;
  dayCount: number;
  /** Undefined for the first stop. */
  onUp?: () => void;
  /** Undefined for the last stop. */
  onDown?: () => void;
  onMoveToDay: (day: number) => void;
  onRemove: () => void;
}) {
  const styles = useStyles();
  const [picking, setPicking] = useState(false);
  const otherDays = Array.from({ length: dayCount }, (_, i) => i + 1).filter((d) => d !== day);

  return (
    <View>
      <View style={styles.row}>
        <View style={[styles.index, { backgroundColor: color }]}>
          <Text style={styles.indexLabel}>{index}</Text>
        </View>
        <Text variant="bodyStrong" numberOfLines={2} style={styles.name}>
          {place.name}
        </Text>
        <IconButton
          icon="trash-outline"
          size={20}
          color="danger"
          accessibilityLabel={`Remove ${place.name} from trip`}
          onPress={onRemove}
        />
      </View>
      <View style={styles.controls}>
        <IconButton
          icon="arrow-up"
          variant="tinted"
          size={18}
          disabled={!onUp}
          accessibilityLabel={`Move ${place.name} earlier`}
          onPress={() => onUp?.()}
        />
        <IconButton
          icon="arrow-down"
          variant="tinted"
          size={18}
          disabled={!onDown}
          accessibilityLabel={`Move ${place.name} later`}
          onPress={() => onDown?.()}
        />
        {otherDays.length > 0 ? (
          <Chip
            label="Move to day"
            icon={picking ? 'chevron-up' : 'calendar-outline'}
            accessibilityLabel={`Move ${place.name} to another day`}
            onPress={() => setPicking(!picking)}
          />
        ) : null}
      </View>
      {picking ? (
        <View style={styles.days}>
          <ChipRow inset={72}>
            {otherDays.map((d) => (
              <Chip
                key={d}
                label={`Day ${d}`}
                icon="arrow-forward"
                color={DAY_COLORS[(d - 1) % DAY_COLORS.length]}
                accessibilityLabel={`Move ${place.name} to day ${d}`}
                onPress={() => onMoveToDay(d)}
              />
            ))}
          </ChipRow>
        </View>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles(() => ({
  // Same measurements as PlaceRow, so nothing jumps sideways when editing starts.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingTop: 12,
    paddingBottom: 4,
    paddingLeft: 16,
    paddingRight: 8,
  },
  index: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: 5,
  },
  indexLabel: {
    fontSize: 15,
    fontWeight: '800',
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  name: { flex: 1 },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 72,
    paddingRight: 16,
  },
  days: { paddingTop: 10 },
}));
