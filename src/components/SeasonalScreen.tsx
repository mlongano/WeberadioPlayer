import React from 'react';
import { View } from 'react-native';
import { useIsFocused } from 'expo-router';

import { useReduceMotion } from '@/src/hooks/useReduceMotion';
import { useAppTheme } from '@/src/theme/themes';
import Snowfall from './Snowfall';

/** Draws the theme decoration over a tab. It goes in front because cards would hide it, and never takes touches. */
export default function SeasonalScreen({ children }: { children: React.ReactNode }) {
  const theme = useAppTheme();
  const focused = useIsFocused();
  const reduceMotion = useReduceMotion();

  return (
    <View style={{ flex: 1 }}>
      {children}
      {theme.decoration === 'snow' && focused && !reduceMotion ? <Snowfall /> : null}
    </View>
  );
}
