import { requireNativeView } from 'expo';
import React from 'react';
import type { ColorValue, ViewProps } from 'react-native';

type Props = ViewProps & { trackColor: ColorValue; remainingTrackColor: ColorValue };

let NativeSlider: React.ComponentType<Props> | undefined;

/** Apple's volume slider. Render it only when the native module is there (see useSystemVolume). */
export default function AppleVolumeSlider(props: Props) {
  NativeSlider ??= requireNativeView<Props>('WeBeAudioBridge');
  return <NativeSlider {...props} />;
}
