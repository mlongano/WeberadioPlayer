import { setAudioModeAsync } from 'expo-audio';
import { ExpoAudioEngine } from '../ExpoAudioEngine';

jest.mock('expo-audio', () => ({
  createAudioPlayer: jest.fn(),
  setAudioModeAsync: jest.fn(() => Promise.resolve()),
}));
jest.mock('../../../../modules/webe-audio-bridge', () => ({ WeBeAudioBridge: {} }));

describe('ExpoAudioEngine', () => {
  it('takes persistent audio focus so the previous app does not resume when WeBe pauses', async () => {
    await new ExpoAudioEngine().initialize();
    expect(setAudioModeAsync).toHaveBeenCalledWith(
      expect.objectContaining({ interruptionMode: 'doNotMixPersistent', shouldPlayInBackground: true }),
    );
  });
});
