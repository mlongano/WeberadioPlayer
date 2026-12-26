import React, { useCallback, useMemo } from 'react';
import Markdown from 'react-native-markdown-display';
import { Pressable, RefreshControlProps, ScrollView, Share, StyleSheet, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { useAppTheme } from '../theme/themes';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import AlbumArt from './AlbumArt';
import Controls from './Controls';
import SeekBar from './SeekBar';
import SystemVolumeControl from './SystemVolumeControl';
import TrackDetails from './TrackDetails';
import { EpisodeCardProps } from '@/types';
import type { AudioSource } from '@/src/services/AudioManager';
import { useRadioPlayer } from '@/src/hooks/useRadioPlayer';
import { useEpisodeStorage } from '@/src/hooks/useEpisodeStorage';
import { useReduceMotion } from '@/src/hooks/useReduceMotion';
import { MIN_RESUME_SECONDS } from '@/src/services/EpisodeStorageService';
import { formatDuration } from '@/src/utils/helpers';

type Props = EpisodeCardProps & {
  /** Small coloured label above the episode title. */
  eyebrow?: string;
  /** Rendered above the artwork, inside the scroll view. */
  header?: React.ReactNode;
  refreshControl?: React.ReactElement<RefreshControlProps>;
};

type ActionProps = {
  icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
  disabled?: boolean;
  active?: boolean;
};

function Action({ icon, label, accessibilityLabel, onPress, disabled, active }: ActionProps) {
  const { colors } = useAppTheme();
  const tint = disabled ? colors.onSurfaceDisabled : active ? colors.onPrimary : colors.primary;
  return (
    <Pressable
      style={({ pressed }) => [styles.action, { opacity: pressed ? 0.6 : 1 }]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, selected: active }}
      hitSlop={4}
    >
      <View style={[styles.actionIcon, {
        backgroundColor: active ? colors.primary : colors.accentSurface,
      }]}>
        <MaterialCommunityIcons name={icon} size={24} color={tint} />
      </View>
      <Text style={[styles.actionLabel, { color: disabled ? colors.onSurfaceDisabled : colors.onSurfaceVariant }]}>
        {label}
      </Text>
    </Pressable>
  );
}

