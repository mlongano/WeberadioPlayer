import React from 'react';
import { MD3LightTheme } from 'react-native-paper';
import { act, create, ReactTestRenderer } from 'react-test-renderer';
import VolumeControl from '../VolumeControl';
import LiveProgressBar from '../LiveProgressBar';

jest.mock('@expo/vector-icons/MaterialIcons', () => 'Icon');
jest.mock('@react-native-community/slider', () => 'Slider');

describe('Player', () => {
  let screen: ReactTestRenderer;
  afterEach(() => {
    act(() => screen?.unmount());
  });

  it('restores the last audible level after muting', () => {
    const setVolume = jest.fn();
    act(() => {
      screen = create(<VolumeControl volume={0.28} setVolume={setVolume} />);
    });
    screen.root.findByProps({ accessibilityRole: 'button' }).props.onPress();
    expect(setVolume).toHaveBeenCalledWith(0);
    act(() => screen.update(<VolumeControl volume={0} setVolume={setVolume} />));
    const button = screen.root.findByProps({ accessibilityRole: 'button' });
    expect(button.props.accessibilityLabel).toBe('Riattiva audio');
    button.props.onPress();
    expect(setVolume).toHaveBeenLastCalledWith(0.28);
  });

  it('keeps the live status visible without inventing track timing', () => {
    act(() => {
      screen = create(<LiveProgressBar theme={MD3LightTheme} isPlaying isBuffering={false} />);
    });
    expect(screen.root.findAllByProps({ accessibilityRole: 'progressbar' })).toHaveLength(0);
    expect(screen.root.findAllByProps({ children: 'In ascolto' }).length).toBeGreaterThan(0);
  });

  it.each([
    [false, false, 'Ascolta la diretta'],
    [true, true, 'Connessione…'],
    [true, false, 'In ascolto'],
  ] as const)('shows the live status for playback=%s, buffering=%s', (isPlaying, isBuffering, label) => {
    act(() => {
      screen = create(
        <LiveProgressBar theme={MD3LightTheme} startedAt={Date.now() - 15000}
          durationSec={180} isPlaying={isPlaying} isBuffering={isBuffering} />,
      );
    });
    expect(screen.root.findByProps({ accessibilityRole: 'progressbar' }).props.accessibilityValue.max).toBe(180);
    expect(screen.root.findAllByProps({ children: label }).length).toBeGreaterThan(0);
  });
});
