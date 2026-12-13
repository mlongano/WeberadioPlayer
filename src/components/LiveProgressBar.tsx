import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MD3Theme } from 'react-native-paper';
import { formatDuration } from '../utils/helpers';

interface LiveProgressBarProps {
  startedAt?: number;
  durationSec?: number;
  isPlaying: boolean;
  theme: MD3Theme;
}

const LiveProgressBar: React.FC<LiveProgressBarProps> = ({
  startedAt,
  durationSec,
  isPlaying,
  theme,
}) => {
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    if (!startedAt || !durationSec || durationSec <= 0) {
      return undefined;
    }
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [startedAt, durationSec]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          paddingHorizontal: 16,
          paddingTop: 10,
          paddingBottom: 2,
        },
        labelsRow: {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 6,
        },
        timeText: {
          fontSize: 12,
          color: theme.colors.onSurfaceVariant,
          fontVariant: ['tabular-nums'],
        },
        liveLabel: {
          fontSize: 11,
          fontWeight: '700',
          letterSpacing: 0.6,
          color: isPlaying ? theme.colors.primary : theme.colors.onSurfaceVariant,
        },
        track: {
          height: 4,
          borderRadius: 2,
          backgroundColor: theme.colors.surfaceVariant,
          overflow: 'hidden',
        },
        fill: {
          height: '100%',
          borderRadius: 2,
          backgroundColor: theme.colors.primary,
        },
      }),
    [theme, isPlaying],
  );

  if (!startedAt || !durationSec || durationSec <= 0) {
    return null;
  }

  const elapsed = Math.max(
    0,
    Math.min(durationSec, Math.floor((now - startedAt) / 1000)),
  );
  const progressPct = Math.round((elapsed / durationSec) * 1000) / 10;

  return (
    <View
      style={styles.container}
      accessible={true}
      accessibilityRole="progressbar"
      accessibilityLabel={`Avanzamento brano in diretta: ${formatDuration(elapsed)} su ${formatDuration(durationSec)}`}
      accessibilityValue={{ min: 0, max: durationSec, now: elapsed }}
    >
      <View style={styles.labelsRow}>
        <Text style={styles.timeText}>{formatDuration(elapsed)}</Text>
        <Text style={styles.liveLabel}>{isPlaying ? '● LIVE' : 'LIVE'}</Text>
        <Text style={styles.timeText}>{formatDuration(durationSec)}</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${progressPct}%` }]} />
      </View>
    </View>
  );
};

export default LiveProgressBar;
