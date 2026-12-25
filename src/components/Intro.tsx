import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo, Animated, Easing, Image, Pressable, StyleSheet, View, useWindowDimensions,
} from 'react-native';

import { useAppTheme } from '@/src/theme/themes';
import Snowfall from './Snowfall';

const NAVY = '#28334f';
const BLUE = '#9cc2e8';
const DURATION = 3200;
const REDUCED_DURATION = 900;

const PALETTES = {
  default: ['#ff7a6b', '#ffc857', '#5fd3bc', '#b18cff', '#4ea3ff'],
  snow: ['#e5484d', '#f2c35b', '#a8d5b0', '#f2c35b', '#e5484d'],
};

// Positions in logo.png, as cut by scripts/make-brand-assets.py. The logo is centred on its artwork.
const CENTER = { x: 384, y: 335 };
const ART_WIDTH = 648;
const ARCH = { left: 60, top: 131, width: ART_WIDTH, height: 409, source: require('../../app/assets/splash/arch.png') };
const WEBE = { left: 236, top: 296, width: 296, height: 88, source: require('../../app/assets/splash/webe.png') };
const LETTERS = [
  { left: 212, width: 70, source: require('../../app/assets/splash/r.png') },
  { left: 291, width: 67, source: require('../../app/assets/splash/a.png') },
  { left: 373, width: 67, source: require('../../app/assets/splash/d.png') },
  { left: 453, width: 21, source: require('../../app/assets/splash/i.png') },
  { left: 487, width: 69, source: require('../../app/assets/splash/o.png') },
].map((letter) => ({ ...letter, top: 401, height: 139 }));

// Same bars as splash/bars.png, shown by the system at 120 points: the intro starts from there.
const BAR_UNIT = 1.2;
const BAR = { width: 8 * BAR_UNIT, gap: 18 * BAR_UNIT, heights: [28, 58, 86, 58, 28].map((h) => h * BAR_UNIT) };
const DANCE = [[1, 1.9, 0.8, 2.3, 1.1], [1, 0.6, 1.4, 0.75, 1.3], [1, 0.7, 1.1, 0.5, 1]];

interface Props {
  /** The first frame is on screen: the system splash can go. */
  onReady: () => void;
  onEnd: () => void;
}

