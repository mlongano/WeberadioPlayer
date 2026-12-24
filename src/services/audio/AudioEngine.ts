export interface AudioSource {
  id: string;
  url: string;
  title: string;
  artist: string;
  artwork?: string;
  type: 'radio' | 'podcast' | 'episode';
  metadata?: Record<string, string>;
  isLiveStream?: boolean;
}

export interface AudioLockScreenMetadata {
  title: string;
  artist?: string;
  albumTitle?: string;
  artworkUrl?: string;
}

export interface AudioLockScreenControls {
  showSeekForward?: boolean;
  showSeekBackward?: boolean;
}

export interface AudioEngineStatus {
  isPlaying: boolean;
  isBuffering: boolean;
  isLoaded: boolean;
  currentTime: number;
  duration: number;
  didJustFinish: boolean;
}

/**
 * Pluggable playback engine interface decoupling AudioManager from the underlying
 * native audio implementation (currently expo-audio, future custom Swift/Kotlin CarPlay/Android Auto module).
 */
export interface AudioEngine {
  initialize(): Promise<void>;
  loadAndPlay(
    source: AudioSource,
    metadata: AudioLockScreenMetadata,
    controls?: AudioLockScreenControls,
    initialVolume?: number
  ): Promise<void>;
  resume(metadata?: AudioLockScreenMetadata, controls?: AudioLockScreenControls): Promise<void>;
  pause(): Promise<void>;
  stop(clearLockScreen?: boolean): Promise<void>;
  /**
   * Keep `source` playing silently so a following `loadAndPlay` of the same URL starts with no
   * gap. Pass null to drop it. Called repeatedly, so it must be cheap when nothing changes.
   */
  setStandby?(source: AudioSource | null): void;
  seekTo(seconds: number): Promise<void>;
  setVolume(volume: number): Promise<void>;
  updateNowPlaying(metadata: AudioLockScreenMetadata): void;
  subscribeStatus(listener: (status: AudioEngineStatus) => void): () => void;
  supportsNativeTimedMetadata?(): boolean;
  subscribeTimedMetadata?(listener: (rawTitle: string) => void): () => void;
  subscribeExternalPlayback?(listener: () => void): () => void;
  shouldClearLockScreenOnExternalYield?(): boolean;
  dispose(): void;
}
