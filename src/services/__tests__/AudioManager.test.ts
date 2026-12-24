import { AudioManager, MetadataServiceAdapter, ProgressStoreAdapter } from '../AudioManager';
import {
  AudioEngine,
  AudioEngineStatus,
  AudioSource,
} from '../audio/AudioEngine';
import { SongMetadata } from '../IcecastMetadataService';

function createMockEngine(options?: {
  supportsNativeTimedMetadata?: boolean;
  shouldClearLockScreenOnExternalYield?: boolean;
}) {
  let statusListener: ((status: AudioEngineStatus) => void) | null = null;
  let timedMetadataListener: ((rawTitle: string) => void) | null = null;
  let externalPlaybackListener: (() => void) | null = null;

  const engine: jest.Mocked<AudioEngine> = {
    initialize: jest.fn().mockResolvedValue(undefined),
    loadAndPlay: jest.fn().mockResolvedValue(undefined),
    resume: jest.fn().mockResolvedValue(undefined),
    pause: jest.fn().mockResolvedValue(undefined),
    stop: jest.fn().mockResolvedValue(undefined),
    seekTo: jest.fn().mockResolvedValue(undefined),
    setVolume: jest.fn().mockResolvedValue(undefined),
    updateNowPlaying: jest.fn(),
    subscribeStatus: jest.fn((listener: (status: AudioEngineStatus) => void) => {
      statusListener = listener;
      return () => {
        if (statusListener === listener) {
          statusListener = null;
        }
      };
    }),
    supportsNativeTimedMetadata: jest.fn(() => options?.supportsNativeTimedMetadata ?? false),
    subscribeTimedMetadata: jest.fn((listener: (rawTitle: string) => void) => {
      timedMetadataListener = listener;
      return () => {
        if (timedMetadataListener === listener) {
          timedMetadataListener = null;
        }
      };
    }),
    subscribeExternalPlayback: jest.fn((listener: () => void) => {
      externalPlaybackListener = listener;
      return () => {
        if (externalPlaybackListener === listener) {
          externalPlaybackListener = null;
        }
      };
    }),
    shouldClearLockScreenOnExternalYield: jest.fn(
      () => options?.shouldClearLockScreenOnExternalYield ?? false
    ),
    dispose: jest.fn(),
  };

  return {
    engine,
    emitStatus: (status: AudioEngineStatus) => {
      statusListener?.(status);
    },
    emitTimedMetadata: (rawTitle: string) => {
      timedMetadataListener?.(rawTitle);
    },
    emitExternalPlayback: () => {
      externalPlaybackListener?.();
    },
  };
}

function createMockMetadataService() {
  const listeners = new Set<(metadata: SongMetadata) => void>();
  let lastMetadata: SongMetadata | null = null;

  const service: jest.Mocked<MetadataServiceAdapter> = {
    getLastMetadata: jest.fn(() => lastMetadata),
    addListener: jest.fn((cb) => {
      listeners.add(cb);
    }),
    removeListener: jest.fn((cb) => {
      listeners.delete(cb);
    }),
    startPolling: jest.fn(),
    stopPolling: jest.fn(),
    pollIfStale: jest.fn(),
    setNativeSyncMode: jest.fn(),
    handleNativeTimedMetadata: jest.fn().mockResolvedValue(null),
  };

  return {
    service,
    setLastMetadata: (metadata: SongMetadata | null) => {
      lastMetadata = metadata;
    },
    emitMetadata: (metadata: SongMetadata) => {
      lastMetadata = metadata;
      listeners.forEach((cb) => cb(metadata));
    },
  };
}

function createMockProgressStore(initialResume = 0) {
  const store: jest.Mocked<ProgressStoreAdapter> = {
    getResumePosition: jest.fn().mockReturnValue(initialResume),
    saveProgress: jest.fn(),
    clearProgress: jest.fn(),
  };
  return store;
}

const radioSource: AudioSource = {
  id: 'webe-radio-stream',
  url: 'https://stream.webe.radio/live',
  title: 'WeBe Radio',
  artist: 'WeBe Radio',
  artwork: 'https://webe.radio/images/logo-light.png',
  type: 'radio',
  isLiveStream: true,
};

