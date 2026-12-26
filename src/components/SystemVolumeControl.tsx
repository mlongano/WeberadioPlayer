import Icon from '@expo/vector-icons/MaterialIcons';
import React, { useEffect, useRef } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';

import { useSystemVolume } from '@/src/hooks/useSystemVolume';
import AppleVolumeSlider from './AppleVolumeSlider';
import VolumeControl, { getVolumeIcon, styles } from './VolumeControl';

interface Props {
  /** Volume of the player alone: mutes on iOS, and replaces the device volume where it is not available. */
  playerVolume: number;
  setPlayerVolume: (volume: number) => void;
}

/** Volume of the device: the same one the side buttons change. */
export default function SystemVolumeControl({ playerVolume, setPlayerVolume }: Props) {
  const { colors } = useTheme();
  const [volume, setVolume, setMuted] = useSystemVolume();
  const muted = playerVolume === 0;
  const previousVolume = useRef(volume);

  // Turning the volume up while muted means "I want to hear": without this the app would stay silent.
  useEffect(() => {
    const raised = volume !== null && previousVolume.current !== null && volume > previousVolume.current;
    previousVolume.current = volume;
    if (Platform.OS === 'ios' && raised && muted) setPlayerVolume(1);
  }, [volume, muted, setPlayerVolume]);

  if (volume === null) return <VolumeControl volume={playerVolume} setVolume={setPlayerVolume} />;
  if (Platform.OS !== 'ios') return <VolumeControl volume={volume} setVolume={setVolume} setMuted={setMuted} />;

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={muted ? 'Riattiva audio' : 'Silenzia'}
        onPress={() => setPlayerVolume(muted ? 1 : 0)}
        style={styles.mute}
      >
        <Icon
          name={getVolumeIcon(muted ? 0 : volume)}
          color={muted ? colors.primary : colors.onSurfaceVariant}
          size={24}
        />
      </Pressable>
      <AppleVolumeSlider
        style={styles.slider}
        trackColor={colors.primary}
        remainingTrackColor={colors.outlineVariant}
      />
      <Text style={[styles.percent, { color: colors.onSurfaceVariant }]}>
        {muted ? 'Muto' : `${Math.round(volume * 100)}%`}
      </Text>
    </View>
  );
}
