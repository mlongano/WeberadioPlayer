import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import EpisodeCard from '@/src/components/EpisodeCard';
import { SafeAreaProvider } from 'react-native-safe-area-context';

type Episode = {
  title: string;
  description: string;
  imageUrl: string;
  audioUrl: string;
  schools: string;
  podcastTitle: string;
  slug?: string;
};

const EpisodeScreen: React.FC = () => {
  const { title, description, imageUrl, audioUrl, schools, podcastTitle, slug } =
    useLocalSearchParams<Episode>();

  return (
    <SafeAreaProvider>
      <EpisodeCard
        title={title}
        description={description}
        audioUrl={audioUrl}
        imageUrl={imageUrl}
        slug={slug}
        cardTitle={podcastTitle}
        cardSubtitle={schools}
      />
    </SafeAreaProvider>
  );
};

export default EpisodeScreen;
