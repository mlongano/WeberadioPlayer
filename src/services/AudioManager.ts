import {
  AudioEngine,
  AudioEngineStatus,
  AudioLockScreenControls,
  AudioLockScreenMetadata,
  AudioSource,
} from './audio/AudioEngine';
import {
  icecastMetadataService,
  isDefaultCoverUrl,
  SongMetadata,
} from './IcecastMetadataService';

export type {
  AudioEngine,
  AudioEngineStatus,
  AudioLockScreenControls,
  AudioLockScreenMetadata,
  AudioSource,
} from './audio/AudioEngine';

export interface AudioState {
  isPlaying: boolean;
  currentSource: AudioSource | null;
  volume: number;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
}

export interface MetadataServiceAdapter {
  getLastMetadata(): SongMetadata | null;
  addListener(callback: (metadata: SongMetadata) => void): void;
  removeListener(callback: (metadata: SongMetadata) => void): void;
  startPolling(intervalMs?: number): void;
  stopPolling(): void;
}

export interface AudioManagerOptions {
  debounceMs?: number;
  reconnectBaseDelayMs?: number;
  maxReconnectAttempts?: number;
  stallTimeoutMs?: number;
}

const DEFAULT_DEBOUNCE_MS = 300;
const PENDING_PLAY_TIMEOUT_MS = 4000;
const DEFAULT_RECONNECT_BASE_DELAY_MS = 2000;
const DEFAULT_MAX_RECONNECT_ATTEMPTS = 3;
const DEFAULT_STALL_TIMEOUT_MS = 12000;

function isRadioSource(source: AudioSource | null): boolean {
  return Boolean(source && (source.type === 'radio' || source.isLiveStream));
}

function resolveRadioArtwork(
  metaCoverUrl?: string,
  fallbackArtwork?: string
): string | undefined {
  if (metaCoverUrl && !isDefaultCoverUrl(metaCoverUrl)) {
    return metaCoverUrl;
  }
  return fallbackArtwork || metaCoverUrl;
}

function buildPodcastMetadata(source: AudioSource): AudioLockScreenMetadata {
  return {
    title: source.title,
    artist: source.artist || 'WeBe Radio',
    albumTitle: source.metadata?.album || 'WeBe Radio',
    artworkUrl: source.artwork,
  };
}

export class AudioManager {
  private state: AudioState = {
    isPlaying: false,
    currentSource: null,
    volume: 0.5,
    isBuffering: false,
    currentTime: 0,
    duration: 0,
  };

  private listeners = new Set<() => void>();
  private engine: AudioEngine | null = null;
  private statusUnsubscribe: (() => void) | null = null;
  private metadataService: MetadataServiceAdapter;
  private debounceMs: number;
  private reconnectBaseDelayMs: number;
  private maxReconnectAttempts: number;
  private stallTimeoutMs: number;
  private lastActionTime = -Infinity;
  private loadedSourceId: string | null = null;
  private pendingPlay = false;
  private pendingPlayTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stallTimer: ReturnType<typeof setTimeout> | null = null;
  private radioFallbackArtwork: string | undefined = undefined;

  constructor(
    engine?: AudioEngine,
    metadataService: MetadataServiceAdapter = icecastMetadataService,
    options?: AudioManagerOptions
  ) {
    this.metadataService = metadataService;
    this.debounceMs = options?.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.reconnectBaseDelayMs =
      options?.reconnectBaseDelayMs ?? DEFAULT_RECONNECT_BASE_DELAY_MS;
    this.maxReconnectAttempts =
      options?.maxReconnectAttempts ?? DEFAULT_MAX_RECONNECT_ATTEMPTS;
    this.stallTimeoutMs = options?.stallTimeoutMs ?? DEFAULT_STALL_TIMEOUT_MS;

    if (engine) {
      this.attachEngine(engine);
    }
    this.metadataService.addListener(this.handleLiveMetadata);
  }

  private getEngine(): AudioEngine {
    if (!this.engine) {
      // Lazy-load ExpoAudioEngine so unit tests injecting a mock AudioEngine avoid loading native expo-audio.
      const { ExpoAudioEngine } =
        require('./audio/ExpoAudioEngine') as typeof import('./audio/ExpoAudioEngine');
      this.attachEngine(new ExpoAudioEngine());
    }
    return this.engine!;
  }

  private attachEngine(engine: AudioEngine): void {
    if (this.statusUnsubscribe) {
      this.statusUnsubscribe();
    }
    this.engine = engine;
    this.statusUnsubscribe = engine.subscribeStatus(this.handleEngineStatus);
  }

