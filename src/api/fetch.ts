import qs from 'qs';
import { Config } from '../utils/config';
import { checkEnvVars, checkStatus } from '../utils/errorHandling';
import {
  Episode,
  EpisodeQuery,
  HeroConfig,
  HeroMediaUrls,
  NetworkStats,
  PodcastQuery,
  School,
  SchoolQuery,
  StrapiQuery,
  TagQuery,
} from './types';



export const queryPodcasts = {
  fields: [
    'title',
    'slug',
    'date',
    'description',
    'spreaker_id',
    'spreaker_limited',
  ],
  populate: {
    tags: {
      fields: ['name'],
    },
    cover: {
      fields: ['url', 'caption', 'hash', 'ext', 'width', 'height', 'size'],
    },
    schools: {
      fields: ['name', 'short_name', 'slug', 'description'],
      populate: {
        logo: {
          fields: ['url', 'caption'],
        },
      },
    },
    episodes: {
      fields: [
        'title',
        'slug',
        'date',
        'description',
        'spreaker_id',
        'spreaker_limited',
      ],
      populate: {
        audio: {
          fields: ['url', 'caption', 'hash', 'ext', 'width', 'height', 'size'],
        },
        cover: {
          fields: ['url', 'caption', 'hash', 'ext', 'width', 'height', 'size'],
        },
      },
    },
  },
};

export const queryEpisodes = {
  fields: [
    'title',
    'slug',
    'subtitle',
    'date',
    'description',
    'episode_number',
    'spreaker_id',
    'spreaker_limited',
  ],
  populate: {
    tags: {
      fields: ['name'],
    },
    cover: {
      fields: ['url', 'caption', 'hash', 'ext', 'width', 'height', 'size'],
    },
    audio: {
      fields: ['caption', 'url'],
    },
    schools: {
      fields: ['name', 'short_name', 'slug'],
    },
    podcast: {
      fields: ['title', 'slug', 'date', 'description'],
      populate: {
        schools: {
          fields: ['name', 'short_name', 'slug'],
        },
        cover: {
          fields: ['url', 'caption', 'hash', 'ext', 'width', 'height', 'size'],
        },
      },
    },
  },
};

export const querySchools = {
  fields: ['name', 'short_name', 'slug', 'description'],
  populate: {
    logo: {
      fields: ['url', 'caption'],
    },
    podcasts: {
      fields: ['title', 'slug', 'description'],
      populate: {
        cover: {
          fields: ['url', 'caption', 'hash', 'ext', 'width', 'height', 'size'],
        },
      },
    },
    episodes: {
      fields: [
        'title',
        'slug',
        'subtitle',
        'date',
        'description',
        'episode_number',
        'spreaker_id',
        'spreaker_limited',
      ],
      populate: {
        cover: {
          fields: ['url', 'caption', 'hash', 'ext', 'width', 'height', 'size'],
        },
        audio: {
          fields: ['caption', 'url'],
        },
        podcast: {
          fields: ['title', 'slug', 'description'],
          populate: {
            cover: {
              fields: [
                'url',
                'caption',
                'hash',
                'ext',
                'width',
                'height',
                'size',
              ],
            },
          },
        },
      },
    },
  },
};

export const queryTags = {
  fields: ['name'],
};

export const queryPosts = {
  fields: ['title', 'slug', 'subtitle', 'date', 'article'],
  populate: {
    tags: {
      fields: ['name'],
    },
    image: {
      fields: ['caption', 'hash', 'ext', 'url', 'width', 'height', 'size'],
    },
  },
};

