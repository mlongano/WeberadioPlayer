import React from 'react';
import { Platform } from 'react-native';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { WeBeAudioBridge } from '../../../modules/webe-audio-bridge';
import SystemVolumeControl from '../SystemVolumeControl';

jest.mock('@expo/vector-icons/MaterialIcons', () => 'Icon');
jest.mock('@react-native-community/slider', () => 'Slider');
jest.mock('../AppleVolumeSlider', () => 'AppleVolumeSlider');
jest.mock('react-native/Libraries/Utilities/Platform', () => ({
  __esModule: true,
  default: { OS: 'android', select: (options: Record<string, unknown>) => options.android ?? options.default },
}));
jest.mock('../../../modules/webe-audio-bridge', () => ({
  WeBeAudioBridge: {
    getSystemVolume: jest.fn(),
    setSystemVolume: jest.fn(),
    setSystemMuted: jest.fn(),
    addSystemVolumeListener: jest.fn(),
  },
}));

const bridge = jest.mocked(WeBeAudioBridge);

describe('SystemVolumeControl', () => {
  let screen: ReactTestRenderer;
  let notify: () => void;
  const setPlayerVolume = jest.fn();
  const slider = () => screen.root.findByProps({ accessibilityLabel: 'Volume' });
  const render = () => act(() => {
    screen = create(<SystemVolumeControl playerVolume={0.9} setPlayerVolume={setPlayerVolume} />);
  });

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    bridge.addSystemVolumeListener.mockImplementation((listener) => {
      notify = () => listener(0);
      return { remove: jest.fn() };
    });
  });
  afterEach(() => {
    act(() => screen.unmount());
    jest.useRealTimers();
  });

  it('follows the side buttons of the phone', () => {
    bridge.getSystemVolume.mockReturnValue(0.4);
    render();
    expect(slider().props.value).toBe(0.4);
    bridge.getSystemVolume.mockReturnValue(0.6);
    act(() => notify());
    expect(slider().props.value).toBe(0.6);
  });

  it('changes the phone volume and settles on the real step after the drag', () => {
    bridge.getSystemVolume.mockReturnValue(0.4);
    render();
    bridge.getSystemVolume.mockReturnValue(0.48);
    act(() => {
      slider().props.onValueChange(0.5);
      notify();
    });
    expect(bridge.setSystemVolume).toHaveBeenCalledWith(0.5);
    expect(setPlayerVolume).not.toHaveBeenCalled();
    expect(slider().props.value).toBe(0.5);
    act(() => jest.advanceTimersByTime(500));
    expect(slider().props.value).toBe(0.48);
  });

  it('uses the mute of the phone, and leaves zero when the slider was there', () => {
    const press = (label: string) =>
      act(() => screen.root.findByProps({ accessibilityLabel: label }).props.onPress());
    bridge.getSystemVolume.mockReturnValue(0.4);
    render();
    bridge.setSystemMuted.mockReturnValue(0);
    press('Silenzia');
    expect(bridge.setSystemMuted).toHaveBeenLastCalledWith(true);
    expect(slider().props.value).toBe(0);
    bridge.setSystemMuted.mockReturnValue(0.4);
    press('Riattiva audio');
    expect(bridge.setSystemMuted).toHaveBeenLastCalledWith(false);
    expect(slider().props.value).toBe(0.4);
    expect(bridge.setSystemVolume).not.toHaveBeenCalled();

    bridge.setSystemMuted.mockReturnValue(0);
    press('Silenzia');
    press('Riattiva audio');
    expect(bridge.setSystemVolume).toHaveBeenLastCalledWith(0.4);
  });

  it('falls back to the player volume without the native module', () => {
    bridge.getSystemVolume.mockReturnValue(null);
    render();
    expect(slider().props.value).toBe(0.9);
    slider().props.onValueChange(0.3);
    expect(setPlayerVolume).toHaveBeenCalledWith(0.3);
    expect(bridge.setSystemVolume).not.toHaveBeenCalled();
  });

  describe('on iOS, where apps cannot set the device volume', () => {
    const control = (playerVolume: number) => (
      <SystemVolumeControl playerVolume={playerVolume} setPlayerVolume={setPlayerVolume} />
    );
    beforeEach(() => {
      Platform.OS = 'ios';
      bridge.getSystemVolume.mockReturnValue(0.4);
      act(() => { screen = create(control(1)); });
    });
    afterEach(() => { Platform.OS = 'android'; });

    it('mutes and unmutes the player from the icon', () => {
      act(() => screen.root.findByProps({ accessibilityLabel: 'Silenzia' }).props.onPress());
      expect(setPlayerVolume).toHaveBeenLastCalledWith(0);
      act(() => screen.update(control(0)));
      act(() => screen.root.findByProps({ accessibilityLabel: 'Riattiva audio' }).props.onPress());
      expect(setPlayerVolume).toHaveBeenLastCalledWith(1);
      expect(bridge.setSystemVolume).not.toHaveBeenCalled();
    });

    it('unmutes when the device volume goes up, not down', () => {
      act(() => screen.update(control(0)));
      bridge.getSystemVolume.mockReturnValue(0.3);
      act(() => notify());
      expect(setPlayerVolume).not.toHaveBeenCalled();
      bridge.getSystemVolume.mockReturnValue(0.4);
      act(() => notify());
      expect(setPlayerVolume).toHaveBeenLastCalledWith(1);
    });
  });
});
