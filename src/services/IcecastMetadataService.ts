/**
 * IcecastMetadataService
 *
 * Polls Icecast status-json.xsl for live stream track titles and listener counts,
 * parses ICY title metadata ("Title - Artist - Year - Album"), and enriches cover art
 * with a three-tier fallback (iTunes -> MusicBrainz -> Discogs).
 */

import { Config, CoverArtAPIs } from '../utils/config';

export interface SongMetadata {
  title: string;
  artist: string;
  album?: string;
  year?: string;
  coverUrl?: string;
  listeners?: number;
}

interface IcecastSourceEntry {
  title?: string;
  listeners?: number;
}

interface IcecastStatusResponse {
  icestats?: {
    source?: IcecastSourceEntry | IcecastSourceEntry[];
  };
}

export const DEFAULT_COVER_URLS = [
  'https://webe.radio/images/logo-light.png',
  'https://webe.radio/images/logo-dark.png',
] as const;

const DEFAULT_COVER_URL = DEFAULT_COVER_URLS[0];

/** Return whether a cover URL is absent or points to one of the default WeBe logo placeholders. */
export function isDefaultCoverUrl(url?: string | null): boolean {
  return !url || (DEFAULT_COVER_URLS as readonly string[]).includes(url);
}

class IcecastMetadataService {
  private lastMetadata: SongMetadata | null = null;
  private lastRawTitle: string | null = null;
  private coverCache: Map<string, string | null> = new Map();
  private listeners: ((metadata: SongMetadata) => void)[] = [];
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private lastFetchAt = 0;
  private inFlightFetch: Promise<SongMetadata | null> | null = null;
  private nativeSyncMode = false;
  private hasNativeTrackInSession = false;
  private lastPrefetchedRawTitle: string | null = null;

  /**
   * Enable or disable audio-synchronized native timed metadata mode.
   * Once an in-band native track arrives, status-json polling only updates listener counts
   * and pre-warms cover art cache without advancing track metadata ahead of playback audio.
   */
  setNativeSyncMode(enabled: boolean): void {
    this.nativeSyncMode = enabled;
    this.hasNativeTrackInSession = false;
    this.lastPrefetchedRawTitle = null;
  }

  /**
   * Apply a raw track title extracted in-band from native ExoPlayer/AVPlayer at exact playback time.
   */
  async handleNativeTimedMetadata(rawTitle: string): Promise<SongMetadata | null> {
    const trimmed = rawTitle.trim();
    if (!trimmed || trimmed === 'WeBe Radio') {
      return null;
    }
    this.hasNativeTrackInSession = true;
    if (trimmed === this.lastRawTitle && this.lastMetadata) {
      return this.lastMetadata;
    }
    return await this.processIcyMetadata(trimmed, this.lastMetadata?.listeners ?? 0);
  }

  private async prefetchCoverArt(rawTitle: string): Promise<void> {
    const parsed = this.parseIcyTitle(rawTitle);
    const cacheKey = `${parsed.title}-${parsed.artist}`.toLowerCase();
    if (this.coverCache.get(cacheKey) !== undefined) {
      return;
    }

    const coverUrl = await this.fetchCoverArt(
      parsed.artist || '',
      parsed.title || '',
      parsed.album || ''
    );
    this.coverCache.set(cacheKey, coverUrl);

    if (this.coverCache.size > 100) {
      const firstKey = this.coverCache.keys().next().value;
      if (firstKey) {
        this.coverCache.delete(firstKey);
      }
    }
  }

  /**
   * Parse ICY metadata title format: "Title - Artist - Year - Album"
   */
  parseIcyTitle(rawTitle: string): Partial<SongMetadata> {
    const parts = rawTitle.split(' - ').map(part => part.trim());

    return {
      title: parts[0] || '',
      artist: parts[1] || '',
      year: parts[2] || '',
      album: parts[3] || '',
    };
  }

  /**
   * Process ICY metadata and enrich with cover art
   */
  async processIcyMetadata(rawTitle: string, listeners = 0): Promise<SongMetadata> {
    const parsed = this.parseIcyTitle(rawTitle);

    // Create cache key
    const cacheKey = `${parsed.title}-${parsed.artist}`.toLowerCase();

    // Check cache first
    let coverUrl = this.coverCache.get(cacheKey);

    // Fetch cover if not cached
    if (coverUrl === undefined) {
      coverUrl = await this.fetchCoverArt(
        parsed.artist || '',
        parsed.title || '',
        parsed.album || ''
      );

      // Cache the result (even if null)
      this.coverCache.set(cacheKey, coverUrl);

      // Limit cache size
      if (this.coverCache.size > 100) {
        const firstKey = this.coverCache.keys().next().value;
        if (firstKey) {
          this.coverCache.delete(firstKey);
        }
      }
    }

    const metadata: SongMetadata = {
      title: parsed.title || '',
      artist: parsed.artist || '',
      album: parsed.album || '',
      year: parsed.year || '',
      coverUrl: coverUrl || DEFAULT_COVER_URL,
      listeners,
    };

    this.lastRawTitle = rawTitle;
    this.lastMetadata = metadata;
    this.notifyListeners(metadata);

    return metadata;
  }

