export type Episode = {
  title: string;
  description: string;
  imageUrl: string;
  audioUrl: string;
  slug?: string;
};

export type EpisodeCardProps = Episode & {
  cardTitle?: string;
  cardSubtitle?: string;
};
