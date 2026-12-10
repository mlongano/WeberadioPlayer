import React, { useState, useEffect, useRef, useMemo, useCallback, useDeferredValue } from 'react';

import { FlatList, View, Image, ScrollView, StyleSheet } from 'react-native';
import {
  Text,
  useTheme,
  Card,
  Chip,
  Searchbar,
  Button,
  IconButton,
} from 'react-native-paper';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/src/components/useColorScheme';
import {
  episodesFetchAll,
  flattenEpisode,
  queryEpisodes,
  schoolsFetchAllBasic,
} from '../../src/api/fetch';
import Fuse from 'fuse.js';
import LoadingSpinner from '@/src/components/LoadingSpinner';
import ErrorMessage from '@/src/components/ErrorMessage';

import { useRouter } from 'expo-router';
import { EpisodeQuery, SchoolQuery } from '../../src/api/types';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Config } from '../../src/utils/config';
import { useEpisodeStorage } from '../../src/hooks/useEpisodeStorage';
import {
  MIN_RESUME_SECONDS,
  normalizeEpisodeKey,
} from '../../src/services/EpisodeStorageService';
import { formatDuration, stripMarkdown } from '../../src/utils/helpers';

type Episode = {
  title: string;
  description: string;
  audioUrl: string;
  imageUrl: string;
  schools: string;
  podcastTitle: string;
  slug: string;
};

type SchoolFilterOption = {
  slug: string;
  short_name: string;
};

function deriveSchoolsFromEpisodes(list: EpisodeQuery[]): SchoolFilterOption[] {
  const seen = new Map<string, SchoolFilterOption>();
  for (const ep of list) {
    for (const s of ep.schools ?? []) {
      if (s?.slug && !seen.has(s.slug)) {
        seen.set(s.slug, { slug: s.slug, short_name: s.short_name || s.name });
      }
    }
    for (const s of ep.podcast?.schools ?? []) {
      if (s?.slug && !seen.has(s.slug)) {
        seen.set(s.slug, { slug: s.slug, short_name: s.short_name || s.name });
      }
    }
  }
  return Array.from(seen.values());
}

