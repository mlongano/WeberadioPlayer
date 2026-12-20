import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MD3Theme } from 'react-native-paper';
import { formatDuration } from '../utils/helpers';

interface LiveProgressBarProps {
  startedAt?: number;
  durationSec?: number;
  isPlaying: boolean;
  isBuffering: boolean;
  theme: MD3Theme;
}

const LiveProgressBar: React.FC<LiveProgressBarProps> = ({
  startedAt,
  durationSec,
  isPlaying,
  isBuffering,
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
          paddingHorizontal: 22,
          paddingTop: 10,
          paddingBottom: 2,
        },
        labelsRow: {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginTop: 6,
        },
        timeText: {
          fontSize: 12,
          color: theme.colors.onSurfaceVariant,
          fontVariant: ['tabular-nums'],
        },
        liveLabel: {
          fontSize: 11,
          fontWeight: '700',
          flexShrink: 1,
          textAlign: 'center',
          color: isPlaying ? theme.colors.primary : theme.colors.onSurfaceVariant,
        },
        track: {
          height: 3,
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

  const status = isBuffering ? 'Connessione…' : isPlaying ? 'In ascolto' : 'Ascolta la diretta';
  if (!startedAt || !durationSec || durationSec <= 0) {
    return (
      <View style={styles.container} accessible accessibilityLabel={status + ', tempi del brano non disponibili'}>
        <View style={styles.track} />
        <View style={styles.labelsRow}>
          <Text style={styles.timeText}>--:--</Text>
          <Text style={styles.liveLabel}>{status}</Text>
          <Text style={styles.timeText}>--:--</Text>
        </View>
      </View>
    );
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
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${progressPct}%` }]} />
      </View>
      <View style={styles.labelsRow}>
        <Text style={styles.timeText}>{formatDuration(elapsed)}</Text>
        <Text style={styles.liveLabel}>{status}</Text>
        <Text style={styles.timeText}>{formatDuration(durationSec)}</Text>
      </View>
    </View>
  );
};

export default LiveProgressBar;
