import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Image,
  Linking,
  ScrollView,
  Share,
  StyleSheet,
  View,
} from 'react-native';
import { Button, Text, useTheme } from 'react-native-paper';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import Markdown from 'react-native-markdown-display';
import { postFetchFirst, resolveStrapiMediaUrl } from '@/src/api/fetch';
import { PostQuery } from '@/src/api/types';
import LoadingSpinner from '@/src/components/LoadingSpinner';
import ErrorMessage from '@/src/components/ErrorMessage';
import {
  cachePost,
  extractInternalPostSlug,
  formatPostDate,
  getCachedPost,
  getPostWebUrl,
  normalizeArticleMarkdown,
  resolvePostImageUrl,
} from '@/src/utils/articleHelpers';

const ArticleContent: React.FC = () => {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ slug?: string | string[] }>();
  const rawSlug = Array.isArray(params.slug) ? params.slug[0] : params.slug;
  const normalizedSlug = typeof rawSlug === 'string' ? rawSlug.trim() : '';

  const [post, setPost] = useState<PostQuery | null>(() =>
    getCachedPost(normalizedSlug),
  );
  const [loading, setLoading] = useState<boolean>(
    () => !getCachedPost(normalizedSlug) && Boolean(normalizedSlug),
  );
  const [error, setError] = useState<string | null>(
    normalizedSlug ? null : "Impossibile caricare l'articolo.",
  );

  const fetchPost = useCallback(
    async (forceFetch = false) => {
      if (!normalizedSlug) {
        setPost(null);
        setError("Impossibile caricare l'articolo.");
        setLoading(false);
        return;
      }
      if (!forceFetch) {
        const cached = getCachedPost(normalizedSlug);
        if (cached) {
          setPost(cached);
          setError(null);
          setLoading(false);
          return;
        }
      }

      setLoading(true);
      setError(null);
      try {
        const fetched = (await postFetchFirst(normalizedSlug)) as PostQuery | undefined;
        if (!fetched) {
          throw new Error('Articolo non trovato');
        }
        cachePost(fetched);
        setPost(fetched);
      } catch (err) {
        console.error(err);
        setError("Impossibile caricare l'articolo.");
      } finally {
        setLoading(false);
      }
    },
    [normalizedSlug],
  );

  useEffect(() => {
    void fetchPost(false);
  }, [fetchPost]);

  const handleRetry = useCallback(() => {
    void fetchPost(true);
  }, [fetchPost]);

  const title = post?.title?.trim() || 'Articolo';
  const subtitle = post?.subtitle?.trim() || '';
  const dateLabel = formatPostDate(post?.date);
  const webUrl = getPostWebUrl(post?.slug ?? normalizedSlug);
  const imageUrl = useMemo(
    () => resolvePostImageUrl({ image: post?.image ?? null }, true),
    [post?.image],
  );
  const tags = useMemo(
    () => (post?.tags ?? []).filter((tag) => Boolean(tag?.name?.trim())),
    [post?.tags],
  );
  const articleMarkdown = useMemo(
    () => normalizeArticleMarkdown(post?.article),
    [post?.article],
  );

  const handleShare = useCallback(async () => {
    try {
      await Share.share({
        message: `${title} - Leggi su WeBe Radio: ${webUrl}`,
        url: webUrl,
      });
    } catch (err) {
      if (__DEV__) console.log('Share error:', err);
    }
  }, [title, webUrl]);

  const handleOpenWeb = useCallback(() => {
    Linking.openURL(webUrl).catch(() => {});
  }, [webUrl]);

  const handleLinkPress = useCallback(
    (url: string): boolean => {
      const internalSlug = extractInternalPostSlug(url);
      if (internalSlug) {
        if (internalSlug !== (post?.slug ?? normalizedSlug)) {
          router.push({
            pathname: '/article',
            params: { slug: internalSlug },
          });
        }
        return false;
      }
      const targetUrl = url.startsWith('/') ? resolveStrapiMediaUrl(url) : url;
      if (targetUrl) {
        Linking.openURL(targetUrl).catch(() => {});
      }
      return false;
    },
    [normalizedSlug, post?.slug, router],
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          flex: 1,
          backgroundColor: theme.colors.background,
        },
        contentContainer: {
          paddingHorizontal: 16,
          paddingTop: 14,
        },
        heroImage: {
          width: '100%',
          aspectRatio: 16 / 9,
          borderRadius: 16,
          backgroundColor: theme.colors.surfaceVariant,
        },
        metaRow: {
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 8,
          marginTop: 14,
        },
        date: {
          color: theme.colors.onSurfaceVariant,
        },
        tagsRow: {
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 6,
        },
        tagPill: {
          backgroundColor: theme.colors.secondaryContainer,
          borderRadius: 999,
          paddingHorizontal: 10,
          paddingVertical: 3,
        },
        tagText: {
          color: theme.colors.onSecondaryContainer,
          fontSize: 11,
          fontWeight: '600',
        },
        title: {
          fontSize: 24,
          lineHeight: 30,
          fontWeight: '700',
          color: theme.colors.onBackground,
          marginTop: 10,
        },
        subtitle: {
          fontSize: 16,
          lineHeight: 22,
          color: theme.colors.onSurfaceVariant,
          marginTop: 8,
        },
        actionsRow: {
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 8,
          marginTop: 14,
          marginBottom: 16,
        },
        divider: {
          height: StyleSheet.hairlineWidth,
          backgroundColor: theme.colors.outlineVariant,
          marginBottom: 16,
        },
      }),
    [theme],
  );

  const markdownStyle = useMemo(
    () => ({
      body: {
        backgroundColor: 'transparent',
        color: theme.colors.onBackground,
        fontSize: 15,
        lineHeight: 23,
      },
      heading1: {
        fontSize: 22,
        lineHeight: 28,
        fontWeight: '700',
        color: theme.colors.onBackground,
        marginTop: 18,
        marginBottom: 8,
      },
      heading2: {
        fontSize: 19,
        lineHeight: 25,
        fontWeight: '700',
        color: theme.colors.onBackground,
        marginTop: 16,
        marginBottom: 6,
      },
      heading3: {
        fontSize: 17,
        lineHeight: 23,
        fontWeight: '600',
        color: theme.colors.onBackground,
        marginTop: 14,
        marginBottom: 4,
      },
      heading4: {
        fontSize: 15,
        lineHeight: 21,
        fontWeight: '600',
        color: theme.colors.onBackground,
        marginTop: 12,
        marginBottom: 4,
      },
      paragraph: {
        marginTop: 0,
        marginBottom: 12,
        color: theme.colors.onBackground,
      },
      link: {
        color: theme.colors.primary,
        textDecorationLine: 'underline',
      },
      blockquote: {
        backgroundColor: theme.colors.surfaceVariant,
        borderLeftColor: theme.colors.primary,
        borderLeftWidth: 4,
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 6,
        marginVertical: 10,
      },
      bullet_list: {
        marginBottom: 12,
      },
      ordered_list: {
        marginBottom: 12,
      },
      list_item: {
        marginBottom: 4,
        color: theme.colors.onBackground,
      },
      hr: {
        backgroundColor: theme.colors.outlineVariant,
        height: StyleSheet.hairlineWidth,
        marginVertical: 16,
      },
      table: {
        borderWidth: 1,
        borderColor: theme.colors.outlineVariant,
        borderRadius: 8,
        marginVertical: 12,
        overflow: 'hidden',
      },
      thead: {
        backgroundColor: theme.colors.surfaceVariant,
      },
      th: {
        padding: 8,
        fontWeight: '700',
        color: theme.colors.onSurfaceVariant,
        borderBottomWidth: 1,
        borderColor: theme.colors.outlineVariant,
      },
      tr: {
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.outlineVariant,
      },
      td: {
        padding: 8,
        color: theme.colors.onBackground,
      },
      code_inline: {
        backgroundColor: theme.colors.surfaceVariant,
        color: theme.colors.onSurfaceVariant,
        paddingHorizontal: 4,
        borderRadius: 4,
      },
      fence: {
        backgroundColor: theme.colors.surfaceVariant,
        color: theme.colors.onSurfaceVariant,
        padding: 12,
        borderRadius: 8,
        marginVertical: 10,
      },
    }),
    [theme],
  );

  if (loading) {
    return <LoadingSpinner />;
  }

  if (error || !post) {
    return (
      <ErrorMessage
        message={error ?? "Impossibile caricare l'articolo."}
        onRetry={handleRetry}
      />
    );
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[
        styles.contentContainer,
        { paddingBottom: Math.max(32, insets.bottom + 24) },
      ]}
    >
      <Image
        source={{ uri: imageUrl }}
        style={styles.heroImage}
        resizeMode="cover"
        accessible={true}
        accessibilityLabel={`Immagine per ${title}`}
      />

      {dateLabel || tags.length > 0 ? (
        <View style={styles.metaRow}>
          {dateLabel ? (
            <Text variant="labelMedium" style={styles.date}>
              {dateLabel}
            </Text>
          ) : null}
          {tags.length > 0 ? (
            <View style={styles.tagsRow}>
              {tags.map((tag) => (
                <View key={tag.id ?? tag.name} style={styles.tagPill}>
                  <Text style={styles.tagText}>#{tag.name.trim()}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      <Text style={styles.title}>{title}</Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}

      <View style={styles.actionsRow}>
        <Button
          mode="outlined"
          icon="share-variant"
          compact
          onPress={handleShare}
          accessibilityLabel={`Condividi articolo ${title}`}
        >
          Condividi
        </Button>
        <Button
          mode="outlined"
          icon="open-in-new"
          compact
          onPress={handleOpenWeb}
          accessibilityLabel={`Apri articolo ${title} sul web`}
        >
          Apri sul web
        </Button>
      </View>

      <View style={styles.divider} />

      <Markdown style={markdownStyle} onLinkPress={handleLinkPress}>
        {articleMarkdown}
      </Markdown>
    </ScrollView>
  );
};

const ArticleScreen: React.FC = () => (
  <SafeAreaProvider>
    <ArticleContent />
  </SafeAreaProvider>
);

export default ArticleScreen;