  // --- Store API (useSyncExternalStore) ---

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => {
    return this.state;
  };

  private emitChange() {
    this.listeners.forEach((listener) => listener());
  }

  private isDebounced(): boolean {
    if (this.debounceMs <= 0) return false;
    const now = Date.now();
    if (now - this.lastActionTime < this.debounceMs) return true;
    this.lastActionTime = now;
    return false;
  }

  private startPendingPlay(): void {
    this.clearPendingPlay();
    this.pendingPlay = true;
    this.pendingPlayTimer = setTimeout(() => {
      this.pendingPlay = false;
      this.pendingPlayTimer = null;
    }, PENDING_PLAY_TIMEOUT_MS);
  }

  private clearPendingPlay(): void {
    this.pendingPlay = false;
    if (this.pendingPlayTimer !== null) {
      clearTimeout(this.pendingPlayTimer);
      this.pendingPlayTimer = null;
    }
  }

  private clearStallTimer(): void {
    if (this.stallTimer !== null) {
      clearTimeout(this.stallTimer);
      this.stallTimer = null;
    }
  }

  private clearReconnectTimers(): void {
    this.clearStallTimer();
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private getEffectiveRadioFallback(sourceArtwork?: string): string | undefined {
    if (sourceArtwork && !isDefaultCoverUrl(sourceArtwork)) {
      return sourceArtwork;
    }
    if (this.radioFallbackArtwork && !isDefaultCoverUrl(this.radioFallbackArtwork)) {
      return this.radioFallbackArtwork;
    }
    return sourceArtwork ?? this.radioFallbackArtwork;
  }

  private buildRadioLockScreenMeta(
    source: AudioSource,
    meta: SongMetadata | null
  ): AudioLockScreenMetadata {
    const fallback = this.getEffectiveRadioFallback(source.artwork);
    return {
      title: meta?.title || source.title || 'WeBe Radio',
      artist: meta?.artist || source.artist || 'WeBe Radio',
      albumTitle: meta?.album || 'WeBe Radio',
      artworkUrl: resolveRadioArtwork(meta?.coverUrl, fallback),
    };
  }

  private startStallWatchdog(): void {
    if (this.stallTimer !== null || this.reconnectTimer !== null || this.stallTimeoutMs <= 0) {
      return;
    }
    this.stallTimer = setTimeout(() => {
      this.stallTimer = null;
      if (this.state.isPlaying && isRadioSource(this.state.currentSource)) {
        this.scheduleRadioReconnect();
      }
    }, this.stallTimeoutMs);
  }

  private scheduleRadioReconnect(): void {
    if (
      this.reconnectTimer !== null ||
      !this.state.isPlaying ||
      !isRadioSource(this.state.currentSource)
    ) {
      return;
    }

    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.clearReconnectTimers();
      this.clearPendingPlay();
      this.reconnectAttempts = 0;
      this.loadedSourceId = null;
      this.metadataService.stopPolling();
      this.state = {
        ...this.state,
        isPlaying: false,
        isBuffering: false,
        currentTime: 0,
        duration: 0,
      };
      this.emitChange();
      void this.getEngine().stop(true);
      return;
    }

    const delay = this.reconnectBaseDelayMs * Math.pow(2, this.reconnectAttempts);
    this.reconnectAttempts += 1;

    if (!this.state.isBuffering) {
      this.state = { ...this.state, isBuffering: true };
      this.emitChange();
    }

    this.reconnectTimer = setTimeout(() => {
      void this.attemptRadioReconnect();
    }, delay);
  }

  private async attemptRadioReconnect(): Promise<void> {
    this.reconnectTimer = null;
    const source = this.state.currentSource;
    if (!this.state.isPlaying || !source || !isRadioSource(source)) {
      return;
    }

    const lockScreenMeta = this.buildRadioLockScreenMeta(
      source,
      this.metadataService.getLastMetadata()
    );
    this.startPendingPlay();

    try {
      await this.getEngine().loadAndPlay(
        source,
        lockScreenMeta,
        { showSeekForward: false, showSeekBackward: false },
        this.state.volume
      );
      this.loadedSourceId = source.id;
      this.metadataService.startPolling();
    } catch (error) {
      if (__DEV__) console.log('Error reconnecting radio:', error);
      this.clearPendingPlay();
      this.scheduleRadioReconnect();
    }
  }

  // --- Initialization & Playback Control ---

  async initialize(): Promise<void> {
    await this.getEngine().initialize();
  }

