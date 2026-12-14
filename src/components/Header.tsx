import { Text, View } from "react-native";
import Icon from '@expo/vector-icons/MaterialCommunityIcons';

interface Props {
  titleSize: number;
  color: string;
}

export default function Header({ titleSize, color }: Props) {
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'center',
        alignItems: 'center',
        marginTop: 10,
        marginBottom: 6,
      }}
      accessibilityRole="header"
      accessibilityLabel="WeBe Radio"
    >
      <Icon
        name="radio-tower"
        color={color}
        size={titleSize}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      />
      <Text
        style={{
          color: color,
          fontSize: titleSize,
          fontWeight: 'bold',
          marginTop: 0,
          marginHorizontal: 6,
        }}
      >
        WeBe Radio
      </Text>
      <Icon
        name="radio-tower"
        color={color}
        size={titleSize}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      />
    </View>
  );
}
