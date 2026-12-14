import Slider from "@react-native-community/slider";
import { Text, View } from "react-native";
import { MD3Theme } from "react-native-paper";
import Icon from '@expo/vector-icons/MaterialIcons';
import React from "react";

interface Props {
  volume: number;
  setVolume: (volume: number) => void;
  volumeDown: () => void;
  volumeUp: () => void;
  toggleMute: () => void;
  theme: MD3Theme;
}
export default function VolumeControl(
  { volume, setVolume, volumeDown, volumeUp, toggleMute, theme }: Props
): React.JSX.Element {
  return (
    <View style={{ flexDirection: 'row', }} >
      <Text
        style={{ color: theme.colors.primary, fontSize: 10, fontWeight: 'bold', marginTop: 10, marginLeft: 15, marginRight: 0, width: 20 }}
        accessibilityLabel={`Volume ${Math.round(volume * 100)} percento`}
      >{Math.round(volume * 100)}</Text>
      <Slider
        minimumValue={0}
        maximumValue={1}
        step={0.01}
        onValueChange={setVolume}
        value={volume}
        style={{ flex: 1, marginLeft: 0, marginRight: 10, marginTop: 10, marginBottom: 10 }}
        minimumTrackTintColor={theme.colors.primary}
        maximumTrackTintColor={theme.colors.surfaceVariant}
        thumbTintColor={theme.colors.primary}
        accessibilityLabel="Volume"
      />
      <Icon.Button name='volume-down' color={theme.colors.primary} backgroundColor={'transparent'} size={20}
        onPress={volumeDown} accessibilityLabel="Diminuisci volume" />
      <Icon.Button name='volume-off' color={theme.colors.primary} backgroundColor={'transparent'} size={20}
        onPress={toggleMute} accessibilityLabel="Silenzia" />
      <Icon.Button name='volume-up' color={theme.colors.primary} backgroundColor={'transparent'} size={20}
        onPress={volumeUp} accessibilityLabel="Aumenta volume" />

    </View>
  )
}
