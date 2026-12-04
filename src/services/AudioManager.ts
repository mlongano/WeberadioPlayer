import {
  AudioEngine,
  AudioEngineStatus,
  AudioLockScreenControls,
  AudioLockScreenMetadata,
  AudioSource,
} from './audio/AudioEngine';
import { icecastMetadataService, SongMetadata } from './IcecastMetadataService';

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
}

const DEFAULT_DEBOUNCE_MS = 300;
const PENDING_PLAY_TIMEOUT_MS = 4000;

function isRadioSource(source: AudioSource | null): boolean {
  return Boolean(source && (source.type === 'radio' || source.isLiveStream));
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
  private lastActionTime = -Infinity;
  private loadedSourceId: string | null = null;
  private pendingPlay = false;
  private pendingPlayTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    engine?: AudioEngine,
    metadataService: MetadataServiceAdapter = icecastMetadataService,
    options?: AudioManagerOptions
  ) {
    this.metadataService = metadataService;
    this.debounceMs = options?.debounceMs ?? DEFAULT_DEBOUNCE_MS;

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

  // --- Initialization & Playback Control ---

  async initialize(): Promise<void> {
    await this.getEngine().initialize();
  }

  async playRadio(source: AudioSource): Promise<void> {
    if (this.isDebounced()) return;
    if (this.state.currentSource?.id === source.id && this.state.isPlaying) return;

    const radioSource: AudioSource = {
      ...source,
      type: 'radio',
      isLiveStream: true,
    };

    const lastMeta = this.metadataService.getLastMetadata();
    const lockScreenMeta: AudioLockScreenMetadata = {
      title: lastMeta?.title || radioSource.title || 'WeBe Radio',
      artist: lastMeta?.artist || radioSource.artist || 'WeBe Radio',
      albumTitle: lastMeta?.album || 'WeBe Radio',
      artworkUrl: lastMeta?.coverUrl || radioSource.artwork,
    };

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

    if (status.didJustFinish) {
      this.clearPendingPlay();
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
    }

    const nextIsPlaying = this.pendingPlay ? true : status.isPlaying;
    const isRadio = isRadioSource(this.state.currentSource);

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
      this.getEngine().updateNowPlaying({
        title: metadata.title || 'WeBe Radio',
        artist: metadata.artist || 'WeBe Radio',
        albumTitle: metadata.album || 'WeBe Radio',
        artworkUrl: metadata.coverUrl,
      });
    }
  };
}

export const audioManager = new AudioManager();
