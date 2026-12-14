import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  episodeStorageService,
  normalizeEpisodeKey,
  PlaybackProgressEntry,
  SavedEpisode,
  SavedEpisodeMetadata,
} from '../services/EpisodeStorageService';

export function useEpisodeStorage() {
  const snapshot = useSyncExternalStore(
    episodeStorageService.subscribe,
    episodeStorageService.getSnapshot,
    episodeStorageService.getSnapshot,
  );

  const continueListening = useMemo<PlaybackProgressEntry[]>(
    () =>
      Object.values(snapshot.progressByUrl).sort(
        (a, b) => b.updatedAt - a.updatedAt,
      ),
    [snapshot.progressByUrl],
  );

  const favorites = useMemo<SavedEpisode[]>(
    () =>
      Object.values(snapshot.favoritesByUrl).sort(
        (a, b) => b.savedAt - a.savedAt,
      ),
    [snapshot.favoritesByUrl],
  );

  const isFavorite = useCallback(
    (audioUrl: string) => Boolean(snapshot.favoritesByUrl[normalizeEpisodeKey(audioUrl)]),
    [snapshot.favoritesByUrl],
  );

  const toggleFavorite = useCallback(
    (episode: SavedEpisodeMetadata) => episodeStorageService.toggleFavorite(episode),
    [],
  );

  const getProgress = useCallback(
    (audioUrl: string) => snapshot.progressByUrl[normalizeEpisodeKey(audioUrl)] ?? null,
    [snapshot.progressByUrl],
  );

  const clearProgress = useCallback((audioUrl: string) => {
    episodeStorageService.clearProgress(audioUrl);
  }, []);

  return useMemo(
    () => ({
      hydrated: snapshot.hydrated,
      progressByUrl: snapshot.progressByUrl,
      favoritesByUrl: snapshot.favoritesByUrl,
      continueListening,
      favorites,
      favoritesCount: favorites.length,
      isFavorite,
      toggleFavorite,
      getProgress,
      clearProgress,
    }),
    [
      snapshot.hydrated,
      snapshot.progressByUrl,
      snapshot.favoritesByUrl,
      continueListening,
      favorites,
      isFavorite,
      toggleFavorite,
      getProgress,
      clearProgress,
    ],
  );
}
