import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import Icon from '@expo/vector-icons/MaterialIcons';
import { useRouter } from 'expo-router';

import { useRadioPlayer } from '@/src/hooks/useRadioPlayer';
import useSongMetadata from '@/src/hooks/useSongMetadata';
import { fetchHeroConfig } from '@/src/api/fetch';
import { isDefaultCoverUrl } from '@/src/services/IcecastMetadataService';

interface MiniPlayerProps {
  currentRouteName?: string;
}

/**
 * Compact persistent playback bar displayed above the tab bar on secondary tabs
 * whenever a live radio stream or podcast episode is loaded.
 */
export default function MiniPlayer({ currentRouteName }: MiniPlayerProps) {
  const theme = useTheme();
  const router = useRouter();
  const { currentSource, isPlaying, isBuffering, togglePlay } = useRadioPlayer();
  const { songMetadata, cover } = useSongMetadata();
  const [heroCover, setHeroCover] = useState<string | undefined>(undefined);

  useEffect(() => {
    let mounted = true;
    fetchHeroConfig()
      .then((cfg) => {
        if (mounted && cfg.images.home_page) {
          setHeroCover(cfg.images.home_page);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        wrapper: {
          height: 60,
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 12,
          backgroundColor: theme.colors.elevation?.level2 ?? theme.colors.surfaceVariant,
          borderTopWidth: 1,
          borderTopColor: theme.colors.outlineVariant,
        },
        mainTouch: {
          flex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          paddingRight: 10,
        },
        artwork: {
          width: 42,
          height: 42,
          borderRadius: 8,
          backgroundColor: theme.colors.surface,
        },
        textCol: {
          flex: 1,
          marginLeft: 10,
        },
        title: {
          fontSize: 13,
          fontWeight: '700',
          color: theme.colors.onSurface,
        },
        subtitleRow: {
          flexDirection: 'row',
          alignItems: 'center',
          marginTop: 2,
        },
        liveDot: {
          width: 6,
          height: 6,
          borderRadius: 3,
          backgroundColor: theme.colors.primary,
          marginRight: 5,
        },
        subtitle: {
          fontSize: 11,
          color: theme.colors.onSurfaceVariant,
          flexShrink: 1,
        },
        actionBtn: {
          width: 44,
          height: 44,
          borderRadius: 22,
          borderWidth: 1,
          borderColor: theme.colors.primary,
          alignItems: 'center',
          justifyContent: 'center',
        },
      }),
    [theme],
  );

  if (!currentSource || currentRouteName === 'index') {
    return null;
  }

  const isRadio = currentSource.type === 'radio' || Boolean(currentSource.isLiveStream);

  const artworkUrl = isRadio
    ? (!isDefaultCoverUrl(songMetadata.coverUrl)
        ? songMetadata.coverUrl
        : heroCover || currentSource.artwork || cover)
    : currentSource.artwork || heroCover || cover;

  const title = isRadio
    ? songMetadata.title || 'WeBe Radio · Diretta live'
    : currentSource.title;

  const subtitle = isBuffering && isPlaying
    ? 'Connessione in corso…'
    : isRadio
      ? songMetadata.artist || (isPlaying ? 'In diretta' : 'Diretta live')
      : currentSource.artist || 'Podcast';

  return (
    <View style={styles.wrapper}>
      <TouchableOpacity
        style={styles.mainTouch}
        onPress={() => router.navigate('/')}
        accessibilityRole="button"
        accessibilityLabel={`Apri il player: ${title}`}
      >
        <Image source={{ uri: artworkUrl }} style={styles.artwork} resizeMode="cover" />
        <View style={styles.textCol}>
          <Text style={styles.title} numberOfLines={1} ellipsizeMode="tail">
            {title}
          </Text>
          <View style={styles.subtitleRow}>
            {isRadio && isPlaying && !isBuffering ? <View style={styles.liveDot} /> : null}
            <Text style={styles.subtitle} numberOfLines={1} ellipsizeMode="tail">
              {subtitle}
            </Text>
          </View>
        </View>
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.actionBtn}
        onPress={() => {
          void togglePlay();
        }}
        accessibilityRole="button"
        accessibilityLabel={
          isPlaying
            ? isBuffering
              ? 'Connessione in corso, tocca per fermare'
              : 'Ferma riproduzione'
            : 'Riprendi riproduzione'
        }
      >
        {isPlaying && isBuffering ? (
          <ActivityIndicator size="small" color={theme.colors.primary} />
        ) : (
          <Icon
            name={isPlaying ? 'pause' : 'play-arrow'}
            size={26}
            color={theme.colors.primary}
          />
        )}
      </TouchableOpacity>
    </View>
  );
}
