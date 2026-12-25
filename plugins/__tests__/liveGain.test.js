const fs = require('fs');
const path = require('path');

const read = (...parts) => fs.readFileSync(path.resolve(__dirname, '..', '..', ...parts), 'utf8');

describe('live stream gain in the car', () => {
  it('matches the -10 dB used by the app on both platforms', () => {
    const app = read('src/services/audio/ExpoAudioEngine.ts');
    expect(app).toContain('Math.pow(10, -10 / 20)');
    expect(read('modules/webe-audio-bridge/ios/WeBeCarPlayModels.swift')).toContain('liveGain: Float = 0.316');
    expect(read('plugins/android-auto/java/radio/webe/app/auto/WeBeAutoModels.kt')).toContain('LIVE_GAIN = 0.316f');
  });
});
