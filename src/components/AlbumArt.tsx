import React, { useMemo } from 'react';

import {
  View,
  StyleSheet,
  Image,
  TouchableOpacity,
  useWindowDimensions,
} from 'react-native';

interface Props {
  url: string;
  onPress?: () => void;
}

const AlbumArt: React.FC<Props> = ({
  url,
  onPress
}) => {
  const { width, height } = useWindowDimensions();
  const styles = useMemo(() => {
    const imageSize = Math.min(width - 48, Math.round(height * 0.30), 260);
    return StyleSheet.create({
      container: {
        paddingLeft: 24,
        paddingRight: 24,
      },
      image: {
        width: imageSize,
        height: imageSize,
        resizeMode: 'contain',
        alignSelf: 'center',
      },
    });
  }, [width, height]);

  return (
    <View style={styles.container}>
      <TouchableOpacity
        onPress={onPress}
        accessibilityRole="image"
        accessibilityLabel="Copertina album"
      >
        <Image
          key={url}
          style={styles.image}
          source={{ uri: url }}
          accessible={true}
          accessibilityLabel="Copertina album"
        />
      </TouchableOpacity>
    </View>
  );
};

export default AlbumArt;
