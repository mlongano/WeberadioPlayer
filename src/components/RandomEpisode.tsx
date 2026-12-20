import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import Feather from '@expo/vector-icons/Feather';
import EpisodeCard from './EpisodeCard';
import { flattenEpisode } from '@/src/api/fetch';
import { Episode, EpisodeQuery } from '@/src/api/types';
import { audioManager } from '@/src/services/AudioManager';

/** Picks a random playable episode, avoiding the current one when there is an alternative. */
export function pickRandomEpisode(playable: Episode[], currentSlug?: string): Episode | null {
  if (playable.length === 0) return null;
  const pool = playable.length > 1 && currentSlug
    ? playable.filter(ep => ep.slug !== currentSlug)
    : playable;
  return pool[Math.floor(Math.random() * pool.length)];
}

const RandomEpisode: React.FC<{ episodes: EpisodeQuery[] }> = ({ episodes }) => {
  const { colors } = useTheme();
  const [selectedEpisode, setSelectedEpisode] = useState<Episode | null>(null);

  const playable = useMemo(
    () => episodes.map(flattenEpisode).filter(ep => ep.audioUrl && ep.audioUrl.trim() !== ''),
    [episodes],
  );

  const shuffle = useCallback(() => {
    const state = audioManager.getSnapshot();
    if (state.currentSource?.type === 'episode' && state.isPlaying) {
      void audioManager.stop();
    }
    setSelectedEpisode(current => pickRandomEpisode(playable, current?.slug));
  }, [playable]);

  useEffect(() => {
    setSelectedEpisode(pickRandomEpisode(playable));
  }, [playable]);

  const header = (
    <View style={styles.header}>
      <View style={styles.headerText}>
        <Text style={styles.title} accessibilityRole="header">Ascolta</Text>
        <Text style={[styles.subtitle, { color: colors.onSurfaceVariant }]}>
          Un episodio a sorpresa dalle scuole
        </Text>
      </View>
      <Pressable
        onPress={shuffle}
        style={({ pressed }) => [styles.shuffle, {
          borderColor: colors.outlineVariant, opacity: pressed ? 0.6 : 1,
        }]}
        accessibilityRole="button"
        accessibilityLabel="Scegli un altro episodio a caso"
      >
        <Feather name="shuffle" size={18} color={colors.primary} />
        <Text style={[styles.shuffleLabel, { color: colors.primary }]}>Un altro</Text>
      </Pressable>
    </View>
  );

  if (!selectedEpisode) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        {header}
        <Text style={[styles.empty, { color: colors.onSurfaceVariant }]}>
          Nessun episodio disponibile al momento.
        </Text>
      </View>
    );
  }

  return (
    <EpisodeCard
      header={header}
      eyebrow="Episodio a sorpresa"
      title={selectedEpisode.title}
      description={selectedEpisode.description}
      audioUrl={selectedEpisode.audioUrl}
      imageUrl={selectedEpisode.coverImageUrl}
      slug={selectedEpisode.slug}
      cardTitle={selectedEpisode.podcast.title}
      cardSubtitle={selectedEpisode.schools.map(school => school.short_name).filter(Boolean).join(' · ')}
      refreshControl={
        <RefreshControl
          refreshing={false}
          onRefresh={shuffle}
          tintColor={colors.primary}
          colors={[colors.primary]}
          accessibilityLabel="Scorri per un episodio casuale"
        />
      }
    />
  );
};

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: 22, paddingRight: 16, minHeight: 58, gap: 12 },
  headerText: { flex: 1 },
  title: { fontSize: 21, fontWeight: '800', letterSpacing: -0.7 },
  subtitle: { fontSize: 13, marginTop: 1 },
  shuffle: {
    flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40,
    paddingHorizontal: 14, borderRadius: 20, borderWidth: 1,
  },
  shuffleLabel: { fontSize: 14, fontWeight: '700' },
  empty: { margin: 22, fontSize: 15 },
});

export default RandomEpisode;
