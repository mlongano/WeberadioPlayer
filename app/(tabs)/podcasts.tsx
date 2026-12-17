import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { StyleSheet, ScrollView, RefreshControl, View, Image, Pressable } from 'react-native';
import { Button, Card, IconButton, Text, useTheme } from 'react-native-paper';
import { useRouter } from 'expo-router';
import {
  fetchHeroConfig,
  isPlayableEpisode,
  PLAYABLE_EPISODE_FILTER,
  queryEpisodes,
  resolveEpisodeCoverUrl,
  resolveStrapiMediaUrl,
  schoolsFetchAllBasic,
  strapiFetch,
} from '../../src/api/fetch';
import { EpisodeQuery, SchoolLastEpisode, SchoolQuery } from '../../src/api/types';
import LoadingSpinner from '@/src/components/LoadingSpinner';
import ErrorMessage from '@/src/components/ErrorMessage';
import SeekBar from '@/src/components/SeekBar';
import type { AudioSource } from '../../src/services/AudioManager';
import { useRadioPlayer } from '../../src/hooks/useRadioPlayer';
import { useEpisodeStorage } from '../../src/hooks/useEpisodeStorage';
import {
  MIN_RESUME_SECONDS,
  SavedEpisodeMetadata,
} from '../../src/services/EpisodeStorageService';
import { formatDuration, stripMarkdown } from '../../src/utils/helpers';

