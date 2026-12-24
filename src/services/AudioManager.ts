import { Platform } from 'react-native';
import { getRadioStreamUrl } from '../utils/config';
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
import {
  episodeStorageService,
  SavedEpisodeMetadata,
} from './EpisodeStorageService';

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
  pollIfStale?(minIntervalMs?: number): void;
  setNativeSyncMode?(enabled: boolean): void;
  handleNativeTimedMetadata?(rawTitle: string): Promise<SongMetadata | null>;
}

export interface ProgressStoreAdapter {
  getResumePosition(audioUrl: string): number;
  saveProgress(input: {
    episode: SavedEpisodeMetadata;
    positionSeconds: number;
    durationSeconds: number;
  }): void;
  clearProgress(audioUrl: string): void;
}

export interface AudioManagerOptions {
  debounceMs?: number;
  reconnectBaseDelayMs?: number;
  maxReconnectAttempts?: number;
  stallTimeoutMs?: number;
  progressStore?: ProgressStoreAdapter;
  progressSaveIntervalSeconds?: number;
  /** Live stream to switch to when an episode reaches its end. */
  liveSource?: AudioSource;
}

const DEFAULT_DEBOUNCE_MS = 300;
const PENDING_PLAY_TIMEOUT_MS = 4000;
const DEFAULT_RECONNECT_BASE_DELAY_MS = 2000;
const DEFAULT_MAX_RECONNECT_ATTEMPTS = 3;
const DEFAULT_STALL_TIMEOUT_MS = 12000;
const DEFAULT_PROGRESS_SAVE_INTERVAL_SECONDS = 5;
const LIVE_STANDBY_SECONDS = 20;

function isRadioSource(source: AudioSource | null): boolean {
  return Boolean(source && (source.type === 'radio' || source.isLiveStream));
}

