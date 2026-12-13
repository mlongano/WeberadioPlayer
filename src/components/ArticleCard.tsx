import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, Card, Text, useTheme } from 'react-native-paper';
import { PostQuery } from '@/src/api/types';
import {
  formatPostDate,
  getArticlePreview,
  resolvePostImageUrl,
} from '@/src/utils/articleHelpers';

type ArticleCardProps = {
  post: PostQuery;
  onPress: (post: PostQuery) => void;
};

const ArticleCard: React.FC<ArticleCardProps> = ({ post, onPress }) => {
  const theme = useTheme();
  const title = post.title?.trim() || 'Articolo';
  const imageUrl = resolvePostImageUrl(post, false);
  const dateLabel = formatPostDate(post.date);
  const previewText = getArticlePreview(post);
  const visibleTags = useMemo(
    () => (post.tags ?? []).filter((tag) => Boolean(tag?.name?.trim())).slice(0, 3),
    [post.tags],
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        card: {
          overflow: 'hidden',
        },
        cover: {
          backgroundColor: theme.colors.surfaceVariant,
        },
        content: {
          paddingTop: 14,
        },
        date: {
          color: theme.colors.onSurfaceVariant,
          marginBottom: 4,
        },
        title: {
          fontWeight: '700',
          color: theme.colors.onSurface,
        },
        preview: {
          marginTop: 8,
          color: theme.colors.onSurfaceVariant,
          lineHeight: 20,
        },
        tagsRow: {
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 6,
          marginTop: 12,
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
        actions: {
          paddingHorizontal: 12,
          paddingBottom: 12,
          paddingTop: 4,
        },
        readButtonContent: {
          flexDirection: 'row-reverse',
        },
      }),
    [theme],
  );

  return (
    <Card
      style={styles.card}
      onPress={() => onPress(post)}
      accessible={true}
      accessibilityRole="button"
      accessibilityLabel={`Articolo: ${title}`}
    >
      <Card.Cover
        source={{ uri: imageUrl }}
        style={styles.cover}
        accessibilityLabel={`Immagine per ${title}`}
      />
      <Card.Content style={styles.content}>
        {dateLabel ? (
          <Text variant="labelMedium" style={styles.date}>
            {dateLabel}
          </Text>
        ) : null}
        <Text variant="titleLarge" style={styles.title} numberOfLines={3}>
          {title}
        </Text>
        {previewText ? (
          <Text
            variant="bodyMedium"
            numberOfLines={3}
            ellipsizeMode="tail"
            style={styles.preview}
          >
            {previewText}
          </Text>
        ) : null}
        {visibleTags.length > 0 ? (
          <View style={styles.tagsRow}>
            {visibleTags.map((tag) => (
              <View key={tag.id ?? tag.name} style={styles.tagPill}>
                <Text style={styles.tagText}>#{tag.name.trim()}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </Card.Content>
      <Card.Actions style={styles.actions}>
        <Button
          mode="contained-tonal"
          icon="arrow-right"
          contentStyle={styles.readButtonContent}
          compact
          onPress={(e) => {
            e?.stopPropagation?.();
            onPress(post);
          }}
          accessibilityLabel={`Leggi articolo ${title}`}
        >
          Leggi articolo
        </Button>
      </Card.Actions>
    </Card>
  );
};

export default ArticleCard;