// Generic fetch function for Strapi
export const strapiFetch = async (
  endpoint: string,
  query: StrapiQuery,
  allPages = false,
  pageSize: number | null = null,
) => {
  const localFetch = async (queryPages: StrapiQuery) => {
    checkEnvVars();
    if (__DEV__) console.log(`Fetching from Strapi: ${Config.STRAPI_URL_BASE}${endpoint}?${qs.stringify(queryPages)}`);
    const response = await fetch(
      `${Config.STRAPI_URL_BASE}${endpoint}?${qs.stringify(queryPages)}`,
      {
        method: 'GET',
      },
    );
    checkStatus(response);
    const data = await response.json();
    // console.log('Fetched data:', JSON.stringify(data, null, 2));
    if (data.error) {
      throw new Response('Error getting data from Strapi', { status: 500 });
    }
    if (data?.data?.length === 0) {
      throw new Response(
        `No data for endpoint ${endpoint} with query "${JSON.stringify(
          query,
        )}" found`,
        { status: 404 },
      );
    }

    return data;
  };

  const ps =
    (query['pagination[pageSize]'] as number) || pageSize || Config.DEFAULT_PAGE_SIZE || 50;

  let queryPages: StrapiQuery = {
    'pagination[page]': (query['pagination[page]'] as number) || 1,
    'pagination[pageSize]': ps,
    ...query,
  };

  const fetchedData = await localFetch(queryPages);

  const pagination = fetchedData?.meta?.pagination;
  if (
    allPages &&
    pagination &&
    pagination.page < pagination.pageCount
  ) {
    // get all the episodes from Strapi API in parallel using Promise.all
    const pageCount = pagination.pageCount;

    // Get the other pages of data in parallel if there are any
    const promises = [];
    for (let i = 2; i <= pageCount; i++) {
      promises.push(localFetch({ ...queryPages, 'pagination[page]': i }));
    }
    // wait for all the promises to resolve
    if (promises.length > 0) {
      const responses = await Promise.all(promises);
      fetchedData.data = fetchedData.data.concat(
        ...responses.map((data: { data: unknown[] }) => data.data),
      );
    }
  }
  return fetchedData;
};

const HERO_SECTION_KEYS = ['home_page', 'podcasts', 'blog', 'chi_siamo', 'cerca'] as const;

let heroConfigPromise: Promise<HeroConfig> | null = null;

export const DEFAULT_EPISODE_COVER_URL = 'https://webe.radio/images/logo-light.png';

export const PLAYABLE_EPISODE_FILTER: Record<string, unknown> = {
  audio: { id: { $notNull: true } },
};

export const PLAYABLE_PODCAST_FILTER: Record<string, unknown> = {
  episodes: { audio: { id: { $notNull: true } } },
};

const mergeDefaultFilter = (
  query: StrapiQuery,
  defaultFilter: Record<string, unknown>,
): StrapiQuery => {
  const existingFilters =
    query.filters && typeof query.filters === 'object' && !Array.isArray(query.filters)
      ? (query.filters as Record<string, unknown>)
      : {};
  return {
    ...query,
    filters: {
      ...defaultFilter,
      ...existingFilters,
    },
  };
};

/** Resolve a Strapi relative media path into a full URL. */
export const resolveStrapiMediaUrl = (url?: string | null): string | undefined => {
  const trimmed = url?.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  const normalizedPath = trimmed.replace(/^\/+/, '');
  if (!normalizedPath) return undefined;
  const base = (Config.STRAPI_URL_BASE ?? 'https://api.webe.radio').replace(/\/+$/, '');
  return `${base}/${normalizedPath}`;
};

/** Downstream check ensuring an episode has required metadata and a valid audio URL. */
export const isPlayableEpisode = (
  episode?: Partial<EpisodeQuery> | null,
): episode is EpisodeQuery =>
  Boolean(
    episode?.slug?.trim() &&
      episode?.title?.trim() &&
      resolveStrapiMediaUrl(episode?.audio?.url),
  );

/** Downstream check ensuring a podcast is well-formed and not populated with only empty episodes. */
export const isValidPodcast = (
  podcast?: Partial<PodcastQuery> | null,
): podcast is PodcastQuery =>
  Boolean(
    podcast?.slug?.trim() &&
      podcast?.title?.trim() &&
      (!Array.isArray(podcast.episodes) || podcast.episodes.some(isPlayableEpisode)),
  );

