import React, { useEffect, useMemo, useState } from 'react';
import { Image, Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useTheme, Button, Text } from 'react-native-paper';
import { useRouter } from 'expo-router';
import * as Linking from 'expo-linking';

import AlbumArt from '@/src/components/AlbumArt';
import TrackDetails from '@/src/components/TrackDetails';
import Controls from '@/src/components/Controls';
import VolumeControl from '@/src/components/VolumeControl';
import Header from '@/src/components/Header';
import SeekBar from '@/src/components/SeekBar';
import LiveProgressBar from '@/src/components/LiveProgressBar';

import useSongMetadata from '@/src/hooks/useSongMetadata';
import { useRadioPlayer } from '@/src/hooks/useRadioPlayer';
import { getRadioStreamUrl } from '@/src/utils/config';
import { audioManager, AudioSource } from '@/src/services/AudioManager';
import { icecastMetadataService, isDefaultCoverUrl } from '@/src/services/IcecastMetadataService';
import { fetchHeroConfig, schoolsFetchAllBasic } from '@/src/api/fetch';
import { HeroConfig, SchoolQuery } from '@/src/api/types';
import { extractInternalPostSlug } from '@/src/utils/articleHelpers';

export default function App(): React.JSX.Element {
  const theme = useTheme();
  const router = useRouter();
  const { songMetadata, cover } = useSongMetadata();
  const [heroConfig, setHeroConfig] = useState<HeroConfig | null>(null);
  const [schools, setSchools] = useState<SchoolQuery[]>([]);

  const {
    isPlaying,
    isBuffering,
    currentSource,
    volume,
    currentTime,
    duration,
    togglePlay,
    setVolume,
    playRadio,
    seekTo,
  } = useRadioPlayer();

  useEffect(() => {
    let mounted = true;
    void icecastMetadataService.fetchNowPlaying().catch(() => {});
    (async () => {
      const [heroRes, schoolsRes] = await Promise.allSettled([
        fetchHeroConfig(),
        schoolsFetchAllBasic(),
      ]);
      if (!mounted) return;
      if (heroRes.status === 'fulfilled') {
        setHeroConfig(heroRes.value);
        audioManager.setRadioFallbackArtwork(heroRes.value.images.home_page);
      }
      if (schoolsRes.status === 'fulfilled' && Array.isArray(schoolsRes.value)) {
        setSchools(schoolsRes.value);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const isUsingDefaultCover = isDefaultCoverUrl(songMetadata.coverUrl);
  const radioArtwork = isUsingDefaultCover
    ? (heroConfig?.images.home_page || cover)
    : cover;
  const displayArtwork =
    currentSource?.type === 'podcast' || currentSource?.type === 'episode'
      ? (currentSource.artwork || cover)
      : radioArtwork;

  // Define live radio stream using platform-optimal URL
  const webeRadioStream: AudioSource = {
    id: 'webe-radio-stream',
    url: getRadioStreamUrl(Platform.OS),
    title: songMetadata.title || 'WeBe Radio',
    artist: songMetadata.artist || 'WeBe Radio',
    artwork: radioArtwork,
    type: 'radio',
    isLiveStream: true,
  };

  const teaserSchools = useMemo(() => {
    if (schools.length <= 3) return schools;
    const mid = Math.floor(schools.length / 2);
    return [schools[0], schools[mid], schools[schools.length - 1]];
  }, [schools]);

  const announcement = heroConfig?.announcement;
  const announcementPostSlug = extractInternalPostSlug(announcement?.link_url);
  const announcementUrl = announcement?.link_url
    ? (announcement.link_url.startsWith('http')
        ? announcement.link_url
        : `https://webe.radio${announcement.link_url.startsWith('/') ? '' : '/'}${announcement.link_url}`)
    : null;
  const announcementActionable = Boolean(announcementPostSlug || announcementUrl);

  // We don't auto-play.

  const styles = useMemo(() => StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    announcementCard: {
      marginHorizontal: 20,
      marginTop: 10,
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderRadius: 14,
      backgroundColor: theme.colors.secondaryContainer,
      borderWidth: 1,
      borderColor: theme.colors.outlineVariant,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    announcementContent: {
      flex: 1,
      paddingRight: 8,
    },
    announcementEyebrow: {
      fontSize: 10,
      fontWeight: '700',
      textTransform: 'uppercase',
      letterSpacing: 0.5,
      color: theme.colors.primary,
    },
    announcementTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: theme.colors.onSecondaryContainer,
      marginTop: 1,
    },
    announcementArrow: {
      fontSize: 16,
      fontWeight: '700',
      color: theme.colors.primary,
    },
    networkTeaser: {
      marginHorizontal: 20,
      marginTop: 10,
      marginBottom: 16,
      padding: 12,
      borderRadius: 14,
      backgroundColor: theme.colors.surfaceVariant,
      borderWidth: 1,
      borderColor: theme.colors.outlineVariant,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    teaserTextWrap: {
      flex: 1,
      paddingRight: 10,
    },
    teaserTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: theme.colors.onSurfaceVariant,
    },
    teaserSubtitle: {
      fontSize: 12,
      color: theme.colors.primary,
      marginTop: 2,
    },
    teaserAvatars: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    teaserAvatar: {
      width: 28,
      height: 28,
      borderRadius: 6,
      borderWidth: 1.5,
      borderColor: theme.colors.background,
      backgroundColor: theme.colors.primaryContainer,
    },
    teaserAvatarOverlap: {
      marginLeft: -8,
    },
  }), [theme]);

  const isPodcastOrEpisode =
    currentSource?.type === 'podcast' || currentSource?.type === 'episode';
  const trackTitle = isPodcastOrEpisode
    ? currentSource.title
    : (songMetadata.title || (isPlaying ? 'Diretta in corso' : 'Diretta live'));
  const trackArtist = isPodcastOrEpisode
    ? currentSource.artist
    : (songMetadata.artist || '');
  const trackAlbum = isPodcastOrEpisode
    ? (currentSource.metadata?.album || '')
    : (songMetadata.album || '');
  const trackYear = isPodcastOrEpisode
    ? (currentSource.metadata?.year || '')
    : (songMetadata.year || '');

  return (
    <ScrollView style={styles.container}>
      <Header
        color={theme.colors.primary}
        titleSize={20}
      />
      <Controls
        isPlaying={isPlaying}
        isBuffering={isBuffering}
        onPressPlay={() => {
          if (!currentSource) {
            playRadio(webeRadioStream);
          } else {
            togglePlay();
          }
        }}
        onPressPause={togglePlay}
        theme={theme}
      />
      <AlbumArt url={displayArtwork} />
      <TrackDetails
        title={trackTitle}
        artist={trackArtist}
        album={trackAlbum}
        year={trackYear}
        theme={theme}
      />
      {isPodcastOrEpisode ? (
        <SeekBar
          trackLength={duration}
          currentPosition={currentTime}
          onSeek={(time) => {
            void seekTo(time);
          }}
          onSlidingStart={() => {}}
          theme={theme}
          showTotalDuration
        />
      ) : (
        <LiveProgressBar
          startedAt={songMetadata.startedAt}
          durationSec={songMetadata.durationSec}
          isPlaying={isPlaying}
          theme={theme}
        />
      )}
      <VolumeControl
        volume={volume}
        setVolume={setVolume}
        toggleMute={() => setVolume(volume > 0 ? 0 : 0.5)}
        volumeDown={() => setVolume(Math.max(0, volume - 0.1))}
        volumeUp={() => setVolume(Math.min(1, volume + 0.1))}
        theme={theme}
      />

      {currentSource && currentSource.type !== 'radio' && (
        <Button
          mode="contained"
          onPress={() => playRadio(webeRadioStream)}
          style={{ margin: 20, backgroundColor: theme.colors.primary }}
          accessibilityLabel="Torna alla diretta radio"
        >
          Torna alla diretta
        </Button>
      )}

      {announcement?.active && announcement.title ? (
        <TouchableOpacity
          style={styles.announcementCard}
          activeOpacity={announcementActionable ? 0.75 : 1}
          disabled={!announcementActionable}
          onPress={() => {
            if (announcementPostSlug) {
              router.push({
                pathname: '/article',
                params: { slug: announcementPostSlug },
              });
              return;
            }
            if (announcementUrl) {
              Linking.openURL(announcementUrl);
            }
          }}
          accessibilityRole={announcementPostSlug ? 'button' : announcementUrl ? 'link' : 'text'}
          accessibilityLabel={`${announcement.eyebrow ?? ''} ${announcement.title}`}
        >
          <View style={styles.announcementContent}>
            {announcement.eyebrow ? (
              <Text style={styles.announcementEyebrow} numberOfLines={1}>
                {announcement.eyebrow}
              </Text>
            ) : null}
            <Text style={styles.announcementTitle} numberOfLines={2}>
              {announcement.title}
            </Text>
          </View>
          {announcementActionable ? (
            <Text style={styles.announcementArrow}>→</Text>
          ) : null}
        </TouchableOpacity>
      ) : null}

      <TouchableOpacity
        style={styles.networkTeaser}
        onPress={() => router.push('/about')}
        accessibilityRole="button"
        accessibilityLabel="Scopri la rete delle scuole di WeBe Radio"
      >
        <View style={styles.teaserTextWrap}>
          <Text style={styles.teaserTitle}>
            {schools.length > 0 ? `La rete WeBe · ${schools.length} scuole` : 'La rete WeBe Radio'}
          </Text>
          <Text style={styles.teaserSubtitle}>Scopri gli istituti e il progetto →</Text>
        </View>
        {teaserSchools.length > 0 ? (
          <View style={styles.teaserAvatars}>
            {teaserSchools.map((school, idx) => (
              <Image
                key={school.slug}
                source={{ uri: `https://webe.radio/images/${school.slug}-Quadrato.jpg` }}
                style={[styles.teaserAvatar, idx > 0 ? styles.teaserAvatarOverlap : undefined]}
              />
            ))}
          </View>
        ) : null}
      </TouchableOpacity>
    </ScrollView>
  );
}
