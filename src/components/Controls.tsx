import React from 'react';
import Icon from '@expo/vector-icons/MaterialIcons';

import {
  ActivityIndicator,
  View,
  StyleSheet,
  TouchableOpacity,
} from 'react-native';
import { MD3Theme } from 'react-native-paper';

interface Props {
  isPlaying: boolean;
  isBuffering?: boolean;
  onPressPlay: () => void;
  onPressPause: () => void;
  theme?: MD3Theme;
}

const baseStyles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 4,
    marginBottom: 10,
  },
  playButton: {
    height: 64,
    width: 64,
    borderWidth: 1,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryControl: {
    height: 18,
    width: 18,
  },
  off: {
    opacity: 0.30,
  },
});

const Controls: React.FC<Props> = ({
  isPlaying,
  isBuffering = false,
  onPressPlay,
  onPressPause,
  theme,
}) => {
  const accentColor = theme ? theme.colors.primary : 'rgb(253 224 71)';
  const styles = {
    ...baseStyles,
    playButton: {
      ...baseStyles.playButton,
      borderColor: accentColor,
    },
  };

  if (isPlaying && isBuffering) {
    return (
      <View style={styles.container}>
        <TouchableOpacity
          onPress={onPressPause}
          accessibilityRole="button"
          accessibilityLabel="Connessione in corso, tocca per fermare"
          accessibilityState={{ selected: true, busy: true }}
        >
          <View style={styles.playButton}>
            <ActivityIndicator size="small" color={accentColor} />
          </View>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {!isPlaying ? (
        <TouchableOpacity
          onPress={onPressPlay}
          accessibilityRole="button"
          accessibilityLabel="Riproduci"
          accessibilityState={{ selected: false }}
        >
          <View style={styles.playButton}>
            <Icon name={'play-arrow'} size={44} color={accentColor} />
          </View>
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          onPress={onPressPause}
          accessibilityRole="button"
          accessibilityLabel="Pausa"
          accessibilityState={{ selected: true }}
        >
          <View style={styles.playButton}>
            <Icon name={'pause'} size={44} color={accentColor} />
          </View>
        </TouchableOpacity>
      )}
    </View>
  );
};

export default Controls;