/** Downstream check ensuring a school entry has a non-empty slug and display name. */
export const isValidSchool = (
  school?: Partial<SchoolQuery> | null,
): school is SchoolQuery =>
  Boolean(school?.slug?.trim() && (school?.short_name?.trim() || school?.name?.trim()));

/** Resolve the display cover URL for an episode, falling back to its podcast cover and logo. */
export const resolveEpisodeCoverUrl = (
  episode?: Pick<EpisodeQuery, 'cover' | 'podcast'> | null,
): string =>
  resolveStrapiMediaUrl(episode?.cover?.url) ??
  resolveStrapiMediaUrl(episode?.podcast?.cover?.url) ??
  DEFAULT_EPISODE_COVER_URL;

/** Clear cached hero configuration (mainly for testing or forced reloads). */
export const clearHeroConfigCache = () => {
  heroConfigPromise = null;
};

/**
 * Fetch Strapi v5 `/api/hero-image` component media URLs and optional active announcement,
 * caching the in-flight/resolved promise at module level.
 */
export const fetchHeroConfig = async (forceRefresh = false): Promise<HeroConfig> => {
  if (!forceRefresh && heroConfigPromise) {
    return heroConfigPromise;
  }

  const request = (async (): Promise<HeroConfig> => {
    const query: StrapiQuery = {
      populate: {
        home_page: { populate: '*' },
        podcasts: { populate: '*' },
        blog: { populate: '*' },
        chi_siamo: { populate: '*' },
        cerca: { populate: '*' },
        home_announcement: true,
      },
    };

    const result = await strapiFetch('/api/hero-image', query);
    const data = result?.data ?? {};

    const images: HeroMediaUrls = {};
    for (const key of HERO_SECTION_KEYS) {
      const section = data?.[key];
      const media = section?.image ?? section;
      const rawUrl =
        media?.formats?.medium?.url ??
        media?.formats?.small?.url ??
        media?.url;
      const resolved = resolveStrapiMediaUrl(rawUrl);
      if (resolved) {
        images[key] = resolved;
      }
    }

    const rawAnnouncement = data?.home_announcement;
    const announcement =
      rawAnnouncement && rawAnnouncement.active
        ? {
            active: true,
            eyebrow: rawAnnouncement.eyebrow ?? null,
            title: rawAnnouncement.title ?? null,
            text: rawAnnouncement.text ?? null,
            link_label: rawAnnouncement.link_label ?? null,
            link_url: rawAnnouncement.link_url ?? null,
          }
        : null;

    return { images, announcement };
  })().catch((err) => {
    heroConfigPromise = null;
    throw err;
  });

  heroConfigPromise = request;
  return request;
};

// fetch Hero Image from Strapi
export const heroImageFetch = async (heroImageId: string) => {
  const { images } = await fetchHeroConfig();
  return images[heroImageId as keyof HeroMediaUrls];
};

/** Fetch lightweight total counts for schools, podcasts, and episodes. */
export const fetchNetworkStats = async (): Promise<NetworkStats> => {
  const countQuery: StrapiQuery = {
    'pagination[pageSize]': 1,
    fields: ['id'],
  };

  const [schoolsRes, podcastsRes, episodesRes] = await Promise.all([
    strapiFetch('/api/schools', countQuery),
    strapiFetch('/api/podcasts', { ...countQuery, filters: PLAYABLE_PODCAST_FILTER }),
    strapiFetch('/api/episodes', { ...countQuery, filters: PLAYABLE_EPISODE_FILTER }),
  ]);

  return {
    schools: schoolsRes?.meta?.pagination?.total ?? schoolsRes?.data?.length ?? 0,
    podcasts: podcastsRes?.meta?.pagination?.total ?? podcastsRes?.data?.length ?? 0,
    episodes: episodesRes?.meta?.pagination?.total ?? episodesRes?.data?.length ?? 0,
  };
};

