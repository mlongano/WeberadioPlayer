import Icon from '@expo/vector-icons/MaterialIcons';
import React from 'react';
import { Platform, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';

import { useSystemVolume } from '@/src/hooks/useSystemVolume';
import AppleVolumeSlider from './AppleVolumeSlider';
import VolumeControl, { getVolumeIcon, styles } from './VolumeControl';

interface Props {
  /** Volume of the player alone, used where the device volume is not available. */
  playerVolume: number;
  setPlayerVolume: (volume: number) => void;
}

/** Volume of the device: the same one the side buttons change. */
export default function SystemVolumeControl({ playerVolume, setPlayerVolume }: Props) {
  const { colors } = useTheme();
  const [volume, setVolume] = useSystemVolume();

  if (volume === null) return <VolumeControl volume={playerVolume} setVolume={setPlayerVolume} />;
  if (Platform.OS !== 'ios') return <VolumeControl volume={volume} setVolume={setVolume} />;

  return (
    <View style={styles.row}>
      <View style={styles.mute}>
        <Icon name={getVolumeIcon(volume)} color={colors.onSurfaceVariant} size={24} />
      </View>
      <AppleVolumeSlider
        style={styles.slider}
        trackColor={colors.primary}
        remainingTrackColor={colors.outlineVariant}
      />
      <Text style={[styles.percent, { color: colors.onSurfaceVariant }]}>{Math.round(volume * 100)}%</Text>
    </View>
  );
}
