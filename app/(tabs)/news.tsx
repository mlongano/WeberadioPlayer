import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { View, StyleSheet, FlatList, Image } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { fetchHeroConfig, postsFetchAll, queryPosts } from '../../src/api/fetch';
import { PostQuery } from '../../src/api/types';
import LoadingSpinner from '@/src/components/LoadingSpinner';
import ErrorMessage from '@/src/components/ErrorMessage';
import ArticleCard from '@/src/components/ArticleCard';
import { cachePost, cachePosts } from '@/src/utils/articleHelpers';

const NewsScreen: React.FC = () => {
  const router = useRouter();
  const [posts, setPosts] = useState<PostQuery[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [heroImageUrl, setHeroImageUrl] = useState<string | undefined>(undefined);

  const fetchPosts = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const query = {
        sort: 'date:desc',
        ...queryPosts,
      };
      const posts = await postsFetchAll(query);
      const loadedPosts: PostQuery[] = Array.isArray(posts) ? posts : [];
      cachePosts(loadedPosts);
      setPosts(loadedPosts);
    } catch (err) {
      console.error(err);
      setError('Impossibile caricare le notizie.');
    } finally {
      if (isRefresh) {
        setRefreshing(false);
      } else {
        setLoading(false);
      }
    }
  }, []);

  const handleRefresh = useCallback(() => {
    fetchPosts(true);
  }, [fetchPosts]);

  const handleRetry = useCallback(() => {
    fetchPosts(false);
  }, [fetchPosts]);

  useEffect(() => {
    fetchPosts();
  }, [fetchPosts]);

  useEffect(() => {
    let mounted = true;
    fetchHeroConfig()
      .then((cfg) => {
        if (mounted && cfg.images.blog) {
          setHeroImageUrl(cfg.images.blog);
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
      backgroundColor: theme.colors.background,
    },
    listContent: {
      padding: 16,
      paddingBottom: 28,
    },
    separator: {
      height: 14,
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

  const listHeader = useMemo(() => {
    if (!heroImageUrl) return null;
    return (
      <View style={styles.heroBanner}>
        <Image
          source={{ uri: heroImageUrl }}
          style={styles.heroBannerImage}
          resizeMode="contain"
          accessible={true}
          accessibilityLabel="Illustrazione Notizie WeBe Radio"
        />
        <View style={styles.heroBannerText}>
          <Text style={styles.heroBannerTitle}>Notizie da WeBe Radio</Text>
          <Text style={styles.heroBannerSub}>Novità, eventi e aggiornamenti dalla rete</Text>
        </View>
      </View>
    );
  }, [heroImageUrl, styles]);

  const handleOpenPost = useCallback(
    (post: PostQuery) => {
      cachePost(post);
      router.push({
        pathname: '/article',
        params: { slug: post.slug },
      });
    },
    [router],
  );

  const renderItem = useCallback(
    ({ item }: { item: PostQuery }) => (
      <ArticleCard post={item} onPress={handleOpenPost} />
    ),
    [handleOpenPost],
  );

  const renderSeparator = useCallback(
    () => <View style={styles.separator} />,
    [styles.separator],
  );

  if (loading) {
    return <LoadingSpinner />;
  }

  if (error) {
    return <ErrorMessage message={error} onRetry={handleRetry} />;
  }

  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={styles.listContent}
      data={posts}
      ListHeaderComponent={listHeader ?? undefined}
      renderItem={renderItem}
      ItemSeparatorComponent={renderSeparator}
      keyExtractor={(item) => item.id.toString()}
      refreshing={refreshing}
      onRefresh={handleRefresh}
    />
  );
};

export default NewsScreen;
