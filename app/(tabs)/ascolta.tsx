import React, { useCallback, useEffect, useState } from 'react';
import { episodesFetchAll, queryEpisodes } from '../../src/api/fetch';
import { EpisodeQuery } from '../../src/api/types';
import LoadingSpinner from '@/src/components/LoadingSpinner';
import ErrorMessage from '@/src/components/ErrorMessage';
import RandomEpisode from '@/src/components/RandomEpisode';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from 'react-native-paper';

const HomeScreen: React.FC = () => {
  const { colors } = useTheme();
  const [episodes, setEpisodes] = useState<EpisodeQuery[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const fetchEpisodes = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const query = {
        sort: 'date:desc',
        ...queryEpisodes,
      };
      const fetchedEpisodes = await episodesFetchAll(query);
      setEpisodes(fetchedEpisodes);
    } catch (err) {
      console.error(err);
      setError('Impossibile caricare gli episodi.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchEpisodes();
  }, [fetchEpisodes]);

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: colors.background }}>
      {isLoading
        ? <LoadingSpinner />
        : error
          ? <ErrorMessage message={error} onRetry={fetchEpisodes} />
          : <RandomEpisode episodes={episodes} />}
    </SafeAreaView>
  );
};

export default HomeScreen;
