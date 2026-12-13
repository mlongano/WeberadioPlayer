import Fuse from 'fuse.js';
import type { EpisodeQuery, SchoolQuery } from '../../api/types';
import {
  deriveSchoolsFromEpisodes,
  episodeMatchesSchool,
  EXPLORE_SEARCH_KEYS,
} from '../episodeFilters';

const maffeiSchool: SchoolQuery = {
  id: 1,
  name: 'Liceo Andrea Maffei',
  short_name: 'Liceo Maffei',
  slug: 'maffei',
};

const marconiSchool: SchoolQuery = {
  id: 2,
  name: 'ITT Guglielmo Marconi',
  short_name: 'ITT Marconi',
  slug: 'itt-marconi',
};

const rosaBiancaSchool: SchoolQuery = {
  id: 3,
  name: 'Istituto La Rosa Bianca',
  short_name: 'La Rosa Bianca',
  slug: 'la-rosa-bianca',
};

function makeEpisode(
  overrides: Partial<EpisodeQuery> & Pick<EpisodeQuery, 'id' | 'title' | 'slug' | 'schools'>,
): EpisodeQuery {
  return {
    subtitle: '',
    date: '2026-03-08',
    description: '',
    episode_number: 1,
    spreaker_id: null,
    spreaker_limited: false,
    tags: [],
    cover: null,
    audio: null,
    podcast: {
      id: 10,
      title: 'Pot-Pourri',
      slug: 'pot-pourri',
      date: '2025-01-01',
      description: 'Podcast collaborativo tra scuole',
      schools: [maffeiSchool, marconiSchool],
      cover: null,
    },
    ...overrides,
  } as EpisodeQuery;
}

const maffeiEpisode = makeEpisode({
  id: 101,
  title: 'Alt-Rock-Café: oltre le urla',
  slug: 'alt-rock-cafe',
  schools: [maffeiSchool],
});

const marconiEpisode = makeEpisode({
  id: 102,
  title: 'San Valentino 2026',
  slug: 'san-valentino-2026',
  schools: [marconiSchool],
});

const unattributedEpisode = makeEpisode({
  id: 103,
  title: 'Episodio senza scuola',
  slug: 'episodio-senza-scuola',
  schools: [],
});

describe('episodeMatchesSchool', () => {
  it('matches all episodes when no school filter is selected', () => {
    expect(episodeMatchesSchool(maffeiEpisode, null)).toBe(true);
    expect(episodeMatchesSchool(marconiEpisode, null)).toBe(true);
    expect(episodeMatchesSchool(unattributedEpisode, null)).toBe(true);
  });

  it('matches strictly on episode schools and ignores podcast.schools on shared podcasts', () => {
    expect(episodeMatchesSchool(maffeiEpisode, 'maffei')).toBe(true);
    expect(episodeMatchesSchool(maffeiEpisode, 'itt-marconi')).toBe(false);

    expect(episodeMatchesSchool(marconiEpisode, 'itt-marconi')).toBe(true);
    expect(episodeMatchesSchool(marconiEpisode, 'maffei')).toBe(false);
  });

  it('does not match episodes with empty schools even if podcast has the selected school', () => {
    expect(episodeMatchesSchool(unattributedEpisode, 'itt-marconi')).toBe(false);
    expect(episodeMatchesSchool(unattributedEpisode, 'maffei')).toBe(false);
  });
});

describe('deriveSchoolsFromEpisodes', () => {
  it('collects unique school options strictly from episode schools and ignores podcast.schools', () => {
    const soloPodEpisode = makeEpisode({
      id: 104,
      title: 'Solo Podcast School',
      slug: 'solo-podcast-school',
      schools: [maffeiSchool],
      podcast: {
        id: 20,
        title: 'Good Morning School',
        slug: 'good-morning-school',
        date: '2025-01-01',
        description: '',
        schools: [rosaBiancaSchool, marconiSchool],
        cover: null,
      },
    });

    expect(deriveSchoolsFromEpisodes([soloPodEpisode])).toEqual([
      { slug: 'maffei', short_name: 'Liceo Maffei' },
    ]);
  });

  it('deduplicates schools across multiple episodes and falls back to name when short_name is empty', () => {
    const customSchool: SchoolQuery = {
      id: 4,
      name: 'Istituto Guetti',
      short_name: '',
      slug: 'guetti',
    };
    const ep1 = makeEpisode({ id: 201, title: 'Ep 1', slug: 'ep-1', schools: [marconiSchool] });
    const ep2 = makeEpisode({ id: 202, title: 'Ep 2', slug: 'ep-2', schools: [marconiSchool, customSchool] });

    expect(deriveSchoolsFromEpisodes([ep1, ep2])).toEqual([
      { slug: 'itt-marconi', short_name: 'ITT Marconi' },
      { slug: 'guetti', short_name: 'Istituto Guetti' },
    ]);
  });
});

describe('EXPLORE_SEARCH_KEYS with Fuse', () => {
  const fuse = new Fuse([maffeiEpisode, marconiEpisode], {
    includeScore: true,
    keys: EXPLORE_SEARCH_KEYS,
    threshold: 0,
    includeMatches: true,
    ignoreLocation: true,
    useExtendedSearch: true,
    findAllMatches: true,
  });

  it('excludes podcast.schools from text search so searching "Marconi" skips Liceo Maffei Pot-Pourri episodes', () => {
    const results = fuse.search('Marconi').map((r) => r.item.slug);
    expect(results).toEqual(['san-valentino-2026']);
  });

  it('still matches shared podcast title when searching the podcast name', () => {
    const results = fuse.search('Pot-Pourri').map((r) => r.item.slug);
    expect(results).toEqual(['alt-rock-cafe', 'san-valentino-2026']);
  });
});