const podcastSource: AudioSource = {
  id: 'podcast-0',
  url: 'https://api.webe.radio/uploads/episode.mp3',
  title: 'Episodio 1',
  artist: 'ITT Marconi',
  artwork: 'https://api.webe.radio/uploads/cover.jpg',
  type: 'podcast',
  isLiveStream: false,
};

describe('AudioManager', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('plays radio, disables lock-screen seek buttons, starts metadata polling, and updates lock screen', async () => {
    const { engine, emitStatus } = createMockEngine();
    const { service, emitMetadata } = createMockMetadataService();
    const manager = new AudioManager(engine, service, { debounceMs: 0 });

    await manager.playRadio(radioSource);

    expect(engine.loadAndPlay).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'webe-radio-stream', isLiveStream: true, type: 'radio' }),
      expect.objectContaining({ title: 'WeBe Radio', artist: 'WeBe Radio' }),
      { showSeekForward: false, showSeekBackward: false },
      1
    );
    expect(service.startPolling).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot().isPlaying).toBe(true);

    // Transient paused status during initial buffering should not flip isPlaying to false
    emitStatus({
      isPlaying: false,
      isBuffering: true,
      isLoaded: false,
      currentTime: 0,
      duration: 0,
      didJustFinish: false,
    });
    expect(manager.getSnapshot().isPlaying).toBe(true);

    // Playback starts -> lock screen updates flow through
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 42,
      duration: 100,
      didJustFinish: false,
    });
    // Live radio ignores playback progress updates
    expect(manager.getSnapshot().currentTime).toBe(0);
    expect(manager.getSnapshot().duration).toBe(0);

    emitMetadata({
      title: 'Jump',
      artist: 'Van Halen',
      album: '1984',
      year: '1984',
      coverUrl: 'https://example.com/jump.jpg',
      listeners: 7,
    });

    expect(engine.updateNowPlaying).toHaveBeenCalledWith({
      title: 'Jump',
      artist: 'Van Halen',
      albumTitle: '1984',
      artworkUrl: 'https://example.com/jump.jpg',
    });
  });

  it('pauses podcast preserving position and resumes the same source without reloading', async () => {
    const { engine, emitStatus } = createMockEngine();
    const { service } = createMockMetadataService();
    const manager = new AudioManager(engine, service, { debounceMs: 0 });

    await manager.playPodcast(podcastSource);

    expect(engine.loadAndPlay).toHaveBeenCalledWith(
      podcastSource,
      expect.objectContaining({ title: 'Episodio 1', artist: 'ITT Marconi' }),
      { showSeekForward: true, showSeekBackward: true },
      1
    );

    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 35,
      duration: 180,
      didJustFinish: false,
    });

    await manager.stop();
    expect(engine.pause).toHaveBeenCalledTimes(1);
    expect(engine.stop).not.toHaveBeenCalled();
    expect(manager.getSnapshot().isPlaying).toBe(false);
    expect(manager.getSnapshot().currentTime).toBe(35);
    expect(manager.getSnapshot().duration).toBe(180);

    await manager.playPodcast(podcastSource);
    expect(engine.resume).toHaveBeenCalledTimes(1);
    expect(engine.loadAndPlay).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot().isPlaying).toBe(true);
    expect(manager.getSnapshot().currentTime).toBe(35);
  });

  it('stops radio completely so next play reloads fresh live stream', async () => {
    const { engine } = createMockEngine();
    const { service } = createMockMetadataService();
    const manager = new AudioManager(engine, service, { debounceMs: 0 });

    await manager.playRadio(radioSource);
    await manager.stop();

    expect(service.stopPolling).toHaveBeenCalled();
    expect(engine.stop).toHaveBeenCalledWith(true);
    expect(manager.getSnapshot().isPlaying).toBe(false);

    await manager.playRadio(radioSource);
    expect(engine.loadAndPlay).toHaveBeenCalledTimes(2);
    expect(engine.resume).not.toHaveBeenCalled();
  });

  it('ignores seekTo for live radio and clamps seekTo for podcasts', async () => {
    const { engine, emitStatus } = createMockEngine();
    const { service } = createMockMetadataService();
    const manager = new AudioManager(engine, service, { debounceMs: 0 });

    await manager.playRadio(radioSource);
    await manager.seekTo(25);
    expect(engine.seekTo).not.toHaveBeenCalled();

    await manager.playPodcast(podcastSource);
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 5,
      duration: 120,
      didJustFinish: false,
    });

    await manager.seekTo(999);
    expect(engine.seekTo).toHaveBeenCalledWith(120);
    expect(manager.getSnapshot().currentTime).toBe(120);

    await manager.seekTo(-10);
    expect(engine.seekTo).toHaveBeenCalledWith(0);
    expect(manager.getSnapshot().currentTime).toBe(0);
  });

  it('clamps volume between 0 and 1', async () => {
    const { engine } = createMockEngine();
    const { service } = createMockMetadataService();
    const manager = new AudioManager(engine, service, { debounceMs: 0 });

    await manager.setVolume(1.5);
    expect(manager.getVolume()).toBe(1);
    expect(engine.setVolume).toHaveBeenCalledWith(1);

    await manager.setVolume(-0.3);
    expect(manager.getVolume()).toBe(0);
    expect(engine.setVolume).toHaveBeenCalledWith(0);
  });

  it('syncs external Lock Screen pause/play and didJustFinish', async () => {
    const { engine, emitStatus } = createMockEngine();
    const { service } = createMockMetadataService();
    const manager = new AudioManager(engine, service, { debounceMs: 0 });

    await manager.playRadio(radioSource);
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 0,
      duration: 0,
      didJustFinish: false,
    });

    // External pause from Lock Screen
    emitStatus({
      isPlaying: false,
      isBuffering: false,
      isLoaded: true,
      currentTime: 0,
      duration: 0,
      didJustFinish: false,
    });
    expect(manager.getSnapshot().isPlaying).toBe(false);
    expect(service.stopPolling).toHaveBeenCalled();

    // External resume from Lock Screen
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 0,
      duration: 0,
      didJustFinish: false,
    });
    expect(manager.getSnapshot().isPlaying).toBe(true);
    expect(service.startPolling).toHaveBeenCalledTimes(2);

    // Track end resets state and clears lock screen
    await manager.playPodcast(podcastSource);
    emitStatus({
      isPlaying: false,
      isBuffering: false,
      isLoaded: true,
      currentTime: 100,
      duration: 100,
      didJustFinish: true,
    });
    expect(manager.getSnapshot().isPlaying).toBe(false);
    expect(manager.getSnapshot().currentTime).toBe(0);
    expect(engine.stop).toHaveBeenCalledWith(true);
  });

  it('keeps the live stream on standby only while an episode is about to end', async () => {
    const { engine, emitStatus } = createMockEngine();
    const { service } = createMockMetadataService();
    engine.setStandby = jest.fn();
    const manager = new AudioManager(engine, service, { debounceMs: 0, liveSource: radioSource });
    const status = { isPlaying: true, isBuffering: false, isLoaded: true, duration: 100, didJustFinish: false };

    await manager.playPodcast(podcastSource);
    emitStatus({ ...status, currentTime: 50 });
    expect(engine.setStandby).toHaveBeenLastCalledWith(null);
    emitStatus({ ...status, currentTime: 81 });
    expect(engine.setStandby).toHaveBeenLastCalledWith(radioSource);
    emitStatus({ ...status, currentTime: 82, isPlaying: false });
    expect(engine.setStandby).toHaveBeenLastCalledWith(null);
    emitStatus({ ...status, currentTime: 83 });
    expect(engine.setStandby).toHaveBeenLastCalledWith(radioSource);
    emitStatus({ ...status, currentTime: 20 });
    expect(engine.setStandby).toHaveBeenLastCalledWith(null);
  });

  it('returns to the live stream when an episode ends', async () => {
    const { engine, emitStatus } = createMockEngine();
    const { service } = createMockMetadataService();
    const progressStore = createMockProgressStore();
    // Default debounce: the automatic switch must not be swallowed by a recent tap.
    const manager = new AudioManager(engine, service, { progressStore, liveSource: radioSource });

    await manager.playPodcast(podcastSource);
    emitStatus({
      isPlaying: false,
      isBuffering: false,
      isLoaded: true,
      currentTime: 100,
      duration: 100,
      didJustFinish: true,
    });
    await jest.advanceTimersByTimeAsync(0);

    expect(progressStore.clearProgress).toHaveBeenCalledWith(podcastSource.url);
    expect(progressStore.saveProgress).not.toHaveBeenCalled();
    expect(engine.stop).not.toHaveBeenCalled();
    expect(engine.loadAndPlay).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: radioSource.id, isLiveStream: true }),
      expect.anything(),
      { showSeekForward: false, showSeekBackward: false },
      1
    );
    expect(manager.getSnapshot()).toMatchObject({
      isPlaying: true,
      currentTime: 0,
      duration: 0,
      currentSource: { id: radioSource.id },
    });
    expect(service.startPolling).toHaveBeenCalled();
  });

  it('recovers cleanly if loadAndPlay rejects', async () => {
    const { engine } = createMockEngine();
    const { service } = createMockMetadataService();
    engine.loadAndPlay.mockRejectedValueOnce(new Error('Stream unreachable'));
    const manager = new AudioManager(engine, service, { debounceMs: 0 });

    await manager.playRadio(radioSource);

    expect(manager.getSnapshot().isPlaying).toBe(false);
    expect(manager.getSnapshot().isBuffering).toBe(false);
    expect(service.stopPolling).toHaveBeenCalled();
  });

  it('uses Strapi hero artwork on Lock Screen instead of default placeholder logo and switches with track art', async () => {
    const { engine } = createMockEngine();
    const { service, setLastMetadata, emitMetadata } = createMockMetadataService();
    const heroUrl = 'https://api.webe.radio/uploads/hero-home.webp';
    const manager = new AudioManager(engine, service, { debounceMs: 0 });

    setLastMetadata({
      title: 'Diretta',
      artist: 'WeBe',
      coverUrl: 'https://webe.radio/images/logo-light.png',
      listeners: 3,
    });
    manager.setRadioFallbackArtwork(heroUrl);

    await manager.playRadio({
      ...radioSource,
      artwork: 'https://webe.radio/images/logo-light.png',
    });

    expect(engine.loadAndPlay).toHaveBeenCalledWith(
      expect.objectContaining({ artwork: heroUrl }),
      expect.objectContaining({ artworkUrl: heroUrl }),
      { showSeekForward: false, showSeekBackward: false },
      1
    );

    // Real track cover replaces hero fallback on Lock Screen
    emitMetadata({
      title: 'Song A',
      artist: 'Artist A',
      coverUrl: 'https://example.com/song-a.jpg',
    });
    expect(engine.updateNowPlaying).toHaveBeenLastCalledWith(
      expect.objectContaining({ artworkUrl: 'https://example.com/song-a.jpg' })
    );

    // Falling back to default placeholder restores hero fallback artwork
    emitMetadata({
      title: 'Station ID',
      artist: 'WeBe Radio',
      coverUrl: 'https://webe.radio/images/logo-dark.png',
    });
    expect(engine.updateNowPlaying).toHaveBeenLastCalledWith(
      expect.objectContaining({ artworkUrl: heroUrl })
    );
  });

  it('updates active radio Lock Screen artwork immediately when hero artwork arrives later', async () => {
    const { engine } = createMockEngine();
    const { service, setLastMetadata } = createMockMetadataService();
    const heroUrl = 'https://api.webe.radio/uploads/hero-home.webp';
    const manager = new AudioManager(engine, service, { debounceMs: 0 });

    setLastMetadata({
      title: '',
      artist: '',
      coverUrl: 'https://webe.radio/images/logo-light.png',
    });

    await manager.playRadio(radioSource);
    manager.setRadioFallbackArtwork(heroUrl);

    expect(manager.getSnapshot().currentSource?.artwork).toBe(heroUrl);
    expect(engine.updateNowPlaying).toHaveBeenCalledWith(
      expect.objectContaining({ artworkUrl: heroUrl })
    );
  });

  it('auto-reconnects live radio on stream drop with backoff (2s, 4s, 8s), resets on recovery, and stops after max retries', async () => {
    const { engine, emitStatus } = createMockEngine();
    const { service } = createMockMetadataService();
    const manager = new AudioManager(engine, service, {
      debounceMs: 0,
      reconnectBaseDelayMs: 2000,
      maxReconnectAttempts: 3,
    });

    await manager.playRadio(radioSource);
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 0,
      duration: 0,
      didJustFinish: false,
    });

    // Drop #1 -> schedules reconnect in 2000ms
    emitStatus({
      isPlaying: false,
      isBuffering: false,
      isLoaded: true,
      currentTime: 0,
      duration: 0,
      didJustFinish: true,
    });
    expect(manager.getSnapshot().isPlaying).toBe(true);
    expect(manager.getSnapshot().isBuffering).toBe(true);
    expect(engine.loadAndPlay).toHaveBeenCalledTimes(1);

    // All 3 reconnect attempts reject: 2s, 4s, 8s -> then stops cleanly
    engine.loadAndPlay.mockRejectedValue(new Error('Network down'));

    await jest.advanceTimersByTimeAsync(1999);
    expect(engine.loadAndPlay).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(engine.loadAndPlay).toHaveBeenCalledTimes(2);

    await jest.advanceTimersByTimeAsync(3999);
    expect(engine.loadAndPlay).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    expect(engine.loadAndPlay).toHaveBeenCalledTimes(3);

    await jest.advanceTimersByTimeAsync(7999);
    expect(engine.loadAndPlay).toHaveBeenCalledTimes(3);
    await jest.advanceTimersByTimeAsync(1);
    expect(engine.loadAndPlay).toHaveBeenCalledTimes(4);

    // Exhausted retries -> radio stops cleanly
    expect(manager.getSnapshot().isPlaying).toBe(false);
    expect(manager.getSnapshot().isBuffering).toBe(false);
    expect(engine.stop).toHaveBeenCalledWith(true);
  });

  it('resets reconnect attempts on recovery and cancels pending reconnect on stop()', async () => {
    const { engine, emitStatus } = createMockEngine();
    const { service } = createMockMetadataService();
    const manager = new AudioManager(engine, service, {
      debounceMs: 0,
      reconnectBaseDelayMs: 2000,
      maxReconnectAttempts: 3,
      stallTimeoutMs: 12000,
    });

    await manager.playRadio(radioSource);
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 0,
      duration: 0,
      didJustFinish: false,
    });

    // Stall for 12s triggers reconnect
    emitStatus({
      isPlaying: false,
      isBuffering: true,
      isLoaded: true,
      currentTime: 0,
      duration: 0,
      didJustFinish: false,
    });
    await jest.advanceTimersByTimeAsync(12000);
    // Attempt #1 fires at 2000ms and succeeds
    await jest.advanceTimersByTimeAsync(2000);
    expect(engine.loadAndPlay).toHaveBeenCalledTimes(2);
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 0,
      duration: 0,
      didJustFinish: false,
    });

    // Drop after recovery -> back off resets to 2000ms again
    emitStatus({
      isPlaying: false,
      isBuffering: false,
      isLoaded: true,
      currentTime: 0,
      duration: 0,
      didJustFinish: true,
    });
    // Cancel pending reconnect via stop() before 2000ms fires
    await manager.stop();
    await jest.advanceTimersByTimeAsync(5000);
    expect(engine.loadAndPlay).toHaveBeenCalledTimes(2);
    expect(manager.getSnapshot().isPlaying).toBe(false);
  });

  it('does not auto-reconnect when paused intentionally from Lock Screen', async () => {
    const { engine, emitStatus } = createMockEngine();
    const { service } = createMockMetadataService();
    const manager = new AudioManager(engine, service, {
      debounceMs: 0,
      reconnectBaseDelayMs: 2000,
      maxReconnectAttempts: 3,
      stallTimeoutMs: 12000,
    });

    await manager.playRadio(radioSource);
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 0,
      duration: 0,
      didJustFinish: false,
    });

    // External Lock Screen pause (not buffering, not didJustFinish)
    emitStatus({
      isPlaying: false,
      isBuffering: false,
      isLoaded: true,
      currentTime: 0,
      duration: 0,
      didJustFinish: false,
    });

    await jest.advanceTimersByTimeAsync(20000);
    expect(engine.loadAndPlay).toHaveBeenCalledTimes(1);
    expect(manager.getSnapshot().isPlaying).toBe(false);
  });

  it('auto-seeks to saved resume position once loaded without overwriting progress with 0', async () => {
    const { engine, emitStatus } = createMockEngine();
    const { service } = createMockMetadataService();
    const progressStore = createMockProgressStore(75);
    const manager = new AudioManager(engine, service, {
      debounceMs: 0,
      progressStore,
      progressSaveIntervalSeconds: 5,
    });

    await manager.playPodcast({
      ...podcastSource,
      metadata: {
        slug: 'episodio-1',
        description: 'Descrizione test',
        schools: 'ITT Marconi',
        podcastTitle: 'Podcast Marconi',
      },
    });

    // While waiting for load, initial state keeps saved position 75
    expect(manager.getSnapshot().currentTime).toBe(75);

    // Pre-load status with currentTime: 0 must NOT clobber saved position or save 0
    emitStatus({
      isPlaying: false,
      isBuffering: true,
      isLoaded: false,
      currentTime: 0,
      duration: 0,
      didJustFinish: false,
    });
    expect(manager.getSnapshot().currentTime).toBe(75);
    expect(engine.seekTo).not.toHaveBeenCalled();
    expect(progressStore.saveProgress).not.toHaveBeenCalled();

    // Once loaded with duration, AudioManager seeks to saved position (75s)
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 0,
      duration: 300,
      didJustFinish: false,
    });
    expect(engine.seekTo).toHaveBeenCalledWith(75);
    expect(manager.getSnapshot().currentTime).toBe(75);
    expect(manager.getSnapshot().duration).toBe(300);

    // Subsequent status update saves throttled progress
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 82,
      duration: 300,
      didJustFinish: false,
    });
    expect(progressStore.saveProgress).toHaveBeenCalledWith({
      episode: {
        audioUrl: podcastSource.url,
        title: podcastSource.title,
        description: 'Descrizione test',
        imageUrl: podcastSource.artwork,
        schools: 'ITT Marconi',
        podcastTitle: 'Podcast Marconi',
        slug: 'episodio-1',
      },
      positionSeconds: 82,
      durationSeconds: 300,
    });
  });

  it('throttles progress saves during playback, flushes on stop/seek/switch, and clears on finish', async () => {
    const { engine, emitStatus } = createMockEngine();
    const { service } = createMockMetadataService();
    const progressStore = createMockProgressStore(0);
    const manager = new AudioManager(engine, service, {
      debounceMs: 0,
      progressStore,
      progressSaveIntervalSeconds: 5,
    });

    await manager.playPodcast(podcastSource);
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 2,
      duration: 200,
      didJustFinish: false,
    });
    expect(progressStore.saveProgress).not.toHaveBeenCalled();

    // Passing 5s threshold triggers save
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 6,
      duration: 200,
      didJustFinish: false,
    });
    expect(progressStore.saveProgress).toHaveBeenCalledTimes(1);

    // Within 5s threshold -> throttled
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 9,
      duration: 200,
      didJustFinish: false,
    });
    expect(progressStore.saveProgress).toHaveBeenCalledTimes(1);

    // Explicit seekTo flushes immediately
    await manager.seekTo(45);
    expect(progressStore.saveProgress).toHaveBeenCalledTimes(2);
    expect(progressStore.saveProgress).toHaveBeenLastCalledWith(
      expect.objectContaining({ positionSeconds: 45 }),
    );

    // Pausing/stopping podcast flushes current position
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 47,
      duration: 200,
      didJustFinish: false,
    });
    await manager.stop();
    expect(progressStore.saveProgress).toHaveBeenCalledTimes(3);
    expect(progressStore.saveProgress).toHaveBeenLastCalledWith(
      expect.objectContaining({ positionSeconds: 47 }),
    );

    // Switching from paused podcast to radio flushes first
    await manager.playRadio(radioSource);
    expect(progressStore.saveProgress).toHaveBeenCalledTimes(4);

    // Playing podcast to completion clears saved progress
    const podcast2: AudioSource = {
      ...podcastSource,
      id: 'podcast-2',
      url: 'https://api.webe.radio/uploads/ep2.mp3',
    };
    await manager.playPodcast(podcast2);
    emitStatus({
      isPlaying: false,
      isBuffering: false,
      isLoaded: true,
      currentTime: 200,
      duration: 200,
      didJustFinish: true,
    });
    expect(progressStore.clearProgress).toHaveBeenCalledWith(podcast2.url);
  });

  it('calls pollIfStale on active radio status heartbeats only', async () => {
    const { engine, emitStatus } = createMockEngine();
    const { service } = createMockMetadataService();
    const manager = new AudioManager(engine, service, { debounceMs: 0 });

    await manager.playRadio(radioSource);

    // Paused heartbeat must not poll
    emitStatus({
      isPlaying: false,
      isBuffering: false,
      isLoaded: true,
      currentTime: 0,
      duration: 0,
      didJustFinish: false,
    });
    expect(service.pollIfStale).not.toHaveBeenCalled();

    // Playing radio heartbeat polls if stale
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 0,
      duration: 0,
      didJustFinish: false,
    });
    expect(service.pollIfStale).toHaveBeenCalledWith(10000);

    (service.pollIfStale as jest.Mock).mockClear();

    // Playing podcast heartbeat must not poll radio metadata
    await manager.playPodcast(podcastSource);
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 10,
      duration: 120,
      didJustFinish: false,
    });
    expect(service.pollIfStale).not.toHaveBeenCalled();
  });

  it('forwards native timed metadata only while radio is playing and manages setNativeSyncMode', async () => {
    const { engine, emitTimedMetadata } = createMockEngine({ supportsNativeTimedMetadata: true });
    const { service } = createMockMetadataService();
    const manager = new AudioManager(engine, service, { debounceMs: 0 });

    // Before radio starts -> ignored
    emitTimedMetadata('Ignored - Artist');
    expect(service.handleNativeTimedMetadata).not.toHaveBeenCalled();

    // Playing radio enables native sync mode and forwards events
    await manager.playRadio(radioSource);
    expect(service.setNativeSyncMode).toHaveBeenCalledWith(true);

    emitTimedMetadata('Live Song - Band - 2024 - Album');
    expect(service.handleNativeTimedMetadata).toHaveBeenCalledWith(
      'Live Song - Band - 2024 - Album',
    );

    // Stopping radio disables native sync mode and stops forwarding
    await manager.stop();
    expect(service.setNativeSyncMode).toHaveBeenCalledWith(false);

    (service.handleNativeTimedMetadata as jest.Mock).mockClear();
    emitTimedMetadata('Paused Song - Band');
    expect(service.handleNativeTimedMetadata).not.toHaveBeenCalled();

    // Switching to podcast also disables native sync mode
    (service.setNativeSyncMode as jest.Mock).mockClear();
    await manager.playRadio(radioSource);
    await manager.playPodcast(podcastSource);
    expect(service.setNativeSyncMode).toHaveBeenCalledWith(false);
    emitTimedMetadata('Podcast Ignored - Band');
    expect(service.handleNativeTimedMetadata).not.toHaveBeenCalled();
  });

  it('yields cleanly without clearing Lock Screen when external CarPlay playback starts', async () => {
    const { engine, emitExternalPlayback } = createMockEngine({
      supportsNativeTimedMetadata: true,
    });
    const { service } = createMockMetadataService();
    const manager = new AudioManager(engine, service, { debounceMs: 0 });

    await manager.playRadio(radioSource);
    expect(manager.getSnapshot().isPlaying).toBe(true);

    emitExternalPlayback();
    await Promise.resolve();

    expect(service.setNativeSyncMode).toHaveBeenCalledWith(false);
    expect(service.stopPolling).toHaveBeenCalled();
    expect(engine.stop).toHaveBeenCalledWith(false);
    expect(manager.getSnapshot().isPlaying).toBe(false);
  });

  it('clears Lock Screen when external Android Auto playback starts while radio is playing', async () => {
    const { engine, emitExternalPlayback } = createMockEngine({
      supportsNativeTimedMetadata: true,
      shouldClearLockScreenOnExternalYield: true,
    });
    const { service } = createMockMetadataService();
    const manager = new AudioManager(engine, service, { debounceMs: 0 });

    await manager.playRadio(radioSource);
    expect(manager.getSnapshot().isPlaying).toBe(true);

    emitExternalPlayback();
    await Promise.resolve();

    expect(service.setNativeSyncMode).toHaveBeenCalledWith(false);
    expect(service.stopPolling).toHaveBeenCalled();
    expect(engine.stop).toHaveBeenCalledWith(true);
    expect(manager.getSnapshot().isPlaying).toBe(false);
  });

  it('still calls engine.stop(true) on Android Auto yield even when phone player is paused or buffering', async () => {
    const { engine, emitExternalPlayback, emitStatus } = createMockEngine({
      supportsNativeTimedMetadata: true,
      shouldClearLockScreenOnExternalYield: true,
    });
    const { service } = createMockMetadataService();
    const manager = new AudioManager(engine, service, { debounceMs: 0 });

    // Even before playback starts (paused/idle), Android clears any stale AudioControlsService session.
    emitExternalPlayback();
    await Promise.resolve();
    expect(engine.stop).toHaveBeenCalledWith(true);

    engine.stop.mockClear();
    await manager.playRadio(radioSource);
    emitStatus({
      isPlaying: false,
      isBuffering: true,
      isLoaded: false,
      currentTime: 0,
      duration: 0,
      didJustFinish: false,
    });
    emitExternalPlayback();
    await Promise.resolve();

    expect(engine.stop).toHaveBeenCalledWith(true);
    expect(manager.getSnapshot().isPlaying).toBe(false);
    expect(manager.getSnapshot().isBuffering).toBe(false);
  });

  it('triggers stall recovery when radio stays isPlaying=true with isBuffering=true or frozen currentTime, using cache-busted URL', async () => {
    const { engine, emitStatus } = createMockEngine();
    const { service } = createMockMetadataService();
    const manager = new AudioManager(engine, service, {
      debounceMs: 0,
      reconnectBaseDelayMs: 2000,
      maxReconnectAttempts: 3,
      stallTimeoutMs: 12000,
    });

    await manager.playRadio(radioSource);
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 5,
      duration: 0,
      didJustFinish: false,
    });

    // Case A: player still reports isPlaying: true while isBuffering: true for 12s
    emitStatus({
      isPlaying: true,
      isBuffering: true,
      isLoaded: true,
      currentTime: 5,
      duration: 0,
      didJustFinish: false,
    });
    await jest.advanceTimersByTimeAsync(12000);
    await jest.advanceTimersByTimeAsync(2000);
    expect(engine.loadAndPlay).toHaveBeenCalledTimes(2);
    expect(engine.loadAndPlay.mock.calls[1][0].url).toMatch(/^https:\/\/stream\.webe\.radio\/live\?_r=\d+$/);

    // Recover playback with advancing currentTime
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 10,
      duration: 0,
      didJustFinish: false,
    });
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 10.5,
      duration: 0,
      didJustFinish: false,
    });

    // Case B: player reports isPlaying: true & isBuffering: false, but currentTime stays frozen at 10.5
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 10.5,
      duration: 0,
      didJustFinish: false,
    });
    await jest.advanceTimersByTimeAsync(6000);
    emitStatus({
      isPlaying: true,
      isBuffering: false,
      isLoaded: true,
      currentTime: 10.5,
      duration: 0,
      didJustFinish: false,
    });
    await jest.advanceTimersByTimeAsync(6000);
    await jest.advanceTimersByTimeAsync(2000);
    expect(engine.loadAndPlay).toHaveBeenCalledTimes(3);
    expect(engine.loadAndPlay.mock.calls[2][0].url).toMatch(/^https:\/\/stream\.webe\.radio\/live\?_r=\d+$/);
  });

  it('clears a podcast source via clearNonRadioSource without clearing live radio', async () => {
    const { engine } = createMockEngine();
    const { service } = createMockMetadataService();
    const manager = new AudioManager(engine, service, { debounceMs: 0 });

    await manager.playPodcast(podcastSource);
    await manager.stop();
    expect(manager.getSnapshot().currentSource?.id).toBe(podcastSource.id);

    await manager.clearNonRadioSource();
    expect(manager.getSnapshot().currentSource).toBeNull();
    expect(manager.getSnapshot().isPlaying).toBe(false);
    expect(manager.getSnapshot().currentTime).toBe(0);
    expect(engine.stop).toHaveBeenCalledWith(false);

    // Calling clearNonRadioSource while playing live radio leaves radio untouched
    await manager.playRadio(radioSource);
    await manager.clearNonRadioSource();
    expect(manager.getSnapshot().currentSource?.type).toBe('radio');
    expect(manager.getSnapshot().isPlaying).toBe(true);
  });
});
