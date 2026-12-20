import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';

// A single native animation drives all five bars, with different phases.
export default function Header({ animate }: { animate: boolean }) {
  const { colors } = useTheme();
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!animate) return;
    const loop = Animated.loop(Animated.timing(phase, {
      toValue: 1, duration: 1250, useNativeDriver: true, isInteraction: false,
    }));
    loop.start();
    return () => {
      loop.stop();
      phase.setValue(0);
    };
  }, [animate, phase]);

  return (
    <View style={styles.row} accessible accessibilityRole="header" accessibilityLabel="WeBe Radio">
      {[8, 17, 25, 16, 9].map((height, i) => (
        <Animated.View key={i} style={{
          height, width: 3, borderRadius: 2, backgroundColor: colors.primary,
          transform: [{ scaleY: phase.interpolate({
            inputRange: [0, 0.25, 0.5, 0.75, 1],
            outputRange: i % 2 ? [1, 0.55, 1.3, 0.7, 1] : [1, 1.1, 0.45, 0.95, 1],
          }) }],
        }} />
      ))}
      <Text style={styles.title}>WeBe Radio</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  title: { marginLeft: 7, fontSize: 21, fontWeight: '800', letterSpacing: -0.7 },
});
