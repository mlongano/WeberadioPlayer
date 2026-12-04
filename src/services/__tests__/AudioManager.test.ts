import { AudioManager, MetadataServiceAdapter } from '../AudioManager';
import {
  AudioEngine,
  AudioEngineStatus,
  AudioSource,
} from '../audio/AudioEngine';
import { SongMetadata } from '../IcecastMetadataService';

function createMockEngine() {
  let statusListener: ((status: AudioEngineStatus) => void) | null = null;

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
    dispose: jest.fn(),
  };

  return {
    engine,
    emitStatus: (status: AudioEngineStatus) => {
      statusListener?.(status);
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
      0.5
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
      0.5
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
});
