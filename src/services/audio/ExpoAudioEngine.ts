import { Platform } from 'react-native';
import {
  AudioMetadata,
  AudioPlayer,
  AudioStatus,
  createAudioPlayer,
  setAudioModeAsync,
} from 'expo-audio';
import {
  AudioEngine,
  AudioEngineStatus,
  AudioLockScreenControls,
  AudioLockScreenMetadata,
  AudioSource,
} from './AudioEngine';
import { WeBeAudioBridge } from '../../../modules/webe-audio-bridge';

function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 0.5;
  return Math.max(0, Math.min(1, volume));
}

function toExpoMetadata(metadata: AudioLockScreenMetadata): AudioMetadata {
  return {
    title: metadata.title,
    artist: metadata.artist,
    albumTitle: metadata.albumTitle,
    artworkUrl: metadata.artworkUrl,
  };
}

/**
 * AudioEngine backed by official expo-audio (AVPlayer on iOS, Media3 on Android).
 * Uses lazy initialization and a single reused AudioPlayer instance.
 */
export class ExpoAudioEngine implements AudioEngine {
  private player: AudioPlayer | null = null;
  private statusSubscription: { remove: () => void } | null = null;
  private statusListeners = new Set<(status: AudioEngineStatus) => void>();
  private timedMetadataListeners = new Set<(rawTitle: string) => void>();
  private externalPlaybackListeners = new Set<() => void>();
  private bridgeTimedSub: { remove: () => void } | null = null;
  private bridgeCarPlaySub: { remove: () => void } | null = null;
  private initPromise: Promise<void> | null = null;
  private currentVolume = 0.5;
  private isLockScreenActive = false;
  private lockScreenSyncedForPlaying = false;
  private isCurrentSourceLive = false;
  private lastMetadata: AudioLockScreenMetadata | null = null;
  private lastControls: AudioLockScreenControls | undefined = undefined;

  private ensureBridgeSubscriptions(): void {
    if (!this.bridgeTimedSub) {
      this.bridgeTimedSub = WeBeAudioBridge.addTimedMetadataListener((event) => {
        if (event?.rawTitle) {
          this.timedMetadataListeners.forEach((listener) => listener(event.rawTitle));
        }
      });
    }
    if (!this.bridgeCarPlaySub) {
      this.bridgeCarPlaySub = WeBeAudioBridge.addCarPlayPlaybackListener(() => {
        this.externalPlaybackListeners.forEach((listener) => listener());
      });
    }
  }