  /**
   * Register the Strapi hero artwork as fallback for radio Lock Screen controls
   * whenever Icecast metadata has no track-specific cover art.
   */
  setRadioFallbackArtwork(artworkUrl?: string): void {
    this.radioFallbackArtwork = artworkUrl;

    if (!isRadioSource(this.state.currentSource) || !artworkUrl) {
      return;
    }

    if (isDefaultCoverUrl(this.state.currentSource?.artwork) && this.state.currentSource) {
      this.state = {
        ...this.state,
        currentSource: {
          ...this.state.currentSource,
          artwork: artworkUrl,
        },
      };
      this.emitChange();
    }

    if (this.state.isPlaying && this.state.currentSource) {
      const lastMeta = this.metadataService.getLastMetadata();
      if (!lastMeta || isDefaultCoverUrl(lastMeta.coverUrl)) {
        this.getEngine().updateNowPlaying(
          this.buildRadioLockScreenMeta(this.state.currentSource, lastMeta)
        );
      }
    }
  }

  async playRadio(source: AudioSource): Promise<void> {
    if (this.isDebounced()) return;
    if (this.state.currentSource?.id === source.id && this.state.isPlaying) return;

    this.clearReconnectTimers();
    this.reconnectAttempts = 0;

    const radioSource: AudioSource = {
      ...source,
      artwork: this.getEffectiveRadioFallback(source.artwork),
      type: 'radio',
      isLiveStream: true,
    };

    const lockScreenMeta = this.buildRadioLockScreenMeta(
      radioSource,
      this.metadataService.getLastMetadata()
    );

    this.state = {
      ...this.state,
      currentSource: radioSource,
      isPlaying: true,
      isBuffering: true,
      currentTime: 0,
      duration: 0,
    };
    this.emitChange();
    this.startPendingPlay();

    try {
      await this.getEngine().loadAndPlay(
        radioSource,
        lockScreenMeta,
        { showSeekForward: false, showSeekBackward: false },
        this.state.volume
      );
      this.loadedSourceId = radioSource.id;
      this.metadataService.startPolling();
    } catch (error) {
      this.clearPendingPlay();
      this.loadedSourceId = null;
      this.metadataService.stopPolling();
      this.state = {
        ...this.state,
        isPlaying: false,
        isBuffering: false,
      };
      this.emitChange();
      if (__DEV__) console.log('Error playing radio:', error);
    }
  }

  async playPodcast(source: AudioSource): Promise<void> {
    if (this.isDebounced()) return;
    if (this.state.currentSource?.id === source.id && this.state.isPlaying) return;

    this.clearReconnectTimers();
    this.reconnectAttempts = 0;

    const isResume =
      this.loadedSourceId === source.id && this.state.currentSource?.url === source.url;

    this.metadataService.stopPolling();
    this.state = {
      ...this.state,
      currentSource: source,
      isPlaying: true,
      isBuffering: !isResume,
      currentTime: isResume ? this.state.currentTime : 0,
      duration: isResume ? this.state.duration : 0,
    };
    this.emitChange();
    this.startPendingPlay();

    const lockScreenMeta = buildPodcastMetadata(source);
    const lockScreenControls: AudioLockScreenControls = {
      showSeekForward: true,
      showSeekBackward: true,
    };

    try {
      if (isResume) {
        await this.getEngine().resume(lockScreenMeta, lockScreenControls);
      } else {
        await this.getEngine().loadAndPlay(
          source,
          lockScreenMeta,
          lockScreenControls,
          this.state.volume
        );
        this.loadedSourceId = source.id;
      }
    } catch (error) {
      this.clearPendingPlay();
      if (!isResume) {
        this.loadedSourceId = null;
      }
      this.state = {
        ...this.state,
        isPlaying: false,
        isBuffering: false,
      };
      this.emitChange();
      if (__DEV__) console.log('Error playing podcast:', error);
    }
  }

  async stop(): Promise<void> {
    if (this.isDebounced()) return;
    if (!this.state.isPlaying) return;

    this.clearPendingPlay();
    this.clearReconnectTimers();
    this.reconnectAttempts = 0;
    const isRadio = isRadioSource(this.state.currentSource);

    if (isRadio) {
      this.metadataService.stopPolling();
      this.loadedSourceId = null;
      this.state = {
        ...this.state,
        isPlaying: false,
        isBuffering: false,
        currentTime: 0,
        duration: 0,
      };
      this.emitChange();
      try {
        await this.getEngine().stop(true);
      } catch (error) {
        if (__DEV__) console.log('Error stopping radio:', error);
      }
    } else {
      this.state = {
        ...this.state,
        isPlaying: false,
        isBuffering: false,
      };
      this.emitChange();
      try {
        await this.getEngine().pause();
      } catch (error) {
        if (__DEV__) console.log('Error pausing podcast:', error);
      }
    }
  }

