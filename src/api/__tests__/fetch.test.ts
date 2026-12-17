import {
  clearHeroConfigCache,
  DEFAULT_EPISODE_COVER_URL,
  episodesFetchAll,
  fetchHeroConfig,
  flattenEpisode,
  isPlayableEpisode,
  isValidPodcast,
  isValidSchool,
  podcastsFetchAll,
  resolveStrapiMediaUrl,
  schoolsFetchAllBasic,
  strapiFetch,
} from '../fetch';
import { EpisodeQuery, PodcastQuery, SchoolQuery } from '../types';

jest.mock('../../utils/config', () => ({
  Config: {
    STRAPI_URL_BASE: 'https://api.test.com',
  },
}));

const mockEpisodeQuery: EpisodeQuery = {
  id: 42,
  title: 'Test Episode',
  slug: 'test-episode',
  date: '2024-06-15',
  description: 'A test episode description',
  episode_number: 3,
  spreaker_id: null,
  spreaker_limited: false,
  tags: [
    { id: 1, name: 'music' },
    { id: 2, name: 'interview' },
  ],
  cover: {
    id: 10,
    url: '/uploads/cover.jpg',
    caption: null,
    hash: 'cover_hash',
    ext: '.jpg',
    width: 800,
    height: 800,
    size: 120,
  },
  audio: {
    id: 20,
    caption: null,
    url: '/uploads/episode.mp3',
  },
  schools: [
    {
      id: 100,
      name: 'Scuola Test',
      short_name: 'ST',
      slug: 'scuola-test',
    },
  ],
  podcast: {
    id: 200,
    title: 'Test Podcast',
    slug: 'test-podcast',
    date: '2024-01-01',
    description: 'Podcast desc',
    schools: [
      {
        id: 100,
        name: 'Scuola Test',
        short_name: 'ST',
        slug: 'scuola-test',
      },
    ],
    cover: {
      id: 30,
      url: '/uploads/podcast-cover.jpg',
      caption: null,
      hash: 'pc_hash',
      ext: '.jpg',
      width: 600,
      height: 600,
      size: 80,
    },
  },
};

describe('flattenEpisode', () => {
  it('maps EpisodeQuery to flat Episode structure', () => {
    const result = flattenEpisode(mockEpisodeQuery);

    expect(result.id).toBe(42);
    expect(result.title).toBe('Test Episode');
    expect(result.slug).toBe('test-episode');
    expect(result.date).toBe('2024-06-15');
    expect(result.description).toBe('A test episode description');
    expect(result.episode_number).toBe(3);
    expect(result.spreaker_id).toBeNull();
    expect(result.spreaker_limited).toBe(false);
  });

  it('extracts tag names from nested structure', () => {
    const result = flattenEpisode(mockEpisodeQuery);
    expect(result.tags).toEqual(['music', 'interview']);
  });

  it('constructs full URLs using Config.STRAPI_URL_BASE', () => {
    const result = flattenEpisode(mockEpisodeQuery);
    expect(result.coverImageUrl).toBe('https://api.test.com/uploads/cover.jpg');
    expect(result.audioUrl).toBe('https://api.test.com/uploads/episode.mp3');
  });

  it('flattens schools from Strapi wrapper format', () => {
    const result = flattenEpisode(mockEpisodeQuery);
    expect(result.schools).toEqual([
      { id: 100, name: 'Scuola Test', short_name: 'ST', slug: 'scuola-test' },
    ]);
  });

  it('flattens nested podcast with its own schools', () => {
    const result = flattenEpisode(mockEpisodeQuery);
    expect(result.podcast.id).toBe(200);
    expect(result.podcast.title).toBe('Test Podcast');
    expect(result.podcast.coverImageUrl).toBe('https://api.test.com/uploads/podcast-cover.jpg');
    expect(result.podcast.schools).toEqual([
      { id: 100, name: 'Scuola Test', short_name: 'ST', slug: 'scuola-test' },
    ]);
  });

  it('falls back to podcast cover when episode cover is missing', () => {
    const result = flattenEpisode({
      ...mockEpisodeQuery,
      cover: null,
    });
    expect(result.coverImageUrl).toBe('https://api.test.com/uploads/podcast-cover.jpg');
  });

  it('falls back to default logo when both episode and podcast covers are missing', () => {
    const result = flattenEpisode({
      ...mockEpisodeQuery,
      cover: null,
      podcast: mockEpisodeQuery.podcast
        ? { ...mockEpisodeQuery.podcast, cover: null }
        : null,
    });
    expect(result.coverImageUrl).toBe(DEFAULT_EPISODE_COVER_URL);
    expect(result.podcast.coverImageUrl).toBe(DEFAULT_EPISODE_COVER_URL);
  });

  it('returns empty audioUrl when audio is missing or blank and preserves absolute audio URLs', () => {
    expect(flattenEpisode({ ...mockEpisodeQuery, audio: null }).audioUrl).toBe('');
    expect(
      flattenEpisode({
        ...mockEpisodeQuery,
        audio: { id: 20, caption: null, url: '   ' },
      }).audioUrl,
    ).toBe('');
    expect(
      flattenEpisode({
        ...mockEpisodeQuery,
        audio: { id: 20, caption: null, url: 'https://cdn.example.com/ep.mp3' },
      }).audioUrl,
    ).toBe('https://cdn.example.com/ep.mp3');
  });
});

