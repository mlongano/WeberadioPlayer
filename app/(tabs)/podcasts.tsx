import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { StyleSheet, ScrollView, RefreshControl, View, Image } from 'react-native';
import { Button, Card, Text, useTheme } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { Config } from '../../src/utils/config';
import { fetchHeroConfig, queryEpisodes, resolveEpisodeCoverUrl, schoolsFetchAllBasic, strapiFetch } from '../../src/api/fetch';
import { SchoolLastEpisode, SchoolQuery } from '../../src/api/types';
import LoadingSpinner from '@/src/components/LoadingSpinner';
import ErrorMessage from '@/src/components/ErrorMessage';
import SeekBar from '@/src/components/SeekBar';
import type { AudioSource } from '../../src/services/AudioManager';
import { useRadioPlayer } from '../../src/hooks/useRadioPlayer';
import { stripMarkdown } from '../../src/utils/helpers';

const PodcastsScreen: React.FC = () => {
  const router = useRouter();
  const [lastSchoolsEpisode, setLastSchoolsEpisode] = useState<SchoolLastEpisode[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [heroImageUrl, setHeroImageUrl] = useState<string | undefined>(undefined);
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

  const handlePlay = useCallback(async (index: number) => {
    const episode = lastSchoolsEpisode[index]?.episode;
    const school = lastSchoolsEpisode[index]?.school;
    if (!episode || !school) return;

    const audioUrl = (Config.STRAPI_URL_BASE ?? '') + (episode.audio?.url ?? '');
    const isCurrentEpisode = currentSource?.url === audioUrl;

    if (isCurrentEpisode) {
      if (isPlayerPlaying) {
        await stop();
      } else if (currentSource) {
        await playPodcast(currentSource);
      }
    } else {
      const podcastSource: AudioSource = {
        id: `episode-${episode.slug || episode.title}`,
        url: audioUrl,
        title: episode.title,
        artist: school.short_name,
        artwork: resolveEpisodeCoverUrl(episode),
        type: 'podcast',
        isLiveStream: false,
      };

      await playPodcast(podcastSource);
    }
  }, [lastSchoolsEpisode, currentSource, isPlayerPlaying, stop, playPodcast]);

  const fetchPodcasts = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const schools = await schoolsFetchAllBasic();
      const queriesSchoolsLastEpisode = schools.map((school: SchoolQuery) => {
        return {
          school: school,
          query: {
            sort: 'date:desc',
            filters: {
              schools: {
                slug: {
                  $eq: school.slug,
                },
              },
            },
            ...queryEpisodes,
          },
        };
      });

      const schoolsLastEpisode = await Promise.all(
        queriesSchoolsLastEpisode.map(async (querySchool: { school: SchoolQuery; query: Record<string, unknown> }) => {
          try {
            const episode = await strapiFetch(
              `/api/episodes`,
              querySchool.query,
              false,
              1,
            );
            return {
              school: querySchool.school,
              episode: episode?.data[0] ?? null,
            };
          } catch (e) {
            return {
              school: querySchool.school,
              episode: null,
            };
          }
        }),
      );

      const episodes = schoolsLastEpisode.filter(
        (item): item is SchoolLastEpisode & { episode: NonNullable<SchoolLastEpisode['episode']> } => item.episode !== null,
      );
      episodes.sort((a, b) => {
        const dateA = a.episode?.date ?? '';
        const dateB = b.episode?.date ?? '';
        if (dateA > dateB) return -1;
        if (dateA < dateB) return 1;
        return 0;
      });

      setLastSchoolsEpisode(episodes);
    } catch (err) {
      console.error(err);
      setError('Impossibile caricare i podcast.');
    } finally {
      if (isRefresh) {
        setRefreshing(false);
      } else {
        setLoading(false);
      }
    }
  }, []);

  const handleRefresh = useCallback(() => {
    fetchPodcasts(true);
  }, [fetchPodcasts]);

  const handleRetry = useCallback(() => {
    fetchPodcasts(false);
  }, [fetchPodcasts]);

  useEffect(() => {
    fetchPodcasts();
  }, [fetchPodcasts]);

  useEffect(() => {
    let mounted = true;
    fetchHeroConfig()
      .then((cfg) => {
        if (mounted && cfg.images.podcasts) {
          setHeroImageUrl(cfg.images.podcasts);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const theme = useTheme();
  const styles = useMemo(() => StyleSheet.create({
    container: {
      flex: 1,
      padding: 20,
      backgroundColor: theme.colors.background,
    },
    contentContainer: {
      paddingBottom: 24,
    },
    card: {
      marginBottom: 20,
    },
    cardCover: {
      backgroundColor: theme.colors.surfaceVariant,
    },
    cardTitle: {
      marginTop: 12,
    },
    descriptionPreview: {
      marginTop: 6,
      color: theme.colors.onSurfaceVariant,
    },
    heroBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: 12,
      marginBottom: 16,
      borderRadius: 14,
      backgroundColor: theme.colors.secondaryContainer,
      borderWidth: 1,
      borderColor: theme.colors.outlineVariant,
    },
    heroBannerImage: {
      width: 56,
      height: 56,
      borderRadius: 10,
    },
    heroBannerText: {
      flex: 1,
      marginLeft: 12,
    },
    heroBannerTitle: {
      fontSize: 16,
      fontWeight: 'bold',
      color: theme.colors.onSecondaryContainer,
    },
    heroBannerSub: {
      fontSize: 12,
      color: theme.colors.onSecondaryContainer,
      opacity: 0.85,
      marginTop: 2,
    },
  }), [theme]);

  if (loading) {
    return <LoadingSpinner />;
  }

  if (error) {
    return <ErrorMessage message={error} onRetry={handleRetry} />;
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.contentContainer}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} />
      }
    >
      {heroImageUrl ? (
        <View style={styles.heroBanner}>
          <Image
            source={{ uri: heroImageUrl }}
            style={styles.heroBannerImage}
            resizeMode="contain"
            accessible={true}
            accessibilityLabel="Illustrazione Novità Podcast"
          />
          <View style={styles.heroBannerText}>
            <Text style={styles.heroBannerTitle}>Le novità dalle scuole</Text>
            <Text style={styles.heroBannerSub}>L'ultimo episodio di ogni redazione della rete</Text>
          </View>
        </View>
      ) : null}
      {lastSchoolsEpisode.map((item, index) => {
        const episode = item?.episode;
        const school = item?.school;
        if (!episode || !school) return null;
        const coverImageUrl = resolveEpisodeCoverUrl(episode);
        const audioUrl =
          (Config.STRAPI_URL_BASE ?? '') + (episode.audio?.url ?? '');
        const isCurrentEpisode = currentSource?.url === audioUrl;
        const isPlaying = isPlayerPlaying && isCurrentEpisode;
        const previewText = stripMarkdown(episode.description);
        const openDetails = () => {
          router.push({
            pathname: '/episode',
            params: {
              title: episode.title,
              description: episode.description ?? '',
              audioUrl,
              imageUrl: coverImageUrl,
              schools: school.short_name,
              podcastTitle: episode.podcast?.title || school.short_name,
              slug: episode.slug,
            },
          });
        };

        return (
          <Card
            key={school.slug}
            style={styles.card}
            onPress={openDetails}
            accessible={true}
            accessibilityLabel={`Podcast: ${episode.title} di ${school.short_name}`}
          >
            <Card.Cover source={{ uri: coverImageUrl }} style={styles.cardCover} />
            <Card.Content>
              <Text variant="headlineSmall" style={styles.cardTitle}>
                {school.short_name}
              </Text>
              <Text variant="titleMedium">{episode.title}</Text>
              {previewText ? (
                <Text
                  variant="bodyMedium"
                  numberOfLines={3}
                  ellipsizeMode="tail"
                  style={styles.descriptionPreview}
                >
                  {previewText}
                </Text>
              ) : null}
              {isCurrentEpisode && (
                <SeekBar
                  onSeek={(time: number) => {
                    void seekTo(time);
                  }}
                  trackLength={duration}
                  onSlidingStart={() => {}}
                  currentPosition={currentTime}
                  theme={theme}
                />
              )}
            </Card.Content>
            <Card.Actions>
              <Button
                mode="outlined"
                icon="open-in-new"
                onPress={openDetails}
                accessibilityLabel={`Dettagli di ${episode.title}`}
              >
                Dettagli
              </Button>
              <Button
                icon={isPlaying ? 'stop' : 'play'}
                mode="elevated"
                loading={isCurrentEpisode && isBuffering && isPlayerPlaying}
                onPress={() => handlePlay(index)}
                buttonColor={theme.colors.primary}
                textColor={theme.colors.onPrimary}
                accessibilityLabel={isPlaying ? `Ferma ${episode.title}` : `Riproduci ${episode.title}`}
              >
                {isPlaying ? 'Stop' : 'Play'}
              </Button>
            </Card.Actions>
          </Card>
        );
      })}
    </ScrollView>
  );
};

export default PodcastsScreen;