function buildPodcastSource(episode: SavedEpisodeMetadata): AudioSource {
  return {
    id: `episode-${episode.slug || episode.audioUrl || episode.title}`,
    url: episode.audioUrl,
    title: episode.title,
    artist: episode.schools || episode.podcastTitle,
    artwork: episode.imageUrl,
    type: 'podcast',
    isLiveStream: false,
    metadata: {
      slug: episode.slug ?? '',
      description: episode.description,
      schools: episode.schools,
      podcastTitle: episode.podcastTitle,
    },
  };
}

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
  const {
    continueListening,
    isFavorite,
    toggleFavorite,
    getProgress,
    clearProgress,
  } = useEpisodeStorage();

  const toggleEpisodePlayback = useCallback(async (episodeMeta: SavedEpisodeMetadata) => {
    if (!episodeMeta.audioUrl) return;
    const isCurrentEpisode = currentSource?.url === episodeMeta.audioUrl;

    if (isCurrentEpisode) {
      if (isPlayerPlaying) {
        await stop();
      } else if (currentSource) {
        await playPodcast(currentSource);
      }
    } else {
      await playPodcast(buildPodcastSource(episodeMeta));
    }
  }, [currentSource, isPlayerPlaying, stop, playPodcast]);

  const handlePlay = useCallback(async (index: number) => {
    const episode = lastSchoolsEpisode[index]?.episode;
    const school = lastSchoolsEpisode[index]?.school;
    if (!episode || !school) return;

    const audioUrl = resolveStrapiMediaUrl(episode.audio?.url) ?? '';
    const imageUrl = resolveEpisodeCoverUrl(episode);
    await toggleEpisodePlayback({
      audioUrl,
      title: episode.title,
      description: episode.description ?? '',
      imageUrl,
      schools: school.short_name,
      podcastTitle: episode.podcast?.title || school.short_name,
      ...(episode.slug ? { slug: episode.slug } : {}),
    });
  }, [lastSchoolsEpisode, toggleEpisodePlayback]);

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
              ...PLAYABLE_EPISODE_FILTER,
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
        (item): item is { school: SchoolQuery; episode: EpisodeQuery } =>
          isPlayableEpisode(item.episode),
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
    sectionTitle: {
      fontWeight: 'bold',
      marginBottom: 10,
    },
    continueScroll: {
      flexGrow: 0,
      flexShrink: 0,
      marginBottom: 20,
    },
    continueContent: {
      gap: 12,
      paddingRight: 4,
    },
    continueCard: {
      width: 260,
    },
    continueCardInner: {
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    continueTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    continueNavArea: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
    },
    continueThumb: {
      width: 56,
      height: 56,
      borderRadius: 8,
      backgroundColor: theme.colors.surfaceVariant,
    },
    continueTextCol: {
      flex: 1,
      marginLeft: 10,
    },
    continueTitle: {
      fontWeight: '600',
    },
    continueSub: {
      color: theme.colors.onSurfaceVariant,
      marginTop: 2,
    },
    continueDismiss: {
      margin: 0,
      marginRight: -6,
      alignSelf: 'flex-start',
    },
    progressTrack: {
      height: 4,
      borderRadius: 2,
      marginTop: 8,
      overflow: 'hidden',
      backgroundColor: theme.colors.surfaceVariant,
    },
    progressFill: {
      height: '100%',
      borderRadius: 2,
      backgroundColor: theme.colors.primary,
    },
    continueFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 4,
    },
    continueTime: {
      color: theme.colors.onSurfaceVariant,
    },
    continuePlayBtn: {
      margin: 0,
    },
    schoolResumeWrap: {
      marginTop: 8,
    },
    schoolResumeText: {
      color: theme.colors.primary,
      marginBottom: 2,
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
      {continueListening.length > 0 ? (
        <View>
          <Text variant="titleMedium" style={styles.sectionTitle}>
            Continua ad ascoltare
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.continueScroll}
            contentContainerStyle={styles.continueContent}
          >
            {continueListening.map((entry) => {
              const ep = entry.episode;
              const isEntryCurrent = currentSource?.url === ep.audioUrl;
              const isEntryPlaying = isPlayerPlaying && isEntryCurrent;
              const progressRatio =
                entry.durationSeconds > 0
                  ? Math.min(1, Math.max(0, entry.positionSeconds / entry.durationSeconds))
                  : 0;
              const openContinueEpisode = () => {
                router.push({
                  pathname: '/episode',
                  params: {
                    title: ep.title,
                    description: ep.description,
                    audioUrl: ep.audioUrl,
                    imageUrl: ep.imageUrl,
                    schools: ep.schools,
                    podcastTitle: ep.podcastTitle,
                    ...(ep.slug ? { slug: ep.slug } : {}),
                  },
                });
              };

              return (
                <Card key={ep.audioUrl} style={styles.continueCard}>
                  <Card.Content style={styles.continueCardInner}>
                    <View style={styles.continueTopRow}>
                      <Pressable
                        onPress={openContinueEpisode}
                        style={styles.continueNavArea}
                        accessibilityRole="button"
                        accessibilityLabel={`Apri ${ep.title}`}
                      >
                        <Image
                          source={{ uri: ep.imageUrl }}
                          style={styles.continueThumb}
                        />
                        <View style={styles.continueTextCol}>
                          <Text
                            variant="titleSmall"
                            numberOfLines={2}
                            style={styles.continueTitle}
                          >
                            {ep.title}
                          </Text>
                          {ep.schools || ep.podcastTitle ? (
                            <Text
                              variant="bodySmall"
                              numberOfLines={1}
                              style={styles.continueSub}
                            >
                              {ep.schools || ep.podcastTitle}
                            </Text>
                          ) : null}
                        </View>
                      </Pressable>
                      <IconButton
                        icon="close"
                        size={18}
                        style={styles.continueDismiss}
                        onPress={() => clearProgress(ep.audioUrl)}
                        accessibilityLabel="Rimuovi da Continua ad ascoltare"
                      />
                    </View>
                    <View
                      style={styles.progressTrack}
                      accessibilityRole="progressbar"
                      accessibilityValue={{
                        min: 0,
                        max: 100,
                        now: Math.round(progressRatio * 100),
                      }}
                    >
                      <View
                        style={[
                          styles.progressFill,
                          { width: `${Math.round(progressRatio * 100)}%` },
                        ]}
                      />
                    </View>
                    <View style={styles.continueFooter}>
                      <Text variant="labelSmall" style={styles.continueTime}>
                        {entry.durationSeconds > 0
                          ? `${formatDuration(entry.positionSeconds)} / ${formatDuration(entry.durationSeconds)}`
                          : formatDuration(entry.positionSeconds)}
                      </Text>
                      <IconButton
                        icon={isEntryPlaying ? 'pause-circle' : 'play-circle'}
                        size={26}
                        iconColor={theme.colors.primary}
                        style={styles.continuePlayBtn}
                        onPress={() => {
                          void toggleEpisodePlayback(ep);
                        }}
                        accessibilityLabel={
                          isEntryPlaying
                            ? `Metti in pausa ${ep.title}`
                            : `Riprendi ${ep.title}`
                        }
                      />
                    </View>
                  </Card.Content>
                </Card>
              );
            })}
          </ScrollView>
        </View>
      ) : null}
      {lastSchoolsEpisode.map((item, index) => {
        const episode = item?.episode;
        const school = item?.school;
        if (!episode || !school) return null;
        const coverImageUrl = resolveEpisodeCoverUrl(episode);
        const audioUrl = resolveStrapiMediaUrl(episode.audio?.url) ?? '';
        const isCurrentEpisode = currentSource?.url === audioUrl;
        const isPlaying = isPlayerPlaying && isCurrentEpisode;
        const previewText = stripMarkdown(episode.description);
        const savedProgress = getProgress(audioUrl);
        const favorited = isFavorite(audioUrl);
        const episodeMetadata: SavedEpisodeMetadata = {
          audioUrl,
          title: episode.title,
          description: episode.description ?? '',
          imageUrl: coverImageUrl,
          schools: school.short_name,
          podcastTitle: episode.podcast?.title || school.short_name,
          ...(episode.slug ? { slug: episode.slug } : {}),
        };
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
              {!isCurrentEpisode &&
              savedProgress &&
              savedProgress.positionSeconds >= MIN_RESUME_SECONDS ? (
                <View style={styles.schoolResumeWrap}>
                  <Text variant="labelSmall" style={styles.schoolResumeText}>
                    Riprendi da {formatDuration(savedProgress.positionSeconds)}
                  </Text>
                  {savedProgress.durationSeconds > 0 ? (
                    <View
                      style={styles.progressTrack}
                      accessibilityRole="progressbar"
                      accessibilityValue={{
                        min: 0,
                        max: 100,
                        now: Math.round(
                          Math.min(
                            1,
                            Math.max(
                              0,
                              savedProgress.positionSeconds / savedProgress.durationSeconds,
                            ),
                          ) * 100,
                        ),
                      }}
                    >
                      <View
                        style={[
                          styles.progressFill,
                          {
                            width: `${Math.round(
                              Math.min(
                                1,
                                Math.max(
                                  0,
                                  savedProgress.positionSeconds /
                                    savedProgress.durationSeconds,
                                ),
                              ) * 100,
                            )}%`,
                          },
                        ]}
                      />
                    </View>
                  ) : null}
                </View>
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
              <IconButton
                icon={favorited ? 'bookmark' : 'bookmark-outline'}
                iconColor={favorited ? theme.colors.primary : theme.colors.onSurfaceVariant}
                onPress={(e) => {
                  e?.stopPropagation?.();
                  toggleFavorite(episodeMetadata);
                }}
                accessibilityLabel={
                  favorited
                    ? `Rimuovi ${episode.title} dai preferiti`
                    : `Salva ${episode.title} nei preferiti`
                }
              />
              <Button
                mode="outlined"
                icon="open-in-new"
                onPress={(e) => {
                  e?.stopPropagation?.();
                  openDetails();
                }}
                accessibilityLabel={`Dettagli di ${episode.title}`}
              >
                Dettagli
              </Button>
              <Button
                icon={isPlaying ? 'stop' : 'play'}
                mode="elevated"
                loading={isCurrentEpisode && isBuffering && isPlayerPlaying}
                onPress={(e) => {
                  e?.stopPropagation?.();
                  void handlePlay(index);
                }}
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