describe('resolveStrapiMediaUrl and Strapi resilience validators', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('resolves relative media URLs cleanly and rejects empty or slash-only values', () => {
    expect(resolveStrapiMediaUrl(null)).toBeUndefined();
    expect(resolveStrapiMediaUrl(undefined)).toBeUndefined();
    expect(resolveStrapiMediaUrl('   ')).toBeUndefined();
    expect(resolveStrapiMediaUrl('/')).toBeUndefined();
    expect(resolveStrapiMediaUrl('/uploads/ep.mp3')).toBe('https://api.test.com/uploads/ep.mp3');
    expect(resolveStrapiMediaUrl('https://cdn.test.com/ep.mp3')).toBe(
      'https://cdn.test.com/ep.mp3',
    );
  });

  it('validates playable episodes, valid podcasts, and valid schools', () => {
    expect(isPlayableEpisode(mockEpisodeQuery)).toBe(true);
    expect(isPlayableEpisode({ ...mockEpisodeQuery, audio: null })).toBe(false);
    expect(isPlayableEpisode({ ...mockEpisodeQuery, title: '  ' })).toBe(false);
    expect(isPlayableEpisode({ ...mockEpisodeQuery, slug: '' })).toBe(false);

    const validPodcast: PodcastQuery = {
      id: 200,
      title: 'Test Podcast',
      slug: 'test-podcast',
      date: '2024-01-01',
      description: 'Desc',
      schools: [],
      cover: null,
    };
    expect(isValidPodcast(validPodcast)).toBe(true);
    expect(
      isValidPodcast({ ...validPodcast, episodes: [{ ...mockEpisodeQuery, audio: null }] }),
    ).toBe(false);
    expect(isValidPodcast({ ...validPodcast, episodes: [] })).toBe(false);
    expect(isValidPodcast({ ...validPodcast, episodes: [mockEpisodeQuery] })).toBe(true);

    const validSchool: SchoolQuery = {
      id: 1,
      name: 'Istituto Marconi',
      short_name: 'Marconi',
      slug: 'marconi',
    };
    expect(isValidSchool(validSchool)).toBe(true);
    expect(isValidSchool({ ...validSchool, slug: '  ' })).toBe(false);
    expect(isValidSchool({ ...validSchool, name: '', short_name: '' })).toBe(false);
  });

  it('episodesFetchAll sends audio filter upstream and filters unplayable episodes downstream', async () => {
    const requestedUrls: string[] = [];
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          data: [
            mockEpisodeQuery,
            { ...mockEpisodeQuery, id: 43, slug: 'no-audio', audio: null },
            { ...mockEpisodeQuery, id: 44, slug: 'blank-title', title: '   ' },
          ],
          meta: { pagination: { page: 1, pageSize: 50, pageCount: 1, total: 3 } },
        }),
      } as unknown as Response;
    }) as typeof fetch;

    const result = await episodesFetchAll({ sort: 'date:desc' });

    expect(requestedUrls[0]).toMatch(
      /filters(%5B|\[)audio(%5D|\])(%5B|\[)id(%5D|\])(%5B|\[)(%24|\$)notNull(%5D|\])=true/,
    );
    expect(result).toHaveLength(1);
    expect(result[0].slug).toBe('test-episode');
  });

  it('podcastsFetchAll sends playable episodes filter upstream and filters empty podcasts downstream', async () => {
    const requestedUrls: string[] = [];
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({
          data: [
            { id: 1, title: 'Valid Podcast', slug: 'valid-podcast', episodes: [mockEpisodeQuery] },
            { id: 2, title: 'Empty Podcast', slug: 'empty-podcast', episodes: [] },
            {
              id: 3,
              title: 'Audio-less Podcast',
              slug: 'audioless-podcast',
              episodes: [{ ...mockEpisodeQuery, audio: null }],
            },
          ],
          meta: { pagination: { page: 1, pageSize: 50, pageCount: 1, total: 3 } },
        }),
      } as unknown as Response;
    }) as typeof fetch;

    const result = await podcastsFetchAll({ sort: 'date:desc' });

    expect(requestedUrls[0]).toMatch(
      /filters(%5B|\[)episodes(%5D|\])(%5B|\[)audio(%5D|\])(%5B|\[)id(%5D|\])(%5B|\[)(%24|\$)notNull(%5D|\])=true/,
    );
    expect(result).toHaveLength(1);
    expect(result[0].slug).toBe('valid-podcast');
  });

  it('schoolsFetchAllBasic filters malformed schools downstream', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({
        data: [
          { id: 1, name: 'Marconi', short_name: 'ITT Marconi', slug: 'marconi' },
          { id: 2, name: '', short_name: '', slug: 'nameless' },
          { id: 3, name: 'No Slug', short_name: 'NS', slug: '' },
        ],
        meta: { pagination: { page: 1, pageSize: 50, pageCount: 1, total: 3 } },
      }),
    })) as unknown as typeof fetch;

    const result = await schoolsFetchAllBasic();
    expect(result).toHaveLength(1);
    expect(result[0].slug).toBe('marconi');
  });
});