  async togglePlay(): Promise<void> {
    if (this.state.isPlaying) {
      await this.stop();
    } else if (this.state.currentSource) {
      if (this.state.currentSource.type === 'radio') {
        await this.playRadio(this.state.currentSource);
      } else {
        await this.playPodcast(this.state.currentSource);
      }
    }
  }

  async seekTo(seconds: number): Promise<void> {
    if (!this.state.currentSource || isRadioSource(this.state.currentSource)) return;
    if (!Number.isFinite(seconds)) return;

    const clamped =
      this.state.duration > 0
        ? Math.max(0, Math.min(seconds, this.state.duration))
        : Math.max(0, seconds);

    if (this.state.currentTime !== clamped) {
      this.state = { ...this.state, currentTime: clamped };
      this.emitChange();
    }

    try {
      await this.getEngine().seekTo(clamped);
    } catch (error) {
      if (__DEV__) console.log('Error seeking:', error);
    }
  }

  // --- Volume Control ---

  async setVolume(volume: number): Promise<void> {
    const clamped = Number.isFinite(volume)
      ? Math.max(0, Math.min(1, volume))
      : this.state.volume;
    this.state = { ...this.state, volume: clamped };
    this.emitChange();

    try {
      await this.getEngine().setVolume(clamped);
    } catch (error) {
      if (__DEV__) console.log('Error setting volume:', error);
    }
  }

  getVolume(): number {
    return this.state.volume;
  }

  // --- Internal Listeners ---

  private handleEngineStatus = (status: AudioEngineStatus): void => {
    if (!this.state.currentSource) return;

    const isRadio = isRadioSource(this.state.currentSource);

    if (status.didJustFinish) {
      if (isRadio && this.state.isPlaying) {
        this.clearPendingPlay();
        this.clearStallTimer();
        this.scheduleRadioReconnect();
        return;
      }

      this.clearPendingPlay();
      this.clearReconnectTimers();
      this.loadedSourceId = null;
      this.metadataService.stopPolling();
      this.state = {
        ...this.state,
        isPlaying: false,
        isBuffering: false,
        currentTime: 0,
      };
      this.emitChange();
      void this.getEngine().stop(true);
      return;
    }

    if (status.isPlaying) {
      this.clearPendingPlay();
      if (!status.isBuffering) {
        this.reconnectAttempts = 0;
        this.clearReconnectTimers();
      }
    }

    const isRadioRecovering =
      isRadio && this.state.isPlaying && (status.isBuffering || this.reconnectTimer !== null);
    const nextIsPlaying = this.pendingPlay || isRadioRecovering ? true : status.isPlaying;

    if (isRadio && nextIsPlaying) {
      if (status.isBuffering && !status.isPlaying) {
        this.startStallWatchdog();
      } else {
        this.clearStallTimer();
      }
    }

    if (isRadio && !nextIsPlaying) {
      this.clearReconnectTimers();
      this.reconnectAttempts = 0;
    }

    if (this.state.currentSource.type === 'radio' && nextIsPlaying !== this.state.isPlaying) {
      if (nextIsPlaying) {
        this.metadataService.startPolling();
      } else {
        this.metadataService.stopPolling();
      }
    }

    let nextTime = this.state.currentTime;
    let nextDuration = this.state.duration;

    if (isRadio) {
      nextTime = 0;
      nextDuration = 0;
    } else {
      if (
        Number.isFinite(status.currentTime) &&
        status.currentTime >= 0 &&
        Math.abs(status.currentTime - this.state.currentTime) >= 0.25
      ) {
        nextTime = status.currentTime;
      }
      if (
        Number.isFinite(status.duration) &&
        status.duration > 0 &&
        Math.abs(status.duration - this.state.duration) >= 0.5
      ) {
        nextDuration = status.duration;
      }
    }

    if (
      nextIsPlaying !== this.state.isPlaying ||
      status.isBuffering !== this.state.isBuffering ||
      nextTime !== this.state.currentTime ||
      nextDuration !== this.state.duration
    ) {
      this.state = {
        ...this.state,
        isPlaying: nextIsPlaying,
        isBuffering: status.isBuffering,
        currentTime: nextTime,
        duration: nextDuration,
      };
      this.emitChange();
    }
  };

  private handleLiveMetadata = (metadata: SongMetadata): void => {
    if (this.state.currentSource?.type === 'radio' && this.state.isPlaying) {
      this.getEngine().updateNowPlaying(
        this.buildRadioLockScreenMeta(this.state.currentSource, metadata)
      );
    }
  };
}

export const audioManager = new AudioManager();