function appendCacheBuster(url: string, nonce: number): string {
  const stripped = url.replace(/([?&])_r=\d+(&|$)/, (_m, sep, trailing) =>
    trailing === '&' ? sep : ''
  );
  const separator = stripped.includes('?') ? '&' : '?';
  return `${stripped}${separator}_r=${nonce}`;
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

function buildProgressEpisode(source: AudioSource): SavedEpisodeMetadata {
  return {
    audioUrl: source.url,
    title: source.title,
    description: source.metadata?.description ?? '',
    imageUrl: source.artwork ?? '',
    schools: source.metadata?.schools ?? source.artist ?? '',
    podcastTitle: source.metadata?.podcastTitle ?? source.artist ?? '',
    ...(source.metadata?.slug ? { slug: source.metadata.slug } : {}),
  };
}

export class AudioManager {
  private state: AudioState = {
    isPlaying: false,
    currentSource: null,
    volume: 1,
    isBuffering: false,
    currentTime: 0,
    duration: 0,
  };

  private listeners = new Set<() => void>();
  private engine: AudioEngine | null = null;
  private statusUnsubscribe: (() => void) | null = null;
  private timedMetadataUnsubscribe: (() => void) | null = null;
  private externalPlaybackUnsubscribe: (() => void) | null = null;
  private metadataService: MetadataServiceAdapter;
  private progressStore?: ProgressStoreAdapter;
  private progressSaveIntervalSeconds: number;
  private liveSource?: AudioSource;
  private debounceMs: number;
  private reconnectBaseDelayMs: number;
  private maxReconnectAttempts: number;
  private stallTimeoutMs: number;
  private lastActionTime = -Infinity;
  private loadedSourceId: string | null = null;
  private pendingPlay = false;
  private pendingPlayTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingInitialSeek: { sourceId: string; position: number } | null = null;
  private lastPersistedUrl: string | null = null;
  private lastPersistedTime = 0;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stallTimer: ReturnType<typeof setTimeout> | null = null;
  private lastRadioStatusTime = 0;
  private radioFallbackArtwork: string | undefined = undefined;

  constructor(
    engine?: AudioEngine,
    metadataService: MetadataServiceAdapter = icecastMetadataService,
    options?: AudioManagerOptions
  ) {
    this.metadataService = metadataService;
    this.progressStore = options?.progressStore;
    this.liveSource = options?.liveSource;
    this.progressSaveIntervalSeconds =
      options?.progressSaveIntervalSeconds ?? DEFAULT_PROGRESS_SAVE_INTERVAL_SECONDS;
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
    this.statusUnsubscribe?.();
    this.timedMetadataUnsubscribe?.();
    this.externalPlaybackUnsubscribe?.();

    this.engine = engine;
    this.statusUnsubscribe = engine.subscribeStatus(this.handleEngineStatus);
    this.timedMetadataUnsubscribe =
      engine.subscribeTimedMetadata?.((rawTitle) => {
        if (this.state.currentSource && isRadioSource(this.state.currentSource) && this.state.isPlaying) {
          void this.metadataService.handleNativeTimedMetadata?.(rawTitle);
        }
      }) ?? null;
    this.externalPlaybackUnsubscribe =
      engine.subscribeExternalPlayback?.(() => {
        if (
          this.state.isPlaying ||
          this.state.isBuffering ||
          this.pendingPlay ||
          Boolean(this.engine?.shouldClearLockScreenOnExternalYield?.())
        ) {
          void this.yieldToExternalPlayback();
        }
      }) ?? null;
  }

  private async yieldToExternalPlayback(): Promise<void> {
    const clearLockScreen = Boolean(this.getEngine().shouldClearLockScreenOnExternalYield?.());
    const wasActive = this.state.isPlaying || this.state.isBuffering || this.pendingPlay;
    if (!wasActive && !clearLockScreen) return;

    this.clearPendingPlay();
    this.clearReconnectTimers();
    this.reconnectAttempts = 0;

    if (wasActive) {
      if (isRadioSource(this.state.currentSource)) {
        this.pendingInitialSeek = null;
        this.lastRadioStatusTime = 0;
        this.metadataService.setNativeSyncMode?.(false);
        this.metadataService.stopPolling();
        this.loadedSourceId = null;
        this.state = {
          ...this.state,
          isPlaying: false,
          isBuffering: false,
          currentTime: 0,
          duration: 0,
        };
      } else {
        this.pendingInitialSeek = null;
        this.persistCurrentPodcastProgress(true);
        this.state = {
          ...this.state,
          isPlaying: false,
          isBuffering: false,
        };
      }

      this.emitChange();
    }
    try {
      await this.getEngine().stop(clearLockScreen);
    } catch (error) {
      if (__DEV__) console.log('Error yielding playback to external player:', error);
    }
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

  private persistCurrentPodcastProgress(force = false): void {
    const source = this.state.currentSource;
    if (
      !this.progressStore ||
      !source ||
      isRadioSource(source) ||
      this.pendingInitialSeek !== null
    ) {
      return;
    }

    const currentTime = this.state.currentTime;
    const elapsedSinceSave = Math.abs(currentTime - this.lastPersistedTime);
    if (
      !force &&
      this.lastPersistedUrl === source.url &&
      elapsedSinceSave < this.progressSaveIntervalSeconds
    ) {
      return;
    }

    this.lastPersistedUrl = source.url;
    this.lastPersistedTime = currentTime;
    this.progressStore.saveProgress({
      episode: buildProgressEpisode(source),
      positionSeconds: currentTime,
      durationSeconds: this.state.duration,
    });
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

    this.lastRadioStatusTime = 0;

    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.clearReconnectTimers();
      this.clearPendingPlay();
      this.reconnectAttempts = 0;
      this.loadedSourceId = null;
      this.metadataService.setNativeSyncMode?.(false);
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
    this.lastRadioStatusTime = 0;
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
      const engine = this.getEngine();
      const reconnectSource: AudioSource = {
        ...source,
        url: appendCacheBuster(source.url, Date.now()),
      };
      await engine.loadAndPlay(
        reconnectSource,
        lockScreenMeta,
        { showSeekForward: false, showSeekBackward: false },
        this.state.volume
      );
      this.loadedSourceId = source.id;
      this.metadataService.setNativeSyncMode?.(Boolean(engine.supportsNativeTimedMetadata?.()));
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

    this.persistCurrentPodcastProgress(true);
    await this.startRadio(source);
  }

  private async startRadio(source: AudioSource): Promise<void> {
    this.pendingInitialSeek = null;
    this.lastPersistedUrl = null;
    this.lastPersistedTime = 0;
    this.lastRadioStatusTime = 0;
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
      const engine = this.getEngine();
      await engine.loadAndPlay(
        radioSource,
        lockScreenMeta,
        { showSeekForward: false, showSeekBackward: false },
        this.state.volume
      );
      this.loadedSourceId = radioSource.id;
      this.metadataService.setNativeSyncMode?.(Boolean(engine.supportsNativeTimedMetadata?.()));
      this.metadataService.startPolling();
    } catch (error) {
      this.clearPendingPlay();
      this.loadedSourceId = null;
      this.metadataService.setNativeSyncMode?.(false);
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

    if (
      this.state.currentSource &&
      !isRadioSource(this.state.currentSource) &&
      this.state.currentSource.url !== source.url
    ) {
      this.persistCurrentPodcastProgress(true);
    }

    this.clearReconnectTimers();
    this.reconnectAttempts = 0;

    const isResume =
      this.loadedSourceId === source.id && this.state.currentSource?.url === source.url;

    let initialTime = isResume ? this.state.currentTime : 0;
    if (!isResume) {
      const savedPos = this.progressStore?.getResumePosition(source.url) ?? 0;
      if (savedPos > 0) {
        this.pendingInitialSeek = { sourceId: source.id, position: savedPos };
        this.lastPersistedUrl = source.url;
        this.lastPersistedTime = savedPos;
        initialTime = savedPos;
      } else {
        this.pendingInitialSeek = null;
        this.lastPersistedUrl = source.url;
        this.lastPersistedTime = 0;
      }
    }

    this.metadataService.setNativeSyncMode?.(false);
    this.metadataService.stopPolling();
    this.state = {
      ...this.state,
      currentSource: source,
      isPlaying: true,
      isBuffering: !isResume,
      currentTime: initialTime,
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
      this.pendingInitialSeek = null;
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
      this.pendingInitialSeek = null;
      this.lastRadioStatusTime = 0;
      this.metadataService.setNativeSyncMode?.(false);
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
      this.pendingInitialSeek = null;
      this.persistCurrentPodcastProgress(true);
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

  /**
   * Reset an active or paused podcast/episode source back to the live-radio
   * Home state without starting unexpected audio playback.
   */
  async clearNonRadioSource(): Promise<void> {
    if (!this.state.currentSource || isRadioSource(this.state.currentSource)) {
      return;
    }

    this.clearPendingPlay();
    this.clearReconnectTimers();
    this.reconnectAttempts = 0;
    this.pendingInitialSeek = null;
    this.persistCurrentPodcastProgress(true);
    this.lastPersistedUrl = null;
    this.lastPersistedTime = 0;
    this.loadedSourceId = null;

    this.state = {
      ...this.state,
      isPlaying: false,
      isBuffering: false,
      currentSource: null,
      currentTime: 0,
      duration: 0,
    };
    this.emitChange();

    try {
      await this.getEngine().stop(false);
    } catch (error) {
      if (__DEV__) console.log('Error clearing non-radio source:', error);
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

    this.pendingInitialSeek = null;
    if (this.state.currentTime !== clamped) {
      this.state = { ...this.state, currentTime: clamped };
      this.emitChange();
    }
    this.persistCurrentPodcastProgress(true);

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

      const finishedSource = this.state.currentSource;
      this.clearPendingPlay();
      this.clearReconnectTimers();
      this.pendingInitialSeek = null;
      this.loadedSourceId = null;
      this.lastPersistedUrl = null;
      this.lastPersistedTime = 0;
      this.metadataService.stopPolling();
      this.progressStore?.clearProgress(finishedSource.url);
      if (!isRadio && this.liveSource) {
        // Start in the same tick: with the screen locked, the OS may suspend the app
        // as soon as nothing is playing.
        void this.startRadio(this.liveSource);
        return;
      }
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

    if (!isRadio && this.liveSource) {
      const nearEnd =
        status.duration > 0 && status.duration - status.currentTime <= LIVE_STANDBY_SECONDS;
      if (!nearEnd || (!status.isPlaying && !status.isBuffering)) {
        this.getEngine().setStandby?.(null);
      } else if (status.isPlaying) {
        this.getEngine().setStandby?.(this.liveSource);
      }
    }

    const radioTimeFrozen =
      isRadio &&
      this.state.isPlaying &&
      status.isPlaying &&
      !status.isBuffering &&
      Number.isFinite(status.currentTime) &&
      status.currentTime > 0 &&
      this.lastRadioStatusTime > 0 &&
      Math.abs(status.currentTime - this.lastRadioStatusTime) < 0.05;

    if (status.isPlaying) {
      this.clearPendingPlay();
      if (!status.isBuffering && !radioTimeFrozen) {
        this.reconnectAttempts = 0;
        this.clearReconnectTimers();
        if (isRadio && Number.isFinite(status.currentTime) && status.currentTime > 0) {
          this.lastRadioStatusTime = status.currentTime;
        }
      }
      if (isRadio) {
        this.metadataService.pollIfStale?.(10000);
      }
    }

    if (
      !isRadio &&
      this.pendingInitialSeek &&
      this.pendingInitialSeek.sourceId === this.state.currentSource.id
    ) {
      let nextDuration = this.state.duration;
      if (
        Number.isFinite(status.duration) &&
        status.duration > 0 &&
        Math.abs(status.duration - this.state.duration) >= 0.5
      ) {
        nextDuration = status.duration;
      }
      const nextIsPlaying = this.pendingPlay ? true : status.isPlaying;

      if (status.isLoaded || status.duration > 0 || status.isPlaying) {
        const targetPos = this.pendingInitialSeek.position;
        this.pendingInitialSeek = null;
        const clamped =
          nextDuration > 0
            ? Math.min(targetPos, Math.max(0, nextDuration - 2))
            : targetPos;
        this.lastPersistedUrl = this.state.currentSource.url;
        this.lastPersistedTime = clamped;
        this.state = {
          ...this.state,
          isPlaying: nextIsPlaying,
          isBuffering: status.isBuffering,
          currentTime: clamped,
          duration: nextDuration,
        };
        this.emitChange();
        void this.getEngine().seekTo(clamped);
        return;
      }

      if (
        nextIsPlaying !== this.state.isPlaying ||
        status.isBuffering !== this.state.isBuffering ||
        nextDuration !== this.state.duration
      ) {
        this.state = {
          ...this.state,
          isPlaying: nextIsPlaying,
          isBuffering: status.isBuffering,
          duration: nextDuration,
        };
        this.emitChange();
      }
      return;
    }

    const isRadioRecovering =
      isRadio &&
      this.state.isPlaying &&
      (status.isBuffering || this.reconnectTimer !== null || radioTimeFrozen);
    const nextIsPlaying = this.pendingPlay || isRadioRecovering ? true : status.isPlaying;

    if (isRadio && nextIsPlaying) {
      if (status.isBuffering || radioTimeFrozen) {
        this.startStallWatchdog();
      } else {
        this.clearStallTimer();
      }
    }

    if (isRadio && !nextIsPlaying) {
      this.clearReconnectTimers();
      this.lastRadioStatusTime = 0;
      this.reconnectAttempts = 0;
    }

    if (this.state.currentSource.type === 'radio' && nextIsPlaying !== this.state.isPlaying) {
      if (nextIsPlaying) {
        this.metadataService.setNativeSyncMode?.(
          Boolean(this.getEngine().supportsNativeTimedMetadata?.())
        );
        this.metadataService.startPolling();
      } else {
        this.metadataService.setNativeSyncMode?.(false);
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

    if (!isRadio) {
      this.persistCurrentPodcastProgress(false);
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

export const audioManager = new AudioManager(undefined, icecastMetadataService, {
  progressStore: episodeStorageService,
  liveSource: {
    id: 'webe-radio-stream',
    url: getRadioStreamUrl(Platform.OS),
    title: 'WeBe Radio',
    artist: 'WeBe Radio',
    type: 'radio',
    isLiveStream: true,
  },
});