const ExploreScreen: React.FC = () => {
  const [episodes, setEpisodes] = useState<EpisodeQuery[]>([]);
  const [schools, setSchools] = useState<SchoolFilterOption[]>([]);
  const [selectedSchoolSlug, setSelectedSchoolSlug] = useState<string | null>(null);
  const [showFavoritesOnly, setShowFavoritesOnly] = useState(false);
  const {
    favoritesByUrl,
    favoritesCount,
    isFavorite,
    toggleFavorite,
    getProgress,
  } = useEpisodeStorage();
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<FlatList>(null);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const CONTENT_OFFSET_THRESHOLD = 300;
  const colorScheme = useColorScheme();

  const router = useRouter();

  const fetchEpisodes = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const query = {
        sort: 'date:desc',
        ...queryEpisodes,
      };
      const [episodesRes, schoolsRes] = await Promise.allSettled([
        episodesFetchAll(query),
        schoolsFetchAllBasic(),
      ]);

      if (episodesRes.status !== 'fulfilled') {
        throw episodesRes.reason;
      }

      const loadedEpisodes: EpisodeQuery[] = episodesRes.value ?? [];
      setEpisodes(loadedEpisodes);

      if (schoolsRes.status === 'fulfilled' && Array.isArray(schoolsRes.value)) {
        setSchools(
          (schoolsRes.value as SchoolQuery[]).map((s) => ({
            slug: s.slug,
            short_name: s.short_name || s.name,
          })),
        );
      } else {
        setSchools(deriveSchoolsFromEpisodes(loadedEpisodes));
      }
    } catch (err) {
      console.error(err);
      setError('Impossibile caricare gli episodi.');
    } finally {
      if (isRefresh) {
        setRefreshing(false);
      } else {
        setLoading(false);
      }
    }
  }, []);

  const handleRefresh = useCallback(() => {
    fetchEpisodes(true);
  }, [fetchEpisodes]);

  const handleRetry = useCallback(() => {
    fetchEpisodes(false);
  }, [fetchEpisodes]);

  useEffect(() => {
    fetchEpisodes();
  }, [fetchEpisodes]);

  const theme = useTheme();
  const styles = useMemo(() => StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    searchBar: {
      marginHorizontal: 10,
      marginTop: 10,
      marginBottom: 8,
    },
    chipsWrapper: {
      flexGrow: 0,
      flexShrink: 0,
      minHeight: 44,
      marginBottom: 4,
    },
    chipsContent: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      gap: 8,
      alignItems: 'center',
    },
    chip: {
      alignSelf: 'center',
    },
    countCaption: {
      paddingHorizontal: 14,
      paddingVertical: 4,
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
    },
    descriptionPreview: {
      marginTop: 6,
      color: theme.colors.onSurfaceVariant,
    },
    progressWrap: {
      marginTop: 8,
    },
    progressCaption: {
      color: theme.colors.primary,
      marginBottom: 4,
    },
    progressTrack: {
      height: 4,
      borderRadius: 2,
      overflow: 'hidden',
      backgroundColor: theme.colors.surfaceVariant,
    },
    progressFill: {
      height: '100%',
      borderRadius: 2,
      backgroundColor: theme.colors.primary,
    },
    emptySubtitle: {
      marginTop: 6,
      textAlign: 'center',
      color: theme.colors.onSurfaceVariant,
    },
    scrollTopButton: {
      position: 'absolute',
      bottom: 8,
      right: 8,
    },
    emptyContainer: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
    },
    emptyImage: {
      width: '100%',
      height: 240,
      resizeMode: 'contain',
      marginTop: 12,
    },
  }), [theme]);

  const [searchQuery, setSearchQuery] = useState('');
  const fuseOptions = useMemo(() => ({
    includeScore: true,
    keys: [
      'title',
      'slug',
      'description',
      'date',
      'tags.name',
      'podcast.tags.name',
      'podcast.title',
      'podcast.slug',
      'podcast.description',
      'podcast.schools.name',
      'podcast.schools.short_name',
      'podcast.schools.slug',
      'schools.name',
      'schools.short_name',
      'schools.slug',
    ],
    threshold: 0,
    includeMatches: true,
    ignoreLocation: true,
    useExtendedSearch: true,
    findAllMatches: true,
  }), []);

  const filteredEpisodes = useMemo(() => {
    return episodes.filter((ep) => {
      if (
        selectedSchoolSlug &&
        !ep.schools?.some((s) => s.slug === selectedSchoolSlug) &&
        !ep.podcast?.schools?.some((s) => s.slug === selectedSchoolSlug)
      ) {
        return false;
      }
      if (showFavoritesOnly) {
        const epAudioUrl = normalizeEpisodeKey(
          (Config.STRAPI_URL_BASE ?? '') + (ep.audio?.url ?? ''),
        );
        if (!epAudioUrl || !favoritesByUrl[epAudioUrl]) {
          return false;
        }
      }
      return true;
    });
  }, [episodes, selectedSchoolSlug, showFavoritesOnly, favoritesByUrl]);

  const fuse = useMemo(
    () => new Fuse(filteredEpisodes, fuseOptions),
    [filteredEpisodes, fuseOptions],
  );
  const deferredQuery = useDeferredValue(searchQuery);
  const fusePosts =
    deferredQuery.length > 0
      ? fuse.search(deferredQuery).map((result) => result.item)
      : filteredEpisodes;

  const selectedSchoolName = useMemo(
    () => schools.find((s) => s.slug === selectedSchoolSlug)?.short_name ?? null,
    [schools, selectedSchoolSlug],
  );

  const countCaptionText = useMemo(() => {
    const parts = [`${fusePosts.length} episodi`];
    if (showFavoritesOnly) parts.push('Preferiti');
    if (selectedSchoolName) parts.push(selectedSchoolName);
    return parts.join(' · ');
  }, [fusePosts.length, showFavoritesOnly, selectedSchoolName]);

  const renderItem = useCallback(({ item }: { item: EpisodeQuery }) => {
    const flatEpisode = flattenEpisode(item);
    const episodeParams: Episode = {
      title: flatEpisode.title,
      description: flatEpisode.description,
      audioUrl: flatEpisode.audioUrl,
      imageUrl: flatEpisode.coverImageUrl,
      schools: flatEpisode.schools.reduce(
        (acc: string, school: { short_name: string }) => `${acc} ${school.short_name}`,
        '',
      ),
      podcastTitle: flatEpisode.podcast.title,
      slug: flatEpisode.slug,
    };
    const previewText = stripMarkdown(flatEpisode.description);
    const savedProgress = getProgress(flatEpisode.audioUrl);
    const favorited = isFavorite(flatEpisode.audioUrl);
    const openEpisode = () => {
      router.push({
        pathname: '/episode',
        params: episodeParams,
      });
    };

    return (
      <Card
        style={{ margin: 10 }}
        onPress={openEpisode}
        accessible={true}
        accessibilityLabel={`Episodio: ${flatEpisode.title} di ${flatEpisode.podcast.title}`}
      >
        <Card.Cover source={{ uri: flatEpisode.coverImageUrl }} />
        <Card.Content>
          <Text style={{ marginTop: 15 }} variant="titleMedium">
            {flatEpisode.podcast.title}
          </Text>
          {flatEpisode.schools.map((school: { id: number; short_name: string }) => (
            <Text key={school.id} variant="titleMedium">
              {school.short_name}
            </Text>
          ))}
          <Text variant="bodySmall">{flatEpisode.date}</Text>
          <Text
            style={{ marginBottom: 4, marginTop: 8 }}
            variant="headlineSmall"
          >
            {flatEpisode.title}
          </Text>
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
          {savedProgress && savedProgress.positionSeconds >= MIN_RESUME_SECONDS ? (
            <View style={styles.progressWrap}>
              <Text variant="labelSmall" style={styles.progressCaption}>
                In ascolto · {formatDuration(savedProgress.positionSeconds)}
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
                              savedProgress.positionSeconds / savedProgress.durationSeconds,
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
        </Card.Content>
        <Card.Actions>
          <IconButton
            icon={favorited ? 'bookmark' : 'bookmark-outline'}
            iconColor={favorited ? theme.colors.primary : theme.colors.onSurfaceVariant}
            onPress={(e) => {
              e?.stopPropagation?.();
              toggleFavorite(episodeParams);
            }}
            accessibilityLabel={
              favorited
                ? `Rimuovi ${flatEpisode.title} dai preferiti`
                : `Salva ${flatEpisode.title} nei preferiti`
            }
          />
          <Button
            icon={'play'}
            mode="elevated"
            onPress={(e) => {
              e?.stopPropagation?.();
              openEpisode();
            }}
            buttonColor={theme.colors.primary}
            textColor={theme.colors.onPrimary}
            accessibilityLabel={`Apri episodio ${flatEpisode.title}`}
          >
            Apri
          </Button>
        </Card.Actions>
      </Card>
    );
  }, [
    router,
    theme.colors.primary,
    theme.colors.onPrimary,
    theme.colors.onSurfaceVariant,
    styles.descriptionPreview,
    styles.progressWrap,
    styles.progressCaption,
    styles.progressTrack,
    styles.progressFill,
    getProgress,
    isFavorite,
    toggleFavorite,
  ]);

  if (loading) {
    return <LoadingSpinner />;
  }

  if (error) {
    return <ErrorMessage message={error} onRetry={handleRetry} />;
  }

  return (
    <View style={styles.container}>
      <SafeAreaProvider>
        <Searchbar
          style={styles.searchBar}
          value={searchQuery}
          onChangeText={text => setSearchQuery(text)}
          icon="magnify"
          placeholder="Cerca..."
          accessibilityLabel="Cerca episodi"
        />

        {schools.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.chipsWrapper}
            contentContainerStyle={styles.chipsContent}
          >
            <Chip
              selected={selectedSchoolSlug === null && !showFavoritesOnly}
              onPress={() => {
                setSelectedSchoolSlug(null);
                setShowFavoritesOnly(false);
              }}
              style={styles.chip}
              compact
              accessibilityLabel="Mostra tutte le scuole"
            >
              Tutte
            </Chip>
            <Chip
              selected={showFavoritesOnly}
              icon={showFavoritesOnly ? 'bookmark' : 'bookmark-outline'}
              onPress={() => setShowFavoritesOnly((prev) => !prev)}
              style={styles.chip}
              compact
              accessibilityLabel="Filtra solo episodi preferiti"
            >
              {favoritesCount > 0 ? `Preferiti (${favoritesCount})` : 'Preferiti'}
            </Chip>
            {schools.map((school) => {
              const selected = selectedSchoolSlug === school.slug;
              return (
                <Chip
                  key={school.slug}
                  selected={selected}
                  onPress={() =>
                    setSelectedSchoolSlug((prev) =>
                      prev === school.slug ? null : school.slug,
                    )
                  }
                  style={styles.chip}
                  compact
                  accessibilityLabel={`Filtra per ${school.short_name}`}
                >
                  {school.short_name}
                </Chip>
              );
            })}
          </ScrollView>
        ) : null}

        <Text style={styles.countCaption}>{countCaptionText}</Text>

        {fusePosts?.length > 0 ? (
          <FlatList
            data={fusePosts}
            renderItem={renderItem}
            keyExtractor={item => item.id.toString()}
            ref={listRef}
            refreshing={refreshing}
            onRefresh={handleRefresh}
            onScroll={event => {
              const shouldShow = event.nativeEvent.contentOffset.y > CONTENT_OFFSET_THRESHOLD;
              setShowScrollTop(prev => (prev === shouldShow ? prev : shouldShow));
            }}
          />
        ) : (
          <View style={styles.emptyContainer}>
            <Text variant="titleMedium">
              {showFavoritesOnly && searchQuery.trim().length === 0
                ? 'Nessun episodio salvato nei preferiti'
                : 'Nessun episodio trovato'}
            </Text>
            {showFavoritesOnly && searchQuery.trim().length === 0 ? (
              <Text variant="bodySmall" style={styles.emptySubtitle}>
                Tocca l'icona segnalibro su un episodio per salvarlo qui.
              </Text>
            ) : null}
            <Image
              source={require('@/assets/undraw_page_not_found_su7k.png')}
              style={styles.emptyImage}
            />
          </View>
        )}
        {showScrollTop && (
          <IconButton
            icon="arrow-up-bold-circle"
            iconColor={Colors[colorScheme].tint}
            size={40}
            style={styles.scrollTopButton}
            onPress={() => {
              listRef.current?.scrollToOffset({ offset: 0, animated: true });
            }}
            accessibilityLabel="Torna in cima alla lista"
          />
        )}
      </SafeAreaProvider>
    </View>
  );
};

export default ExploreScreen;