  initialize(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = setAudioModeAsync({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        // Persistent focus (AUDIOFOCUS_GAIN on Android): a radio is long-form audio, so the
        // app paused when WeBe starts must not resume by itself when WeBe pauses.
        interruptionMode: 'doNotMixPersistent',
        allowsRecording: false,
        shouldRouteThroughEarpiece: false,
      }).catch((error) => {
        this.initPromise = null;
        throw error;
      });
    }
    return this.initPromise;
  }

  private ensurePlayer(): AudioPlayer {
    if (!this.player) {
      const player = createAudioPlayer(null, {
        updateInterval: 500,
        // On iOS expo-audio otherwise deactivates the session 100 ms after an episode ends,
        // which can silence the live stream while it is still buffering.
        keepAudioSessionActive: Platform.OS === 'ios',
      });
      this.statusSubscription = player.addListener(
        'playbackStatusUpdate',
        (status: AudioStatus) => {
          const currentTime =
            typeof status.currentTime === 'number' && Number.isFinite(status.currentTime)
              ? Math.max(0, status.currentTime)
              : 0;
          const duration =
            typeof status.duration === 'number' && Number.isFinite(status.duration)
              ? Math.max(0, status.duration)
              : 0;

          const mapped: AudioEngineStatus = {
            isPlaying: Boolean(status.playing),
            isBuffering: Boolean(status.isBuffering),
            isLoaded: Boolean(status.isLoaded),
            currentTime,
            duration,
            didJustFinish: Boolean(status.didJustFinish),
          };
          if (
            Platform.OS === 'android' &&
            this.isLockScreenActive &&
            !this.lockScreenSyncedForPlaying &&
            mapped.isPlaying &&
            !mapped.isBuffering &&
            this.lastMetadata
          ) {
            // Re-sync lock-screen session once ExoPlayer reaches PLAYING so Android's
            // media notification switches from the buffering "Connecting" state to Pause.
            this.lockScreenSyncedForPlaying = true;
            player.setActiveForLockScreen(
              true,
              toExpoMetadata(this.lastMetadata),
              this.lastControls
            );
          }
          this.statusListeners.forEach((listener) => listener(mapped));
        }
      );
      this.player = player;
      WeBeAudioBridge.registerAppPlayer(player);
    }
    return this.player;
  }

  async loadAndPlay(
    source: AudioSource,
    metadata: AudioLockScreenMetadata,
    controls?: AudioLockScreenControls,
    initialVolume?: number
  ): Promise<void> {
    await this.initialize();
    this.ensureBridgeSubscriptions();
    WeBeAudioBridge.notifyAppPlaybackStarted();

    if (typeof initialVolume === 'number') {
      this.currentVolume = clampVolume(initialVolume);
    }

    const player = this.ensurePlayer();
    WeBeAudioBridge.registerAppPlayer(player);
    this.lastMetadata = metadata;
    this.lastControls = controls;
    this.isCurrentSourceLive = Boolean(source.isLiveStream);

    const headers: Record<string, string> = {
      'User-Agent': 'WeBeRadioApp/1.0',
    };
    if (Platform.OS === 'android' && this.isCurrentSourceLive) {
      headers['Icy-MetaData'] = '1';
    }

    player.replace({
      uri: source.url,
      headers,
      name: source.title,
    });
    if (this.isCurrentSourceLive) {
      WeBeAudioBridge.attachLiveMetadata(player);
    } else {
      WeBeAudioBridge.detachLiveMetadata();
    }
    player.volume = this.currentVolume;
    this.lockScreenSyncedForPlaying = false;
    player.setActiveForLockScreen(true, toExpoMetadata(metadata), controls);
    this.isLockScreenActive = true;
    player.play();
  }

  async resume(
    metadata?: AudioLockScreenMetadata,
    controls?: AudioLockScreenControls
  ): Promise<void> {
    await this.initialize();
    this.ensureBridgeSubscriptions();
    WeBeAudioBridge.notifyAppPlaybackStarted();
    const player = this.ensurePlayer();
    WeBeAudioBridge.registerAppPlayer(player);

    const nextMetadata = metadata ?? this.lastMetadata;
    const nextControls = controls ?? this.lastControls;
    if (metadata) this.lastMetadata = metadata;
    if (controls) this.lastControls = controls;

    this.lockScreenSyncedForPlaying = false;
    if (this.isCurrentSourceLive) {
      WeBeAudioBridge.attachLiveMetadata(player);
    }
    if (!this.isLockScreenActive && nextMetadata) {
      player.setActiveForLockScreen(true, toExpoMetadata(nextMetadata), nextControls);
      this.isLockScreenActive = true;
    } else if (this.isLockScreenActive && nextMetadata) {
      player.updateLockScreenMetadata(toExpoMetadata(nextMetadata));
    }

    player.volume = this.currentVolume;
    player.play();
  }

  async pause(): Promise<void> {
    this.player?.pause();
  }

  async stop(clearLockScreen = true): Promise<void> {
    if (!this.player) return;
    this.player.pause();
    if (Platform.OS === 'android' && this.isCurrentSourceLive) {
      try {
        this.player.replace(null);
      } catch {
        // Ignore if player is already cleared or released.
      }
    }
    WeBeAudioBridge.detachLiveMetadata();
    if (this.isLockScreenActive) {
      if (clearLockScreen) {
        // Use setActiveForLockScreen(false) rather than clearLockScreenControls()
        // so expo-audio Android resets isActiveForLockScreen = false cleanly.
        this.player.setActiveForLockScreen(false);
      }
      this.isLockScreenActive = false;
    }
    this.lockScreenSyncedForPlaying = false;
  }

  async seekTo(seconds: number): Promise<void> {
    if (!this.player || !Number.isFinite(seconds) || seconds < 0) return;
    await this.player.seekTo(seconds);
  }

  async setVolume(volume: number): Promise<void> {
    this.currentVolume = clampVolume(volume);
    if (this.player) {
      this.player.volume = this.currentVolume;
    }
  }

  updateNowPlaying(metadata: AudioLockScreenMetadata): void {
    this.lastMetadata = metadata;
    if (this.player && this.isLockScreenActive) {
      this.player.updateLockScreenMetadata(toExpoMetadata(metadata));
    }
    if (this.isCurrentSourceLive) {
      WeBeAudioBridge.updateCarPlayLiveMetadata(
        metadata.title,
        metadata.artist ?? '',
        metadata.artworkUrl ?? null
      );
    }
  }

  supportsNativeTimedMetadata(): boolean {
    return WeBeAudioBridge.isAvailable();
  }

  subscribeTimedMetadata(listener: (rawTitle: string) => void): () => void {
    this.ensureBridgeSubscriptions();
    this.timedMetadataListeners.add(listener);
    return () => {
      this.timedMetadataListeners.delete(listener);
    };
  }

  subscribeExternalPlayback(listener: () => void): () => void {
    this.ensureBridgeSubscriptions();
    this.externalPlaybackListeners.add(listener);
    return () => {
      this.externalPlaybackListeners.delete(listener);
    };
  }

  shouldClearLockScreenOnExternalYield(): boolean {
    return Platform.OS === 'android';
  }

  subscribeStatus(listener: (status: AudioEngineStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  dispose(): void {
    WeBeAudioBridge.detachLiveMetadata();
    this.bridgeTimedSub?.remove();
    this.bridgeTimedSub = null;
    this.bridgeCarPlaySub?.remove();
    this.bridgeCarPlaySub = null;
    this.statusSubscription?.remove();
    this.statusSubscription = null;
    if (this.player) {
      if (this.isLockScreenActive) {
        this.player.setActiveForLockScreen(false);
        this.isLockScreenActive = false;
      }
      this.lockScreenSyncedForPlaying = false;
      this.player.remove();
      this.player = null;
    }
    this.statusListeners.clear();
    this.timedMetadataListeners.clear();
    this.externalPlaybackListeners.clear();
  }
}
