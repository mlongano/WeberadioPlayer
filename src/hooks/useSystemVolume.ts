import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { WeBeAudioBridge } from '../../modules/webe-audio-bridge';

/** The phone has 15-30 steps: while the finger moves, their events would make the slider jump. */
const SETTLE_MS = 400;

/** Media volume of the device from 0 to 1, or null when the app cannot read it (web, Expo Go). */
export function useSystemVolume(): [
  number | null,
  (volume: number) => void,
  (muted: boolean) => number | null,
] {
  const [volume, setVolume] = useState(WeBeAudioBridge.getSystemVolume);
  const settling = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    const refresh = () => {
      if (!settling.current) setVolume(WeBeAudioBridge.getSystemVolume());
    };
    refresh();
    const volumeSubscription = WeBeAudioBridge.addSystemVolumeListener(refresh);
    const appSubscription = AppState.addEventListener('change', refresh);
    return () => {
      volumeSubscription.remove();
      appSubscription.remove();
      clearTimeout(settling.current);
      settling.current = undefined;
    };
  }, []);

  const change = useCallback((next: number) => {
    setVolume(next);
    WeBeAudioBridge.setSystemVolume(next);
    clearTimeout(settling.current);
    settling.current = setTimeout(() => {
      settling.current = undefined;
      setVolume(WeBeAudioBridge.getSystemVolume());
    }, SETTLE_MS);
  }, []);

  const setMuted = useCallback((muted: boolean) => {
    const result = WeBeAudioBridge.setSystemMuted(muted);
    if (result !== null) setVolume(result);
    return result;
  }, []);

  return [volume, change, setMuted];
}
