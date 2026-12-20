import React, { useRef } from 'react';
import { ActivityIndicator, Animated, Pressable, StyleSheet } from 'react-native';
import Icon from '@expo/vector-icons/MaterialIcons';
import { useTheme } from 'react-native-paper';

interface Props {
  isPlaying: boolean;
  isBuffering: boolean;
  reduceMotion: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
}

export default function Controls({ isPlaying, isBuffering, reduceMotion, onPress, accessibilityLabel }: Props) {
  const { colors } = useTheme();
  const scale = useRef(new Animated.Value(1)).current;
  const resize = (toValue: number) => {
    if (reduceMotion) return;
    Animated.spring(scale, { toValue, useNativeDriver: true, speed: 35, bounciness: 4 }).start();
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? (isBuffering ? 'Connessione in corso, tocca per fermare' : isPlaying ? 'Pausa' : 'Riproduci')}
      accessibilityState={{ busy: isBuffering }}
      onPress={onPress}
      onPressIn={() => resize(0.92)}
      onPressOut={() => resize(1)}
    >
      <Animated.View style={[styles.button, {
        backgroundColor: colors.primary, transform: [{ scale: reduceMotion ? 1 : scale }],
      }]}>
        {isBuffering
          ? <ActivityIndicator color={colors.onPrimary} />
          : <Icon name={isPlaying ? 'pause' : 'play-arrow'} size={40} color={colors.onPrimary} />}
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { height: 68, width: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center' },
});