export default function EpisodeCard({
  title,
  description,
  audioUrl,
  imageUrl,
  slug,
  cardTitle = 'WeBe Radio',
  cardSubtitle = '',
  eyebrow = 'Podcast',
  header,
  refreshControl,
}: Props) {
  const {
    currentSource,
    isPlaying: isPlayerPlaying,
    isBuffering,
    currentTime,
    duration,
    playPodcast,
    stop,
    seekTo,
    volume,
    setVolume,
  } = useRadioPlayer();
  const theme = useTheme();
  const { colors } = theme;
  const reduceMotion = useReduceMotion();
  const { getProgress, isFavorite, toggleFavorite } = useEpisodeStorage();
  const savedProgress = getProgress(audioUrl);
  const favorited = isFavorite(audioUrl);
  const isCurrentEpisode = currentSource?.url === audioUrl;
  const isPlaying = isPlayerPlaying && isCurrentEpisode;
  const displayedPosition = isCurrentEpisode
    ? currentTime
    : (savedProgress?.positionSeconds ?? 0);
  const displayedDuration = isCurrentEpisode
    ? duration
    : (savedProgress?.durationSeconds ?? 0);
  const resumeAt =
    !isPlaying && !isCurrentEpisode && savedProgress && savedProgress.positionSeconds >= MIN_RESUME_SECONDS
      ? formatDuration(savedProgress.positionSeconds)
      : null;

  function seek(time: number) {
    if (isCurrentEpisode) {
      void seekTo(time);
    }
  }

  async function togglePlayback() {
    const episodeSource: AudioSource = {
      id: `episode-${slug || audioUrl || title}`,
      url: audioUrl,
      title: title,
      artist: cardTitle,
      artwork: imageUrl,
      type: 'episode',
      isLiveStream: false,
      metadata: {
        slug: slug ?? '',
        description: description ?? '',
        schools: cardSubtitle,
        podcastTitle: cardTitle,
      },
    };

    if (isPlaying) {
      await stop();
    } else {
      await playPodcast(episodeSource);
    }
  }

  const handleToggleFavorite = useCallback(() => {
    toggleFavorite({
      audioUrl,
      title,
      description: description ?? '',
      imageUrl,
      schools: cardSubtitle,
      podcastTitle: cardTitle,
      ...(slug ? { slug } : {}),
    });
  }, [toggleFavorite, audioUrl, title, description, imageUrl, cardSubtitle, cardTitle, slug]);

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

  const markdownStyle = useMemo(() => ({
    body: { color: colors.onSurfaceVariant, fontSize: 15, lineHeight: 22 },
    link: { color: colors.primary },
  }), [colors.onSurfaceVariant, colors.primary]);

  const playLabel = isPlaying
    ? `Metti in pausa ${title}`
    : resumeAt
      ? `Riprendi ${title} da ${resumeAt}`
      : `Riproduci ${title}`;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={styles.content}
      refreshControl={refreshControl}
    >
      {header}
      <AlbumArt url={imageUrl} reduceMotion={reduceMotion} />
      <View style={styles.track}>
        <TrackDetails
          label={eyebrow}
          title={title}
          artist={cardTitle}
          album={cardSubtitle}
          year=""
          live={false}
        />
        <Controls
          isPlaying={isPlaying}
          isBuffering={isPlaying && isBuffering}
          reduceMotion={reduceMotion}
          onPress={togglePlayback}
          accessibilityLabel={playLabel}
        />
      </View>
      <SeekBar
        onSeek={seek}
        trackLength={displayedDuration}
        onSlidingStart={() => {}}
        currentPosition={displayedPosition}
        theme={theme}
        showTotalDuration
      />
      {resumeAt ? (
        <Text style={[styles.resume, { color: colors.primary }]}>
          Riprende da {resumeAt}
        </Text>
      ) : null}
      <SystemVolumeControl playerVolume={volume} setPlayerVolume={setVolume} />

      <View style={styles.actions}>
        <Action
          icon="rewind-10"
          label="-10 s"
          accessibilityLabel="Indietro di 10 secondi"
          disabled={!isCurrentEpisode}
          onPress={() => seek(Math.max(0, currentTime - 10))}
        />
        <Action
          icon="fast-forward-10"
          label="+10 s"
          accessibilityLabel="Avanti di 10 secondi"
          disabled={!isCurrentEpisode}
          onPress={() => seek(duration > 0 ? Math.min(duration, currentTime + 10) : currentTime + 10)}
        />
        <Action
          icon={favorited ? 'bookmark' : 'bookmark-outline'}
          label={favorited ? 'Salvato' : 'Salva'}
          accessibilityLabel={favorited ? `Rimuovi ${title} dai preferiti` : `Salva ${title} nei preferiti`}
          active={favorited}
          onPress={handleToggleFavorite}
        />
        <Action
          icon="share-variant"
          label="Condividi"
          accessibilityLabel={`Condividi episodio ${title}`}
          onPress={handleShare}
        />
      </View>

      {description ? (
        <View style={[styles.about, { borderTopColor: colors.outlineVariant }]}>
          <Text style={[styles.aboutTitle, { color: colors.primary }]}>Di cosa parla</Text>
          <Markdown style={markdownStyle}>{description}</Markdown>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingBottom: 24 },
  track: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 22, marginBottom: 7 },
  resume: { textAlign: 'center', fontSize: 13, fontWeight: '600', marginTop: 2 },
  actions: { flexDirection: 'row', justifyContent: 'space-evenly', marginHorizontal: 12, marginTop: 14, marginBottom: 8 },
  action: { alignItems: 'center', minWidth: 64, gap: 6 },
  actionIcon: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  actionLabel: { fontSize: 12, fontWeight: '600' },
  about: { marginHorizontal: 22, marginTop: 14, paddingTop: 16, borderTopWidth: StyleSheet.hairlineWidth },
  aboutTitle: { fontSize: 13, fontWeight: '700', marginBottom: 4 },
});
