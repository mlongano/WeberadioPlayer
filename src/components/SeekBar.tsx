import Slider from '@react-native-community/slider';
import React from 'react';

import {
  Platform,
  View,
  Text,
  StyleSheet,
} from 'react-native';
import { MD3Theme } from 'react-native-paper';
import { formatDuration } from '../utils/helpers';

function pad(n: string, width: number, z = '0') {
  n = n + '';
  return n.length >= width ? n : new Array(width - n.length + 1).join(z) + n;
}

const minutesAndSeconds = (position: number) => ([
  pad(Math.floor(position / 60).toString(), 2),
  pad(Math.floor(position % 60).toString(), 2)
]);

interface Props {
  trackLength: number;
  currentPosition: number;
  onSeek: (value: number) => void;
  onSlidingStart: () => void;
  theme: MD3Theme;
  showTotalDuration?: boolean;
}

// Android's native slider pads its track; pull it out so the track lines up with the text.
const SLIDER_INSET = Platform.OS === 'android' ? 15 : 0;

const baseStyles = StyleSheet.create({
  slider: {
    height: 28,
    marginHorizontal: -SLIDER_INSET,
  },
  container: {
    paddingHorizontal: 22,
    paddingTop: 6,
    paddingBottom: 2,
  },
  labels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  text: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
});

const SeekBar = ({
  trackLength,
  currentPosition,
  onSeek,
  onSlidingStart,
  theme,
  showTotalDuration = false,
}: Props) => {
  const safePosition = Number.isFinite(currentPosition) && currentPosition >= 0 ? currentPosition : 0;
  const safeLength = Number.isFinite(trackLength) && trackLength >= 0 ? trackLength : 0;
  const elapsed = minutesAndSeconds(safePosition);
  const remaining = minutesAndSeconds(Math.max(0, safeLength - safePosition));
  const styles = {
    ...baseStyles,
    text: { ...baseStyles.text, color: theme.colors.onSurfaceVariant },
  };
  const rightLabel = showTotalDuration
    ? (safeLength > 0 ? formatDuration(safeLength) : '')
    : (safeLength > 1 ? '-' + remaining[0] + ':' + remaining[1] : '');
  const rightA11y = showTotalDuration
    ? (safeLength > 0 ? `Durata totale ${formatDuration(safeLength)}` : '')
    : (safeLength > 1 ? `Tempo rimanente ${remaining[0]} minuti ${remaining[1]} secondi` : '');

  return (
    <View style={styles.container}>
      <Slider
        maximumValue={Math.max(safeLength, 1, safePosition + 1)}
        onSlidingStart={onSlidingStart}
        onSlidingComplete={onSeek}
        value={safePosition}
        style={styles.slider}
        minimumTrackTintColor={theme.colors.primary}
        maximumTrackTintColor={theme.colors.surfaceVariant}
        thumbTintColor={theme.colors.primary}
        accessibilityLabel="Posizione brano"
      />
      <View style={styles.labels}>
        <Text style={styles.text} accessibilityLabel={`Tempo trascorso ${elapsed[0]} minuti ${elapsed[1]} secondi`}>
          {showTotalDuration ? formatDuration(safePosition) : elapsed[0] + ':' + elapsed[1]}
        </Text>
        <Text style={styles.text} accessibilityLabel={rightA11y}>
          {rightLabel}
        </Text>
      </View>
    </View>
  );
};

export default SeekBar;
