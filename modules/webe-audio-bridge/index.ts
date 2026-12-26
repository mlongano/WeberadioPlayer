import { requireOptionalNativeModule } from 'expo-modules-core';

export interface TimedMetadataEvent {
  rawTitle: string;
  source: string;
  timestamp: number;
}

export interface CarPlayPlaybackEvent {
  kind: 'radio' | 'episode';
  title?: string;
  artist?: string;
  slug?: string;
}

type BridgeEvents = {
  onSystemVolumeChange: (event: { volume: number }) => void;
  onTimedMetadata: (event: TimedMetadataEvent) => void;
  onCarPlayPlaybackStarted: (event: CarPlayPlaybackEvent) => void;
};

interface NativeWeBeAudioBridge {
  registerAppPlayer?(player: unknown): boolean;
  attachLiveMetadata(player: unknown): boolean;
  detachLiveMetadata(): void;
  notifyAppPlaybackStarted(): void;
  updateCarPlayLiveMetadata(title: string, artist: string, artworkUrl: string | null): void;
  getSystemVolume?(): number | null;
  /** Android only: Apple does not let apps set the volume. */
  setSystemVolume?(volume: number): void;
  /** Android only. Returns the resulting volume. */
  setSystemMuted?(muted: boolean): number | null;
  addListener<K extends keyof BridgeEvents>(
    eventName: K,
    listener: BridgeEvents[K]
  ): { remove: () => void };
}

function getNativeBridge(): NativeWeBeAudioBridge | null {
  try {
    return requireOptionalNativeModule<NativeWeBeAudioBridge>('WeBeAudioBridge');
  } catch {
    return null;
  }
}

const noopSubscription = { remove: () => {} };

export const WeBeAudioBridge = {
  isAvailable(): boolean {
    return getNativeBridge() !== null;
  },

  registerAppPlayer(player: unknown): boolean {
    const bridge = getNativeBridge();
    if (!bridge || !player || typeof bridge.registerAppPlayer !== 'function') return false;
    try {
      return Boolean(bridge.registerAppPlayer(player));
    } catch {
      return false;
    }
  },

  attachLiveMetadata(player: unknown): boolean {
    const bridge = getNativeBridge();
    if (!bridge || !player) return false;
    try {
      return Boolean(bridge.attachLiveMetadata(player));
    } catch {
      return false;
    }
  },

  detachLiveMetadata(): void {
    const bridge = getNativeBridge();
    if (!bridge) return;
    try {
      bridge.detachLiveMetadata();
    } catch {
      // Ignore cleanup errors when native module or player is already released.
    }
  },

  notifyAppPlaybackStarted(): void {
    const bridge = getNativeBridge();
    if (!bridge) return;
    try {
      bridge.notifyAppPlaybackStarted();
    } catch {
      // Ignore when native module is unavailable.
    }
  },

  updateCarPlayLiveMetadata(title: string, artist: string, artworkUrl?: string | null): void {
    const bridge = getNativeBridge();
    if (!bridge) return;
    try {
      bridge.updateCarPlayLiveMetadata(title, artist, artworkUrl ?? null);
    } catch {
      // Ignore when native module is unavailable.
    }
  },

  addTimedMetadataListener(listener: (event: TimedMetadataEvent) => void): { remove: () => void } {
    const bridge = getNativeBridge();
    if (!bridge) return noopSubscription;
    try {
      return bridge.addListener('onTimedMetadata', listener);
    } catch {
      return noopSubscription;
    }
  },

  /** Media volume of the device from 0 to 1, or null when it is not available. */
  getSystemVolume(): number | null {
    try {
      return getNativeBridge()?.getSystemVolume?.() ?? null;
    } catch {
      return null;
    }
  },

  setSystemVolume(volume: number): void {
    try {
      getNativeBridge()?.setSystemVolume?.(volume);
    } catch {
      // The device refused the change: the listener keeps the real value.
    }
  },

  /** Returns the resulting volume, 0 while muted. */
  setSystemMuted(muted: boolean): number | null {
    try {
      return getNativeBridge()?.setSystemMuted?.(muted) ?? null;
    } catch {
      return null;
    }
  },

  addSystemVolumeListener(listener: (volume: number) => void): { remove: () => void } {
    const bridge = getNativeBridge();
    if (typeof bridge?.getSystemVolume !== 'function') return noopSubscription;
    try {
      return bridge.addListener('onSystemVolumeChange', ({ volume }) => listener(volume));
    } catch {
      return noopSubscription;
    }
  },

  addCarPlayPlaybackListener(
    listener: (event: CarPlayPlaybackEvent) => void
  ): { remove: () => void } {
    const bridge = getNativeBridge();
    if (!bridge) return noopSubscription;
    try {
      return bridge.addListener('onCarPlayPlaybackStarted', listener);
    } catch {
      return noopSubscription;
    }
  },
};
