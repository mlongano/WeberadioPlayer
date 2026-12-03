import React, { useState, useEffect, useRef, useMemo, useCallback, useDeferredValue } from 'react';

import { View, Image, StyleSheet } from 'react-native';
import {
  Text,
  useTheme,
  Card,
  Searchbar,
  Button,
  IconButton,
} from 'react-native-paper';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/src/components/useColorScheme';
import { episodesFetchAll, flattenEpisode, queryEpisodes } from '../../src/api/fetch';
import Fuse from 'fuse.js';
import LoadingSpinner from '@/src/components/LoadingSpinner';
import ErrorMessage from '@/src/components/ErrorMessage';

import { useRouter } from 'expo-router';
import Markdown from 'react-native-markdown-display';
import { EpisodeQuery } from '../../src/api/types';
import { FlatList, GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

type Episode = {
  title: string;
  description: string;
  audioUrl: string;
  imageUrl: string;
  schools: string;
  podcastTitle: string;
};

const ExploreScreen: React.FC = () => {
  const [episodes, setEpisodes] = useState<EpisodeQuery[]>([]);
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
      const episodes = await episodesFetchAll(query);
      setEpisodes(episodes);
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
  const markdownStyle = useMemo(() => ({
    body: {
      backgroundColor: theme.colors.background,
      color: theme.colors.onBackground,
      fontSize: 14,
    },
  }), [theme.colors.background, theme.colors.onBackground]);
  const styles = useMemo(() => StyleSheet.create({
    scrollTopButton: {
      position: 'absolute',
      bottom: 0,
      right: 0,
    },
  }), []);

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

  const fuse = useMemo(() => new Fuse(episodes, fuseOptions), [episodes, fuseOptions]);
  const deferredQuery = useDeferredValue(searchQuery);
  const fusePosts =
    deferredQuery.length > 0
      ? fuse.search(deferredQuery).map((result) => result.item)
      : episodes;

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
    };

    return (
      <Card style={{ margin: 10 }} onPress={() => { }} accessible={true} accessibilityLabel={`Episodio: ${flatEpisode.title} di ${flatEpisode.podcast.title}`}>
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
            style={{ marginBottom: 5, marginTop: 10 }}
            variant="headlineSmall">
            {flatEpisode.title}
          </Text>
          <Markdown style={markdownStyle}>
            {flatEpisode.description ?? ''}
          </Markdown>
        </Card.Content>
        <Card.Actions>
          <Button
            icon={'play'}
            mode="elevated"
            onPress={() => {
              router.push({
                pathname: '/episode',
                params: episodeParams,
              });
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
  }, [router, theme.colors.primary, theme.colors.onPrimary, markdownStyle]);

  if (loading) {
    return <LoadingSpinner />;
  }

  if (error) {
    return <ErrorMessage message={error} onRetry={handleRetry} />;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <Searchbar
          style={{ marginBottom: 10, marginTop: 10 }}
          value={searchQuery}
          onChangeText={text => setSearchQuery(text)}
          icon="magnify"
          placeholder="Cerca..."
          accessibilityLabel="Cerca episodi"
        />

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
          <View>
            <Text>Nessun episodio trovato</Text>
            <Image
              source={require('@/assets/undraw_page_not_found_su7k.png')}
              style={{ resizeMode: 'contain', width: '100%', height: '100%' }}
            />
          </View>
        )}
        {showScrollTop && (
          <IconButton
            icon="arrow-up-bold-circle"
            iconColor={Colors[colorScheme].tint}
            size={40}
            // previously configured Icon props
            style={styles.scrollTopButton}
            onPress={() => {
              listRef.current?.scrollToOffset({ offset: 0, animated: true });
            }}
            accessibilityLabel="Torna in cima alla lista"
          />
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
};

export default ExploreScreen;