/** The bars of the app become the letters of RADIO, under the headphones of the logo. */
export default function Intro({ onReady, onEnd }: Props) {
  const { width, height } = useWindowDimensions();
  const theme = useAppTheme();
  const time = useRef(new Animated.Value(0)).current;
  const exit = useRef(new Animated.Value(0)).current;
  const leaving = useRef(false);
  const [reduced, setReduced] = useState(false);

  const isSnow = theme.decoration === 'snow';
  const palette = isSnow ? PALETTES.snow : PALETTES.default;
  const scale = Math.min(width * 0.8, height * 0.6, 380) / ART_WIDTH;

  const leave = useCallback(() => {
    if (leaving.current) return;
    leaving.current = true;
    Animated.timing(exit, {
      toValue: 1, duration: 420, easing: Easing.in(Easing.quad), useNativeDriver: true,
    }).start(onEnd);
  }, [exit, onEnd]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().catch(() => false).then((isReduced) => {
      if (!mounted) return;
      setReduced(isReduced);
      if (isReduced) {
        time.setValue(1);
        timer = setTimeout(leave, REDUCED_DURATION);
        return;
      }
      Animated.timing(time, {
        toValue: 1, duration: DURATION, easing: Easing.linear, useNativeDriver: true,
      }).start(({ finished }) => { if (finished) leave(); });
    });
    return () => {
      mounted = false;
      clearTimeout(timer);
      time.stopAnimation();
    };
  }, [leave, time]);

  /** Moves from one value to another between two moments of the intro (0 to 1). */
  const between = (start: number, end: number, from: number, to: number, easing = Easing.out(Easing.cubic)) => {
    const steps = 8;
    return time.interpolate({
      inputRange: [0, ...Array.from({ length: steps + 1 }, (_, i) => start + ((end - start) * i) / steps), 1.001],
      outputRange: [from, ...Array.from({ length: steps + 1 }, (_, i) => from + (to - from) * easing(i / steps)), to],
    });
  };

  const place = (box: { left: number; top: number; width: number; height: number }) => ({
    position: 'absolute' as const,
    left: width / 2 + (box.left - CENTER.x) * scale,
    top: height / 2 + (box.top - CENTER.y) * scale,
    width: box.width * scale,
    height: box.height * scale,
  });

  // Each half of the headphones appears from the middle outwards, behind a sliding window.
  const half = (ARCH.width / 2) * scale;
  const arch = [1, -1].map((side) => (
    <Animated.View key={side} style={[place({ ...ARCH, left: side > 0 ? ARCH.left : CENTER.x, width: ARCH.width / 2 }), {
      overflow: 'hidden', transform: [{ translateX: between(0.3, 0.62, side * half, 0, Easing.inOut(Easing.cubic)) }],
    }]}>
      <Animated.View style={{
        width: half, height: ARCH.height * scale, overflow: 'hidden',
        transform: [{ translateX: between(0.3, 0.62, -side * half, 0, Easing.inOut(Easing.cubic)) }],
      }}>
        <Image source={ARCH.source} fadeDuration={0} style={{
          width: half * 2, height: ARCH.height * scale, marginLeft: side > 0 ? 0 : -half,
        }} />
      </Animated.View>
    </Animated.View>
  ));

  const letters = LETTERS.map((letter, i) => {
    const start = 0.4 + i * 0.035;
    const end = start + 0.12;
    const barHeight = BAR.heights[i];
    const barX = (i - 2) * BAR.gap;
    const letterX = (letter.left + letter.width / 2 - CENTER.x) * scale;
    const letterY = (letter.top + letter.height / 2 - CENTER.y) * scale;
    const dance = DANCE[Math.min(i, 4 - i)];
    const bar = {
      position: 'absolute' as const, left: width / 2 - BAR.width / 2, top: height / 2 - barHeight / 2,
      width: BAR.width, height: barHeight, borderRadius: BAR.width / 2,
    };
    const move = [
      { translateX: between(start, end, barX, letterX) },
      { translateY: between(start, end, 0, letterY) },
      { scaleY: time.interpolate({
        inputRange: [0, 0.09, 0.18, 0.27, 0.36, end, 1.001],
        outputRange: [...dance, (letter.height * scale) / barHeight, (letter.height * scale) / barHeight],
      }) },
    ];
    return (
      <React.Fragment key={i}>
        <Animated.View style={[bar, { backgroundColor: BLUE, opacity: between(end - 0.03, end + 0.03, 1, 0), transform: move }]} />
        <Animated.View style={[bar, {
          backgroundColor: palette[i], transform: move,
          opacity: time.interpolate({ inputRange: [0, 0.14, start, end, 1.001], outputRange: [0, 1, 1, 0, 0] }),
        }]} />
        <Animated.Image source={letter.source} fadeDuration={0} style={[place(letter), {
          opacity: between(end - 0.04, end + 0.02, 0, 1),
          transform: [{ scaleX: between(end - 0.04, end + 0.1, 0.2, 1, Easing.out(Easing.back(2))) }],
        }]} />
      </React.Fragment>
    );
  });

  const ringSize = 120;
  const rings = palette.slice(0, 4).map((color, i) => {
    const start = 0.12 + i * 0.13;
    return (
      <Animated.View key={i} style={{
        position: 'absolute', left: (width - ringSize) / 2, top: (height - ringSize) / 2,
        width: ringSize, height: ringSize, borderRadius: ringSize / 2, borderWidth: 1.5, borderColor: color,
        opacity: time.interpolate({ inputRange: [0, start, start + 0.06, start + 0.42, 1.001], outputRange: [0, 0, 0.7, 0, 0] }),
        transform: [{ scale: between(start, start + 0.42, 0.5, Math.max(width, height) / ringSize) }],
      }} />
    );
  });

  const glowSize = Math.max(width, height) * 1.1;
  const glows = [
    { color: palette[3], left: -0.55, top: -0.45, x: 0.35, y: 0.12 },
    { color: palette[0], left: 0.5, top: 0.45, x: -0.3, y: -0.14 },
    { color: palette[4], left: 0.35, top: -0.4, x: -0.15, y: 0.25 },
  ].map(({ color, left, top, x, y }, i) => (
    <Animated.View key={i} style={{
      position: 'absolute', width: glowSize, height: glowSize,
      left: (width - glowSize) / 2 + left * width, top: (height - glowSize) / 2 + top * height,
      backgroundImage: `radial-gradient(circle, ${color}66 0%, ${color}00 60%)`,
      opacity: between(0.02, 0.35, 0, 1),
      transform: [{ translateX: between(0, 1, 0, x * width, Easing.linear) }, { translateY: between(0, 1, 0, y * height, Easing.linear) }],
    }} />
  ));

  return (
    <Animated.View
      style={[styles.screen, { opacity: exit.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }]}
      onLayout={onReady}
    >
      <StatusBar style="light" />
      {glows}
      {rings}
      {isSnow && !reduced ? <Snowfall /> : null}
      <Animated.View style={[StyleSheet.absoluteFill, {
        transform: [{ scale: exit.interpolate({ inputRange: [0, 1], outputRange: [1, 1.18] }) }],
      }]}>
        {arch}
        {letters}
        <Animated.Image source={WEBE.source} fadeDuration={0} style={[place(WEBE), {
          opacity: between(0.62, 0.68, 0, 1),
          transform: [
            { translateY: between(0.62, 0.76, -40 * scale, 0, Easing.out(Easing.back(2.5))) },
            { scale: between(0.62, 0.76, 0.7, 1, Easing.out(Easing.back(2.5))) },
          ],
        }]} />
      </Animated.View>
      <Pressable style={StyleSheet.absoluteFill} onPress={leave} accessibilityLabel="WeBe Radio" accessibilityHint="Tocca per entrare" />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFill, backgroundColor: NAVY, overflow: 'hidden' },
});