  /**
   * Fetch live track title and listener count from Icecast status-json.xsl.
   * Deduplicates unchanged track titles so cover art APIs are only queried on track change.
   */
  async fetchNowPlaying(): Promise<SongMetadata | null> {
    this.lastFetchAt = Date.now();
    const task = (async (): Promise<SongMetadata | null> => {
      try {
        const response = await fetch(Config.WEBE_STATUS_URL, { cache: 'no-store' });
        if (response && response.ok === false) {
          return null;
        }

        const data = (await response.json()) as IcecastStatusResponse;
        const rawSource = data?.icestats?.source;
        const sources = Array.isArray(rawSource)
          ? rawSource
          : rawSource
            ? [rawSource]
            : [];

        const primary =
          sources.find((s) => typeof s?.title === 'string' && s.title.trim().length > 0) ??
          sources[0];

        const rawTitle = typeof primary?.title === 'string' ? primary.title.trim() : '';
        const listeners =
          typeof primary?.listeners === 'number' && Number.isFinite(primary.listeners)
            ? primary.listeners
            : 0;

        if (this.nativeSyncMode && this.hasNativeTrackInSession) {
          if (this.lastMetadata && this.lastMetadata.listeners !== listeners) {
            this.lastMetadata = { ...this.lastMetadata, listeners };
            this.notifyListeners(this.lastMetadata);
          }
          if (
            rawTitle &&
            rawTitle !== 'WeBe Radio' &&
            rawTitle !== this.lastRawTitle &&
            rawTitle !== this.lastPrefetchedRawTitle
          ) {
            this.lastPrefetchedRawTitle = rawTitle;
            void this.prefetchCoverArt(rawTitle);
          }
          return this.lastMetadata;
        }

        if (rawTitle && rawTitle !== 'WeBe Radio') {
          if (rawTitle === this.lastRawTitle && this.lastMetadata) {
            if (this.lastMetadata.listeners !== listeners) {
              this.lastMetadata = { ...this.lastMetadata, listeners };
              this.notifyListeners(this.lastMetadata);
            }
            return this.lastMetadata;
          }
          return await this.processIcyMetadata(rawTitle, listeners);
        }

        if (this.lastMetadata) {
          if (this.lastMetadata.listeners !== listeners) {
            this.lastMetadata = { ...this.lastMetadata, listeners };
            this.notifyListeners(this.lastMetadata);
          }
          return this.lastMetadata;
        }

        if (listeners > 0) {
          const metadata: SongMetadata = {
            title: '',
            artist: '',
            album: '',
            year: '',
            coverUrl: DEFAULT_COVER_URL,
            listeners,
          };
          this.lastMetadata = metadata;
          this.notifyListeners(metadata);
          return metadata;
        }

        return null;
      } catch (error) {
        if (__DEV__) console.log('Icecast status fetch error:', error);
        return null;
      }
    })();

    this.inFlightFetch = task;
    try {
      return await task;
    } finally {
      if (this.inFlightFetch === task) {
        this.inFlightFetch = null;
      }
    }
  }

  /**
   * Trigger a background refresh when no request is already running and at least
   * `minIntervalMs` has elapsed since the previous fetch started.
   */
  pollIfStale(minIntervalMs = 10000): void {
    if (this.inFlightFetch) return;
    if (Date.now() - this.lastFetchAt < minIntervalMs) return;
    void this.fetchNowPlaying();
  }

  /**
   * Start periodic polling of Icecast status-json.xsl. Idempotent if already running.
   */
  startPolling(intervalMs = 10000): void {
    if (this.pollTimer !== null) {
      return;
    }
    void this.fetchNowPlaying();
    this.pollTimer = setInterval(() => {
      void this.fetchNowPlaying();
    }, intervalMs);
  }

