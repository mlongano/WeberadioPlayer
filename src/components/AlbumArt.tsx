import React, { memo, useEffect, useRef, useState } from 'react';
import { Animated, Image, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useTheme } from 'react-native-paper';

interface Props {
  url: string;
  reduceMotion: boolean;
}

const fallback = require('../../app/assets/logo.png');

function ArtworkLayer({ url, reduceMotion, onReady }: Props & { onReady?: () => void }) {
  const { colors } = useTheme();
  const [failed, setFailed] = useState(!url);
  const opacity = useRef(new Animated.Value(onReady && !reduceMotion ? 0 : 1)).current;
  useEffect(() => () => opacity.stopAnimation(), [opacity]);
  const source = failed ? fallback : { uri: url };
  return (
    <Animated.View style={[styles.layer, { opacity }]} pointerEvents="none">
      <Image source={source} blurRadius={24} style={styles.glow} fadeDuration={0} />
      <View pointerEvents="none" style={[styles.fade, {
        backgroundImage: `linear-gradient(to bottom, ${colors.background}, transparent 18%, transparent 76%, ${colors.background})`,
      }]} />
      <Image
        source={source}
        style={styles.image}
        fadeDuration={0}
        onError={() => setFailed(true)}
        onLoad={() => {
          if (!onReady) return;
          Animated.timing(opacity, {
            toValue: 1, duration: reduceMotion ? 0 : 360, useNativeDriver: true,
          }).start(({ finished }) => { if (finished) onReady(); });
        }}
      />
    </Animated.View>
  );
}

export default memo(function AlbumArt({ url, reduceMotion }: Props) {
  const { width, height } = useWindowDimensions();
  const { colors } = useTheme();
  const size = Math.round(Math.min(width * 0.76, height * 0.35, 360));
  const [previous, setPrevious] = useState(url);
  return (
    <View style={[styles.stage, { height: size + 42 }]} accessible accessibilityRole="image" accessibilityLabel="Copertina">
      <View style={[styles.frame, { width: size, height: size, backgroundColor: colors.surfaceVariant }]}>
        {previous !== url && <ArtworkLayer key={previous} url={previous} reduceMotion={reduceMotion} />}
        <ArtworkLayer key={url} url={url} reduceMotion={reduceMotion}
          onReady={previous === url ? undefined : () => setPrevious(url)} />
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  stage: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  frame: { borderRadius: 16, boxShadow: '0px 8px 18px rgba(0,0,0,0.16)' },
  layer: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  fade: { position: 'absolute', width: '250%', top: -21, bottom: -21 },
  glow: { position: 'absolute', width: '50%', height: '50%', transform: [{ scale: 4 }], opacity: 0.2 },
  image: { width: '100%', height: '100%', borderRadius: 16, resizeMode: 'cover' },
});
