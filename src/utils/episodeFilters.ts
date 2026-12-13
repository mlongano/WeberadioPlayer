import type { EpisodeQuery } from '../api/types';

export type SchoolFilterOption = {
  slug: string;
  short_name: string;
};

/**
 * Fuse search keys for the Explore screen.
 * Intentionally excludes `podcast.schools.*` so shared/collaborative podcasts
 * (e.g. Pot-Pourri, Good Morning School) match only the episode's own attributed schools.
 */
export const EXPLORE_SEARCH_KEYS: string[] = [
  'title',
  'slug',
  'description',
  'date',
  'tags.name',
  'podcast.tags.name',
  'podcast.title',
  'podcast.slug',
  'podcast.description',
  'schools.name',
  'schools.short_name',
  'schools.slug',
];

/**
 * Check whether an episode belongs to the selected school filter based strictly
 * on episode-level `schools`, avoiding cross-school bleed from `podcast.schools`.
 */
export function episodeMatchesSchool(
  ep: Pick<EpisodeQuery, 'schools'>,
  selectedSchoolSlug: string | null,
): boolean {
  if (!selectedSchoolSlug) {
    return true;
  }
  return Boolean(ep.schools?.some((s) => s.slug === selectedSchoolSlug));
}

/**
 * Derive deduplicated school filter options solely from episode-level `schools`.
 */
export function deriveSchoolsFromEpisodes(
  list: Pick<EpisodeQuery, 'schools'>[],
): SchoolFilterOption[] {
  const seen = new Map<string, SchoolFilterOption>();
  for (const ep of list) {
    for (const s of ep.schools ?? []) {
      if (s?.slug && !seen.has(s.slug)) {
        seen.set(s.slug, { slug: s.slug, short_name: s.short_name || s.name });
      }
    }
  }
  return Array.from(seen.values());
}