  /**
   * Stop periodic polling of Icecast status-json.xsl.
   */
  stopPolling(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  /**
   * Return whether periodic status polling is currently active.
   */
  isPolling(): boolean {
    return this.pollTimer !== null;
  }

  /**
   * Notify all listeners
   */
  private notifyListeners(metadata: SongMetadata) {
    if (__DEV__) console.log(`IcecastMetadataService: Notifying ${this.listeners.length} listeners with:`, metadata);
    this.listeners.forEach(listener => {
      try {
        listener(metadata);
      } catch (error) {
        console.error('Error notifying listener:', error);
      }
    });
  }

  /**
   * Fetch cover art from various sources with three-tier fallback
   */
  private async fetchCoverArt(
    artist: string,
    title: string,
    album: string
  ): Promise<string | null> {
    // Try iTunes first (fastest, ~200ms)
    const iTunesCover = await this.fetchITunesCover(artist, title);
    if (iTunesCover) {
      if (__DEV__) console.log('Cover found via iTunes API');
      return iTunesCover;
    }

    // Try MusicBrainz second (slower, ~800ms)
    const musicBrainzCover = await this.fetchMusicBrainzCover(artist, title);
    if (musicBrainzCover) {
      if (__DEV__) console.log('Cover found via MusicBrainz API');
      return musicBrainzCover;
    }

    // Try Discogs as final fallback (slowest, ~1000ms, requires auth)
    const discogsCover = await this.fetchDiscogsCover(artist, title);
    if (discogsCover) {
      if (__DEV__) console.log('Cover found via Discogs API');
      return discogsCover;
    }

    if (__DEV__) console.log('No cover found for:', artist, '-', title);
    return null;
  }

  /**
   * Fetch cover from iTunes API
   */
  private async fetchITunesCover(artist: string, title: string): Promise<string | null> {
    try {
      const query = `${title} ${artist}`.trim();
      const url = `${CoverArtAPIs.ITUNES_SEARCH}?term=${encodeURIComponent(query)}&media=music&limit=1`;

      const response = await fetch(url);
      const data = await response.json();

      if (data.results && data.results.length > 0) {
        const artworkUrl = data.results[0].artworkUrl100;
        if (artworkUrl) {
          // Get higher resolution (600x600)
          return artworkUrl.replace('100x100', '600x600');
        }
      }
    } catch (error) {
      if (__DEV__) console.log('iTunes API error:', error);
    }
    return null;
  }

  /**
   * Fetch cover from MusicBrainz/Cover Art Archive
   */
  private async fetchMusicBrainzCover(artist: string, title: string): Promise<string | null> {
    try {
      // Search for recording
      const searchUrl = `${CoverArtAPIs.MUSICBRAINZ_SEARCH}?query=artist:"${encodeURIComponent(artist)}" AND recording:"${encodeURIComponent(title)}"&fmt=json&limit=1`;

      const response = await fetch(searchUrl, {
        headers: {
          'User-Agent': 'WeBeRadioApp/1.0 ( https://webe.radio )',
        },
      });

      const data = await response.json();

      if (data.recordings && data.recordings.length > 0) {
        const recording = data.recordings[0];
        const releaseId = recording.releases?.[0]?.id;

        if (releaseId) {
          // Try to get cover art
          const coverUrl = `${CoverArtAPIs.COVERART_ARCHIVE}/${releaseId}/front-500`;

          // Check if cover exists
          const coverResponse = await fetch(coverUrl, { method: 'HEAD' });
          if (coverResponse.ok) {
            return coverUrl;
          }
        }
      }
    } catch (error) {
      if (__DEV__) console.log('MusicBrainz API error:', error);
    }
    return null;
  }

  /**
   * Fetch cover from Discogs API (requires authentication)
   */
  private async fetchDiscogsCover(artist: string, title: string): Promise<string | null> {
    // Check for required credentials
    const discogsKey = Config.DISCOGS_KEY;
    const discogsSecret = Config.DISCOGS_SECRET;

    if (!discogsKey || !discogsSecret) {
      if (__DEV__) console.log('Discogs API credentials not configured');
      return null;
    }

    try {
      // Search by artist and track
      const query = `${CoverArtAPIs.DISCOGS_SEARCH}?artist=${encodeURIComponent(artist)}&track=${encodeURIComponent(title)}&type=release&per_page=1`;

      const response = await fetch(query, {
        headers: {
          'Authorization': `Discogs key=${discogsKey}, secret=${discogsSecret}`,
          'User-Agent': 'WeBeRadioApp/1.0',
        },
      });

      if (!response.ok) {
        throw new Error(`Discogs API error: ${response.status}`);
      }

      const data = await response.json();

      if (!data.results || data.results.length === 0) {
        return null;
      }

      // Filter results for quality
      const validReleases = data.results.filter((item: { country?: string; title?: string; cover_image?: string }) => {
        // Skip Russian releases (often have quality issues)
        if (item.country === 'Russia') return false;

        // Skip unofficial releases
        if (item.title?.includes('Unofficial Release')) return false;

        // Skip placeholder images
        if (item.cover_image?.endsWith('spacer.gif')) return false;

        return true;
      });

      if (validReleases.length === 0) {
        return null;
      }

      const coverImage = validReleases[0].cover_image;
      if (__DEV__) console.log('Discogs cover found:', coverImage, '-', validReleases[0].title);

      return coverImage;

    } catch (error) {
      if (__DEV__) console.log('Discogs API error:', error);
      return null;
    }
  }

  /**
   * Get last known metadata
   */
  getLastMetadata(): SongMetadata | null {
    return this.lastMetadata;
  }

  /**
   * Add listener for metadata updates
   */
  addListener(callback: (metadata: SongMetadata) => void) {
    this.listeners.push(callback);
  }

  /**
   * Remove listener
   */
  removeListener(callback: (metadata: SongMetadata) => void) {
    this.listeners = this.listeners.filter(listener => listener !== callback);
  }

  /**
   * Clear cache and reset polling state
   */
  clearCache() {
    this.coverCache.clear();
    this.lastMetadata = null;
    this.lastRawTitle = null;
    this.lastFetchAt = 0;
    this.inFlightFetch = null;
    this.nativeSyncMode = false;
    this.hasNativeTrackInSession = false;
    this.lastPrefetchedRawTitle = null;
    this.stopPolling();
  }
}

export const icecastMetadataService = new IcecastMetadataService();
