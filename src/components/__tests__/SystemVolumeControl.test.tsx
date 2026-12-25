import React from 'react';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import { WeBeAudioBridge } from '../../../modules/webe-audio-bridge';
import SystemVolumeControl from '../SystemVolumeControl';

jest.mock('@expo/vector-icons/MaterialIcons', () => 'Icon');
jest.mock('@react-native-community/slider', () => 'Slider');
jest.mock('react-native/Libraries/Utilities/Platform', () => ({
  __esModule: true,
  default: { OS: 'android', select: (options: Record<string, unknown>) => options.android ?? options.default },
}));
jest.mock('../../../modules/webe-audio-bridge', () => ({
  WeBeAudioBridge: {
    getSystemVolume: jest.fn(),
    setSystemVolume: jest.fn(),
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

  it('falls back to the player volume without the native module', () => {
    bridge.getSystemVolume.mockReturnValue(null);
    render();
    expect(slider().props.value).toBe(0.9);
    slider().props.onValueChange(0.3);
    expect(setPlayerVolume).toHaveBeenCalledWith(0.3);
    expect(bridge.setSystemVolume).not.toHaveBeenCalled();
  });
});
