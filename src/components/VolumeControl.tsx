import Slider from '@react-native-community/slider';
import React, { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import Icon from '@expo/vector-icons/MaterialIcons';

interface Props {
  volume: number;
  setVolume: (volume: number) => void;
  /** Mute of the device, when it has one. Returns the resulting volume. */
  setMuted?: (muted: boolean) => number | null;
}

export const getVolumeIcon = (volume: number) =>
  !volume ? 'volume-off' : volume < 0.5 ? 'volume-down' : 'volume-up';

export default function VolumeControl({ volume, setVolume, setMuted }: Props) {
  const { colors } = useTheme();
  const lastAudible = useRef(0.5);
  useEffect(() => {
    if (volume > 0) lastAudible.current = volume;
  }, [volume]);

  const toggleMute = () => {
    const muting = volume > 0;
    const result = setMuted?.(muting) ?? null;
    if (muting && result !== 0) setVolume(0);
    // Still silent when the slider had been dragged down to zero.
    if (!muting && !result) setVolume(lastAudible.current);
  };

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={volume ? 'Silenzia' : 'Riattiva audio'}
        onPress={toggleMute}
        style={styles.mute}
      >
        <Icon name={getVolumeIcon(volume)}
          color={colors.onSurfaceVariant} size={24} />
      </Pressable>
      <Slider
        maximumValue={1}
        step={0.01}
        onValueChange={setVolume}
        value={volume}
        style={styles.slider}
        minimumTrackTintColor={colors.primary}
        maximumTrackTintColor={colors.outlineVariant}
        thumbTintColor={colors.primary}
        accessibilityLabel="Volume"
      />
      <Text style={[styles.percent, { color: colors.onSurfaceVariant }]}>{Math.round(volume * 100)}%</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', marginLeft: 10, marginRight: 22, marginVertical: 6 },
  mute: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  slider: { flex: 1, height: 48 },
  percent: { minWidth: 44, textAlign: 'right', fontVariant: ['tabular-nums'], fontSize: 13 },
});
