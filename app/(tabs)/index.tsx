import React, { useEffect, useMemo, useState } from 'react';
import { Image, Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useTheme, Button, Text } from 'react-native-paper';
import { useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import TrackPlayer, { Event } from 'react-native-track-player';

import AlbumArt from '@/src/components/AlbumArt';
import TrackDetails from '@/src/components/TrackDetails';
import Controls from '@/src/components/Controls';
import VolumeControl from '@/src/components/VolumeControl';
import Header from '@/src/components/Header';
import HiddenAudioPlayer from '@/src/components/HiddenAudioPlayer';

import useSongMetadata from '@/src/hooks/useSongMetadata';
import { useRadioPlayer } from '@/src/hooks/useRadioPlayer';
import { Config } from '@/src/utils/config';
import { AudioSource } from '@/src/services/AudioManager';
import { icecastMetadataService } from '@/src/services/IcecastMetadataService';
import { fetchHeroConfig, schoolsFetchAllBasic } from '@/src/api/fetch';
import { HeroConfig, SchoolQuery } from '@/src/api/types';

export default function App(): React.JSX.Element {
  const theme = useTheme();
  const router = useRouter();
  const { songMetadata, cover } = useSongMetadata();
  const [heroConfig, setHeroConfig] = useState<HeroConfig | null>(null);
  const [schools, setSchools] = useState<SchoolQuery[]>([]);

  const {
    isPlaying,
    currentSource,
    volume,
    togglePlay,
    setVolume,
    playRadio
  } = useRadioPlayer();

  useEffect(() => {
    let mounted = true;
    (async () => {
      const [heroRes, schoolsRes] = await Promise.allSettled([
        fetchHeroConfig(),
        schoolsFetchAllBasic(),
      ]);
      if (!mounted) return;
      if (heroRes.status === 'fulfilled') {
        setHeroConfig(heroRes.value);
      }
      if (schoolsRes.status === 'fulfilled' && Array.isArray(schoolsRes.value)) {
        setSchools(schoolsRes.value);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const isUsingDefaultCover =
    !songMetadata.coverUrl ||
    songMetadata.coverUrl === 'https://webe.radio/images/logo-light.png' ||
    songMetadata.coverUrl === 'https://webe.radio/images/logo-dark.png';
  const radioArtwork = isUsingDefaultCover
    ? (heroConfig?.images.home_page || cover)
    : cover;
  const displayArtwork =
    currentSource?.type === 'podcast' || currentSource?.type === 'episode'
      ? (currentSource.artwork || cover)
      : radioArtwork;

  // Define streams using Config
  const webeRadioStream: AudioSource = {
    id: 'webe-radio-stream',
    url: Config.WEBE_STREAM_URL,
    title: songMetadata.title || 'WeBe Radio',
    artist: songMetadata.artist || 'WeBe Radio',
    artwork: radioArtwork,
    type: 'radio',
  };

  const teaserSchools = useMemo(() => {
    if (schools.length <= 3) return schools;
    const mid = Math.floor(schools.length / 2);
    return [schools[0], schools[mid], schools[schools.length - 1]];
  }, [schools]);

  const announcement = heroConfig?.announcement;
  const announcementUrl = announcement?.link_url
    ? (announcement.link_url.startsWith('http')
        ? announcement.link_url
        : `https://webe.radio${announcement.link_url.startsWith('/') ? '' : '/'}${announcement.link_url}`)
    : null;

  // Setup ICY metadata listener for Android
  useEffect(() => {
    if (Platform.OS === 'android') {
      const setupIcyListener = async () => {
        const sub = TrackPlayer.addEventListener(Event.MetadataTimedReceived, async (event: { metadata?: Array<{ title?: string }> }) => {
          const currentTrack = await TrackPlayer.getActiveTrack();
          const isRadioStream = currentTrack?.url === Config.WEBE_STREAM_URL;

          if (!isRadioStream) return;

          let rawTitle = '';
          if (event.metadata && Array.isArray(event.metadata) && event.metadata.length > 0) {
            rawTitle = event.metadata[0].title || '';
          }

          if (rawTitle && rawTitle !== 'WeBe Radio') {
            await icecastMetadataService.processIcyMetadata(rawTitle);

            // Update notification
            const enriched = icecastMetadataService.getLastMetadata();
            if (enriched) {
              await TrackPlayer.updateNowPlayingMetadata({
                title: enriched.title,
                artist: enriched.artist,
                album: enriched.album || 'WeBe Radio',
                artwork: enriched.coverUrl,
              });
            }
          }
        });
        return sub;
      };

      const subPromise = setupIcyListener();
      return () => {
        subPromise.then(sub => sub?.remove());
      };
    }
  }, []);

  // Handle initial play if needed or just let user control it
  // We don't auto-play.

  const styles = useMemo(() => StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    announcementCard: {
      marginHorizontal: 16,
      marginTop: 8,
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderRadius: 12,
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
      {announcement?.active && announcement.title ? (
        <TouchableOpacity
          style={styles.announcementCard}
          activeOpacity={announcementUrl ? 0.75 : 1}
          disabled={!announcementUrl}
          onPress={() => {
            if (announcementUrl) {
              Linking.openURL(announcementUrl);
            }
          }}
          accessibilityRole={announcementUrl ? 'link' : 'text'}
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
          {announcementUrl ? (
            <Text style={styles.announcementArrow}>→</Text>
          ) : null}
        </TouchableOpacity>
      ) : null}
      <Header
        ascoltatori={songMetadata?.listeners || 0}
        color={theme.colors.primary}
        titleSize={20}
        subtitleSize={10}
      />
      <Controls
        isPlaying={isPlaying}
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

      <HiddenAudioPlayer />
    </ScrollView>
  );
}