// schoolsFetchAllSlugs fetches all schools slugs
export const schoolsFetchAllBasic = async () => {
  const query: StrapiQuery = {
    sort: 'sort_order:asc',
    fields: ['name', 'slug', 'short_name', 'description', 'sort_order'],
    populate: {
      logo: {
        fields: ['url', 'caption', 'ext'],
      },
      image: {
        fields: ['url', 'ext'],
      },
    },
  };

  const schools = await strapiFetch('/api/schools', query, true);
  return ((schools?.data ?? []) as SchoolQuery[]).filter(isValidSchool);
};

// Fetch all pages of podcasts fitered by query
export const podcastsFetchAll = async (query: StrapiQuery) => {
  const podcasts = await strapiFetch(
    '/api/podcasts',
    mergeDefaultFilter(query, PLAYABLE_PODCAST_FILTER),
    true,
  );
  return ((podcasts?.data ?? []) as PodcastQuery[]).filter(isValidPodcast);
};

// Fetch all pages of episodes fitered by query
export const episodesFetchAll = async (query: StrapiQuery) => {
  const episodes = await strapiFetch(
    '/api/episodes',
    mergeDefaultFilter(query, PLAYABLE_EPISODE_FILTER),
    true,
  );
  return ((episodes?.data ?? []) as EpisodeQuery[]).filter(isPlayableEpisode);
};

// Fetch all posts fitered by query
export const postsFetchAll = async (query: StrapiQuery) => {
  const posts = await strapiFetch('/api/posts', query, true);
  return posts?.data;
};

// Fetch a single podcast by slug
export const podcastFetchFirst = async (slug: string) => {
  const query: StrapiQuery = {
    filters: {
      slug: {
        $eq: slug,
      },
    },
    ...queryPodcasts,
  };

  const podcasts = await strapiFetch('/api/podcasts', query, false, 1);
  return podcasts.data[0];
};

// Fetch a single episode by slug
export const episodeFetchFirst = async (slug: string) => {
  const query: StrapiQuery = {
    filters: {
      slug: {
        $eq: slug,
      },
    },
    ...queryEpisodes,
  };

  const episodes = await strapiFetch('/api/episodes', query, false, 1);
  return episodes.data[0];
};

// Fetch a single post by slug
export const postFetchFirst = async (slug: string) => {
  checkEnvVars();
  const query: StrapiQuery = {
    filters: {
      slug: {
        $eq: slug,
      },
    },
    ...queryPosts,
  };

  const posts = await strapiFetch('/api/posts', query, false, 1);
  return posts.data[0];
};

export const flattenEpisode = (episode: EpisodeQuery): Episode => {
  const { id, ...attrs } = episode;
  return {
    id,
    title: attrs.title,
    slug: attrs.slug,
    date: attrs.date,
    description: attrs.description,
    episode_number: attrs.episode_number,
    spreaker_id: attrs.spreaker_id,

    spreaker_limited: attrs.spreaker_limited,
    tags: attrs.tags?.map((tag: TagQuery) => tag.name),

    coverImageUrl: resolveEpisodeCoverUrl(attrs),
    audioUrl: resolveStrapiMediaUrl(attrs.audio?.url) ?? '',
    schools: attrs.schools?.map((school: SchoolQuery) => {
      const { id, ...schoolAttrs } = school;
      return {
        id,
        name: schoolAttrs.name,
        short_name: schoolAttrs.short_name,
        slug: schoolAttrs.slug,
      };
    }),

    podcast: {
      id: attrs.podcast?.id ?? 0,
      title: attrs.podcast?.title ?? '',
      slug: attrs.podcast?.slug ?? '',
      date: attrs.podcast?.date ?? '',
      description: attrs.podcast?.description ?? '',
      coverImageUrl:
        resolveStrapiMediaUrl(attrs.podcast?.cover?.url) ?? DEFAULT_EPISODE_COVER_URL,
      schools: attrs.podcast?.schools?.map(
        (school: SchoolQuery) => {
          const { id, ...schoolAttrs } = school;
          return {
            id,
            name: schoolAttrs.name,
            short_name: schoolAttrs.short_name,
            slug: schoolAttrs.slug,
          };
        },
      ) ?? [],
    },
  };
};
