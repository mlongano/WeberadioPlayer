import React, { memo, useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View, useWindowDimensions } from 'react-native';

// Two native animations drive every flake: a slow far layer and a faster near one.
const LAYERS = [
  { first: 0, count: 14, duration: 26000, size: 3, opacity: 0.35, sway: 8 },
  { first: 14, count: 9, duration: 17000, size: 5, opacity: 0.5, sway: 14 },
];

// Spreads the flakes evenly without looking like a grid.
const spread = (index: number, step: number) => (index * step) % 1;

function Layer({ first, count, duration, size, opacity, sway }: (typeof LAYERS)[number]) {
  const { width, height } = useWindowDimensions();
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(progress, {
      toValue: 1, duration, easing: Easing.linear, useNativeDriver: true, isInteraction: false,
    }));
    loop.start();
    return () => loop.stop();
  }, [duration, progress]);

  return Array.from({ length: count }, (_, i) => {
    // Each flake starts at its own height and wraps to the top once per loop.
    const start = 0.02 + spread(first + i, 0.618) * 0.96;
    const wrap = 1 - start;
    const top = -size;
    const at = (fraction: number) => top + fraction * (height + size);
    const side = i % 2 ? sway : -sway;
    return (
      <Animated.View key={i} style={{
        position: 'absolute', left: spread(first + i + 1, 0.7549) * width,
        width: size, height: size, borderRadius: size / 2, backgroundColor: '#fff', opacity,
        transform: [
          { translateY: progress.interpolate({
            inputRange: [0, wrap, wrap + 0.0001, 1],
            outputRange: [at(start), at(1), at(0), at(start)],
          }) },
          { translateX: progress.interpolate({
            inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: [0, side, 0, -side, 0],
          }) },
        ],
      }} />
    );
  });
}

export default memo(function Snowfall() {
  return (
    <View style={styles.sky} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {LAYERS.map((layer) => <Layer key={layer.duration} {...layer} />)}
    </View>
  );
});

const styles = StyleSheet.create({
  sky: { ...StyleSheet.absoluteFill, overflow: 'hidden' },
});