describe('strapiFetch pagination', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('fetches remaining pages when allPages is true using Strapi v5 meta.pagination', async () => {
    const pages: Record<number, { data: Array<{ id: number }>; meta: { pagination: { page: number; pageSize: number; pageCount: number; total: number } } }> = {
      1: {
        data: [{ id: 1 }, { id: 2 }],
        meta: { pagination: { page: 1, pageSize: 2, pageCount: 3, total: 5 } },
      },
      2: {
        data: [{ id: 3 }, { id: 4 }],
        meta: { pagination: { page: 2, pageSize: 2, pageCount: 3, total: 5 } },
      },
      3: {
        data: [{ id: 5 }],
        meta: { pagination: { page: 3, pageSize: 2, pageCount: 3, total: 5 } },
      },
    };

    const requestedUrls: string[] = [];
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      const match = url.match(/pagination(?:%5B|\[)page(?:%5D|\])=(\d+)/);
      const pageNum = match ? Number(match[1]) : 1;
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => pages[pageNum],
      } as unknown as Response;
    }) as typeof fetch;

    const result = await strapiFetch('/api/episodes', {}, true, 2);

    expect(requestedUrls).toHaveLength(3);
    expect(requestedUrls[0]).toMatch(/pagination(?:%5B|\[)page(?:%5D|\])=1/);
    expect(requestedUrls[1]).toMatch(/pagination(?:%5B|\[)page(?:%5D|\])=2/);
    expect(requestedUrls[2]).toMatch(/pagination(?:%5B|\[)page(?:%5D|\])=3/);
    expect(result.data).toEqual([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }]);
  });

  it('fetches only page 1 when allPages is false', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({
        data: [{ id: 1 }, { id: 2 }],
        meta: { pagination: { page: 1, pageSize: 2, pageCount: 3, total: 5 } },
      }),
    })) as unknown as typeof fetch;

    const result = await strapiFetch('/api/episodes', {}, false, 2);

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(result.data).toEqual([{ id: 1 }, { id: 2 }]);
  });
});

describe('fetchHeroConfig', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    clearHeroConfigCache();
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('extracts nested Strapi v5 component media URLs and active announcement', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({
        data: {
          home_page: {
            image: {
              url: '/uploads/home_orig.webp',
              formats: {
                small: { url: '/uploads/home_small.webp' },
              },
            },
          },
          chi_siamo: {
            image: {
              url: '/uploads/chi_siamo_orig.png',
              formats: {
                small: { url: '/uploads/chi_siamo_small.png' },
                medium: { url: '/uploads/chi_siamo_medium.png' },
              },
            },
          },
          podcasts: {
            image: {
              url: '/uploads/podcasts_orig.png',
            },
          },
          blog: {
            image: {
              url: '/uploads/blog_orig.png',
              formats: {
                small: { url: '/uploads/blog_small.png' },
              },
            },
          },
          cerca: null,
          home_announcement: {
            active: true,
            eyebrow: 'Contest 2026/27',
            title: 'Voci di Pace',
            text: 'Regolamento disponibile',
            link_label: 'Leggi',
            link_url: '/posts/voci-di-pace-regolamento',
          },
        },
      }),
    })) as unknown as typeof fetch;

    const config = await fetchHeroConfig();

    expect(config.images).toEqual({
      home_page: 'https://api.test.com/uploads/home_small.webp',
      chi_siamo: 'https://api.test.com/uploads/chi_siamo_medium.png',
      podcasts: 'https://api.test.com/uploads/podcasts_orig.png',
      blog: 'https://api.test.com/uploads/blog_small.png',
    });
    expect(config.announcement).toEqual({
      active: true,
      eyebrow: 'Contest 2026/27',
      title: 'Voci di Pace',
      text: 'Regolamento disponibile',
      link_label: 'Leggi',
      link_url: '/posts/voci-di-pace-regolamento',
    });
  });

  it('returns null announcement when home_announcement.active is false', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({
        data: {
          home_page: null,
          podcasts: null,
          blog: null,
          chi_siamo: null,
          cerca: null,
          home_announcement: {
            active: false,
            title: 'Hidden',
          },
        },
      }),
    })) as unknown as typeof fetch;

    const config = await fetchHeroConfig();

    expect(config.images).toEqual({});
    expect(config.announcement).toBeNull();
  });
});
