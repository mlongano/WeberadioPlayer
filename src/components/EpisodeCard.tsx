import { useCallback, useMemo } from 'react';
import Markdown from 'react-native-markdown-display';
import { Image, ScrollView, Share, StyleSheet, View } from 'react-native';
import { Button, IconButton, Text, useTheme } from 'react-native-paper';
import SeekBar from './SeekBar';
import { EpisodeCardProps } from '@/types';
import type { AudioSource } from '@/src/services/AudioManager';
import { useRadioPlayer } from '@/src/hooks/useRadioPlayer';

export default function EpisodeCard({
  title,
  description,
  audioUrl,
  imageUrl,
  slug,
  cardTitle = 'Benvenuto su WeBe Radio',
  cardSubtitle = 'Il fato ha voluto donarti questo episodio:',
}: EpisodeCardProps) {
  const {
    currentSource,
    isPlaying: isPlayerPlaying,
    isBuffering,
    currentTime,
    duration,
    playPodcast,
    stop,
    seekTo,
  } = useRadioPlayer();
  const isCurrentEpisode = currentSource?.url === audioUrl;
  const isPlaying = isPlayerPlaying && isCurrentEpisode;
  const isEpisodeBuffering = isPlaying && isBuffering;

  function seek(time: number) {
    if (isCurrentEpisode) {
      void seekTo(time);
    }
  }

  async function togglePlayback() {
    const episodeSource: AudioSource = {
      id: `episode-${slug || title}`,
      url: audioUrl,
      title: title,
      artist: cardTitle,
      artwork: imageUrl,
      type: 'episode',
      isLiveStream: false,
    };

    if (isPlaying) {
      await stop();
    } else {
      await playPodcast(episodeSource);
    }
  }

  const handleShare = useCallback(async () => {
    const shareUrl = slug ? `https://webe.radio/episodes/${slug}` : 'https://webe.radio';
    try {
      await Share.share({
        message: `${title} - Ascolta su WeBe Radio: ${shareUrl}`,
        url: shareUrl,
      });
    } catch (error) {
      if (__DEV__) console.log('Share error:', error);
    }
  }, [slug, title]);

  const theme = useTheme();
  const styles = useMemo(() => StyleSheet.create({
    container: {
      flex: 1,
      paddingLeft: 16,
      paddingRight: 16,
      paddingTop: 10,
      paddingBottom: 10,
      backgroundColor: theme.colors.background,
      color: theme.colors.onBackground,
      marginBottom: 0,
    },
    contentContainer: {
      paddingBottom: 24,
    },
    image: {
      width: '100%',
      height: 400,
      borderRadius: 20,
      resizeMode: 'cover',
    },
    title: {
      fontSize: 28,
      fontWeight: 'bold',
      marginBottom: 10,
    },
    titlePodcast: {
      fontSize: 24,
      fontWeight: 'bold',
      marginBottom: 10,
    },
    description: {
      fontSize: 16,
      marginBottom: 20,
      fontStyle: 'italic',
    },
    controlsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      marginTop: 10,
      marginBottom: 10,
    },
    playButton: {
      flex: 1,
    },
    shareButton: {
      marginBottom: 20,
      alignSelf: 'flex-start',
    },
    subtitle: {
      fontSize: 16,
      marginBottom: 30,
    },
    section: {
      marginBottom: 30,
    },
    sectionTitle: {
      fontSize: 18,
      fontWeight: 'bold',
      marginBottom: 10,
    },
  }), [theme.colors.background, theme.colors.onBackground]);

  const markdownStyle = useMemo(() => ({
    body: {
      backgroundColor: theme.colors.background,
      color: theme.colors.onBackground,
      fontSize: 12,
      marginBottom: 20,
    },
  }), [theme.colors.background, theme.colors.onBackground]);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
      <Text style={styles.title}>{cardTitle}</Text>
      <Text style={styles.subtitle}>{cardSubtitle}</Text>
      <Image
        source={{ uri: `${imageUrl}` }}
        style={{
          width: 300,
          height: 300,
          backgroundColor: '#6b21a8',
          borderRadius: 20,
          alignSelf: 'center',
        }}
      />
      <SeekBar
        onSeek={seek}
        trackLength={isCurrentEpisode ? duration : 0}
        onSlidingStart={() => {}}
        currentPosition={isCurrentEpisode ? currentTime : 0}
        theme={theme}
      />

      <View style={styles.controlsRow}>
        <IconButton
          icon="rewind-10"
          size={28}
          iconColor={theme.colors.primary}
          disabled={!isCurrentEpisode}
          onPress={() => seek(Math.max(0, currentTime - 10))}
          accessibilityLabel="Indietro di 10 secondi"
        />
        <Button
          style={styles.playButton}
          mode="contained"
          loading={isEpisodeBuffering}
          onPress={togglePlayback}
          icon={isPlaying ? 'pause' : 'play'}
          accessibilityLabel={isPlaying ? `Metti in pausa ${title}` : `Riproduci ${title}`}
        >
          {isPlaying ? 'Pausa' : 'Play'}
        </Button>
        <IconButton
          icon="fast-forward-10"
          size={28}
          iconColor={theme.colors.primary}
          disabled={!isCurrentEpisode}
          onPress={() =>
            seek(duration > 0 ? Math.min(duration, currentTime + 10) : currentTime + 10)
          }
          accessibilityLabel="Avanti di 10 secondi"
        />
      </View>

      <Button
        style={styles.shareButton}
        mode="outlined"
        icon="share-variant"
        compact
        onPress={handleShare}
        accessibilityLabel={`Condividi episodio ${title}`}
      >
        Condividi
      </Button>

      <Text style={styles.titlePodcast} variant="titleMedium">
        {title}
      </Text>
      <Markdown style={markdownStyle}>
        {description ?? ''}
      </Markdown>
    </ScrollView>
  );
}
