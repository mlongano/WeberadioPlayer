import { Platform } from 'react-native';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { ExpoAudioEngine } from '../ExpoAudioEngine';
import { AudioSource } from '../AudioEngine';

jest.mock('expo-audio', () => ({
  createAudioPlayer: jest.fn(),
  setAudioModeAsync: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../../../modules/webe-audio-bridge', () => ({
  WeBeAudioBridge: {
    addTimedMetadataListener: jest.fn(() => ({ remove: jest.fn() })),
    addCarPlayPlaybackListener: jest.fn(() => ({ remove: jest.fn() })),
    notifyAppPlaybackStarted: jest.fn(),
    registerAppPlayer: jest.fn(),
    attachLiveMetadata: jest.fn(),
    detachLiveMetadata: jest.fn(),
  },
}));

function createMockPlayer() {
  const player = {
    volume: 1,
    playing: false,
    isBuffering: false,
    emit: (_status: object) => {},
    addListener: jest.fn((_event: string, listener: (status: object) => void) => {
      player.emit = listener;
      return { remove: jest.fn() };
    }),
    play: jest.fn(() => {
      player.playing = true;
    }),
    pause: jest.fn(() => {
      player.playing = false;
    }),
    replace: jest.fn(),
    setActiveForLockScreen: jest.fn(),
    updateLockScreenMetadata: jest.fn(),
  };
  return player;
}

const live: AudioSource = {
  id: 'live',
  url: 'https://example.com/live.m3u8',
  title: 'Live',
  artist: 'WeBe',
  type: 'radio',
  isLiveStream: true,
};
const episode: AudioSource = {
  id: 'episode',
  url: 'https://example.com/episode.mp3',
  title: 'Episode',
  artist: 'WeBe',
  type: 'episode',
};

describe('ExpoAudioEngine', () => {
  const originalOS = Platform.OS;
  let players: ReturnType<typeof createMockPlayer>[];

  beforeEach(() => {
    players = [];
    (createAudioPlayer as jest.Mock).mockReset().mockImplementation(() => {
      const player = createMockPlayer();
      players.push(player);
      return player;
    });
  });

  afterEach(() => {
    Platform.OS = originalOS;
  });

  async function playEpisodeWithStandby() {
    const engine = new ExpoAudioEngine();
    await engine.loadAndPlay(episode, { title: 'Episode' }, undefined, 0.8);
    engine.setStandby(live);
    engine.setStandby(live);
    return engine;
  }

  it('takes persistent audio focus so the previous app does not resume when WeBe pauses', async () => {
    await new ExpoAudioEngine().initialize();
    expect(setAudioModeAsync).toHaveBeenCalledWith(
      expect.objectContaining({ interruptionMode: 'doNotMixPersistent', shouldPlayInBackground: true }),
    );
  });

  it('on iOS hands over to the silent live standby without reloading it', async () => {
    Platform.OS = 'ios';
    const engine = await playEpisodeWithStandby();
    const [main, standby] = players;
    expect(players).toHaveLength(2);
    expect(standby.replace).toHaveBeenCalledTimes(1);
    expect(standby.volume).toBe(0);
    expect(standby.playing).toBe(true);
    expect(main.playing).toBe(true);

    const onStatus = jest.fn();
    engine.subscribeStatus(onStatus);
    standby.emit({ playing: true });
    expect(onStatus).not.toHaveBeenCalled();

    await engine.loadAndPlay(live, { title: 'Live' }, undefined, 0.8);
    expect(standby.replace).toHaveBeenCalledTimes(1);
    expect(standby.pause).not.toHaveBeenCalled();
    expect(standby.volume).toBeCloseTo(0.8 * 0.316, 3);
    expect(main.playing).toBe(false);
    expect(main.replace).toHaveBeenLastCalledWith(null);

    main.emit({ playing: false });
    expect(onStatus).not.toHaveBeenCalled();
    standby.emit({ playing: true });
    expect(onStatus).toHaveBeenCalledTimes(1);
  });

  it('on iOS silences the standby when the episode is paused', async () => {
    Platform.OS = 'ios';
    const engine = await playEpisodeWithStandby();
    await engine.pause();
    expect(players[1].playing).toBe(false);
    expect(players[1].replace).toHaveBeenLastCalledWith(null);
  });

  it('on iOS reloads the live stream if the standby is not running', async () => {
    Platform.OS = 'ios';
    const engine = await playEpisodeWithStandby();
    players[1].playing = false;
    await engine.loadAndPlay(live, { title: 'Live' });
    expect(players[0].replace).toHaveBeenLastCalledWith(expect.objectContaining({ uri: live.url }));
    expect(players[0].playing).toBe(true);
  });

  it('lowers the live stream by 10 dB to match the episodes', async () => {
    const engine = new ExpoAudioEngine();
    await engine.loadAndPlay(episode, { title: 'Episode' }, undefined, 1);
    expect(players[0].volume).toBe(1);

    await engine.loadAndPlay(live, { title: 'Live' }, undefined, 1);
    expect(players[0].volume).toBeCloseTo(0.316, 3);
    await engine.setVolume(0.5);
    expect(players[0].volume).toBeCloseTo(0.158, 3);
    await engine.resume();
    expect(players[0].volume).toBeCloseTo(0.158, 3);

    await engine.loadAndPlay(episode, { title: 'Episode' });
    expect(players[0].volume).toBe(0.5);
  });

  it('does not use a standby on Android', async () => {
    Platform.OS = 'android';
    await playEpisodeWithStandby();
    expect(players).toHaveLength(1);
  });
});
