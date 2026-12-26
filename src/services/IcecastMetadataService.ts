/**
 * IcecastMetadataService
 *
 * Polls Icecast status-json.xsl for live stream track titles and listener counts,
 * parses ICY title metadata ("Title - Artist - Year - Album"), and enriches cover art
 * with a three-tier fallback (iTunes -> MusicBrainz -> Discogs).
 */

import { Platform } from 'react-native';
import { Config, CoverArtAPIs } from '../utils/config';

export interface SongMetadata {
  title: string;
  artist: string;
  album?: string;
  year?: string;
  coverUrl?: string;
  listeners?: number;
  startedAt?: number;
  durationSec?: number;
}

interface TrackInfo {
  coverUrl: string | null;
  durationSec: number | null;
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
  private trackInfoCache: Map<string, TrackInfo> = new Map();
  private listeners: ((metadata: SongMetadata) => void)[] = [];
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private lastFetchAt = 0;
  private inFlightFetch: Promise<SongMetadata | null> | null = null;
  private trackRevision = 0;
  private statusRequest = 0;
  private timingCheckedAt = 0;
  private nativeStartedAt?: number;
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
    this.nativeStartedAt = undefined;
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
    // The first title only says what was already on air when the user tuned in.
    const isTrackStart = this.hasNativeTrackInSession;
    this.hasNativeTrackInSession = true;
    if (trimmed === this.lastRawTitle && this.lastMetadata) {
      return this.lastMetadata;
    }
    return await this.processIcyMetadata(trimmed, this.lastMetadata?.listeners ?? 0, {
      fromNativeTimedMetadata: isTrackStart,
    });
  }

  private async prefetchCoverArt(rawTitle: string): Promise<void> {
    const parsed = this.parseIcyTitle(rawTitle);
    const cacheKey = `${parsed.title}-${parsed.artist}`.toLowerCase();
    if (this.trackInfoCache.get(cacheKey) !== undefined) {
      return;
    }

    const trackInfo = await this.fetchTrackInfo(
      parsed.artist || '',
      parsed.title || '',
      parsed.album || ''
    );
    this.trackInfoCache.set(cacheKey, trackInfo);

    if (this.trackInfoCache.size > 100) {
      const firstKey = this.trackInfoCache.keys().next().value;
      if (firstKey) {
        this.trackInfoCache.delete(firstKey);
      }
    }
  }

  private async fetchServerTiming(
    title: string,
    artist: string
  ): Promise<{ startedAt?: number; durationSec?: number; coverUrl?: string } | null> {
    try {
      const url = Config.WEBE_METADATA_URL;
      if (!url) {
        return null;
      }
      const response = await fetch(url, { cache: 'no-store' });
      if (response && response.ok === false) {
        return null;
      }
      const data = (await response.json()) as {
        title?: unknown;
        artist?: unknown;
        startedAt?: unknown;
        durationSec?: unknown;
        serverNow?: unknown;
        coverUrl?: unknown;
      };
      const remoteTitle =
        typeof data?.title === 'string' ? data.title.trim().toLowerCase() : '';
      const remoteArtist =
        typeof data?.artist === 'string' ? data.artist.trim().toLowerCase() : '';
      if (!remoteTitle || remoteTitle !== title.trim().toLowerCase()) {
        return null;
      }
      if (artist.trim() && remoteArtist && remoteArtist !== artist.trim().toLowerCase()) {
        return null;
      }

      const rawStartedAt =
        typeof data.startedAt === 'number' && Number.isFinite(data.startedAt) && data.startedAt > 0
          ? data.startedAt
          : undefined;
      const rawDurationSec =
        typeof data.durationSec === 'number' && Number.isFinite(data.durationSec) && data.durationSec > 0
          ? Math.round(data.durationSec)
          : undefined;

      const cover =
        typeof data.coverUrl === 'string' && !isDefaultCoverUrl(data.coverUrl)
          ? { coverUrl: data.coverUrl }
          : {};

      if (!rawStartedAt) {
        return rawDurationSec ? { durationSec: rawDurationSec, ...cover } : null;
      }

      const now = Date.now();
      const clockOffsetMs =
        typeof data.serverNow === 'number' && Number.isFinite(data.serverNow) && data.serverNow > 0
          ? now - data.serverNow
          : 0;
      const streamBufferDelayMs = Platform?.OS === 'ios' ? 18000 : 3000;
      const adjustedStartedAt = Math.min(
        now,
        Math.round(rawStartedAt + clockOffsetMs + streamBufferDelayMs)
      );

      return {
        startedAt: adjustedStartedAt > 0 ? adjustedStartedAt : undefined,
        ...(rawDurationSec ? { durationSec: rawDurationSec } : {}),
        ...cover,
      };
    } catch (error) {
      if (__DEV__) console.log('Metadata server timing fetch error:', error);
      return null;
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
   * Process ICY metadata and enrich with cover art and timing
   */
  async processIcyMetadata(
    rawTitle: string,
    listeners = 0,
    options?: { fromNativeTimedMetadata?: boolean }
  ): Promise<SongMetadata> {
    const parsed = this.parseIcyTitle(rawTitle);

    const revision = ++this.trackRevision;
    const receivedAt = Date.now();
    const cacheKey = `${parsed.title}-${parsed.artist}`.toLowerCase();
    const isFreshTrack = rawTitle !== this.lastRawTitle;
    let trackInfo = this.trackInfoCache.get(cacheKey);
    const shouldFetchServerTiming = !options?.fromNativeTimedMetadata && isFreshTrack;
    if (isFreshTrack) {
      this.timingCheckedAt = receivedAt;
      this.nativeStartedAt = options?.fromNativeTimedMetadata ? receivedAt : undefined;
      // Never keep showing the previous song while a new cover is being looked up.
      if (this.lastMetadata && !trackInfo) {
        this.lastRawTitle = rawTitle;
        this.lastMetadata = {
          ...parsed, title: parsed.title || '', artist: parsed.artist || '',
          coverUrl: DEFAULT_COVER_URL, listeners,
        };
        this.notifyListeners(this.lastMetadata);
      }
    }

    const [fetchedInfo, serverTiming] = await Promise.all([
      trackInfo === undefined
        ? this.fetchTrackInfo(parsed.artist || '', parsed.title || '', parsed.album || '')
        : Promise.resolve(null),
      shouldFetchServerTiming
        ? this.fetchServerTiming(parsed.title || '', parsed.artist || '')
        : Promise.resolve(null),
    ]);

    if (revision !== this.trackRevision && this.lastMetadata) return this.lastMetadata;
    if (trackInfo === undefined && fetchedInfo) {
      trackInfo = fetchedInfo;
      this.trackInfoCache.set(cacheKey, trackInfo);

      // Limit cache size
      if (this.trackInfoCache.size > 100) {
        const firstKey = this.trackInfoCache.keys().next().value;
        if (firstKey) {
          this.trackInfoCache.delete(firstKey);
        }
      }
    }

    // A retry can complete while the initial artwork lookup is still pending.
    const current = this.lastRawTitle === rawTitle ? this.lastMetadata : null;
    const resolvedDurationSec = current?.durationSec ?? serverTiming?.durationSec ?? trackInfo?.durationSec ?? undefined;
    let resolvedStartedAt: number | undefined;
    if (options?.fromNativeTimedMetadata) {
      resolvedStartedAt = resolvedDurationSec ? receivedAt : undefined;
    } else if (current?.startedAt) {
      resolvedStartedAt = current.startedAt;
    } else if (serverTiming?.startedAt && resolvedDurationSec) {
      resolvedStartedAt = serverTiming.startedAt;

    }

    const hasValidTiming =
      typeof resolvedStartedAt === 'number' &&
      resolvedStartedAt > 0 &&
      typeof resolvedDurationSec === 'number' &&
      resolvedDurationSec > 0;

    const metadata: SongMetadata = {
      title: parsed.title || '',
      artist: parsed.artist || '',
      album: parsed.album || '',
      year: parsed.year || '',
      coverUrl: trackInfo?.coverUrl || serverTiming?.coverUrl || DEFAULT_COVER_URL,
      listeners: current?.listeners ?? listeners,
      ...(hasValidTiming
        ? { startedAt: resolvedStartedAt, durationSec: resolvedDurationSec }
        : {}),
    };

    if (revision !== this.trackRevision) return metadata;
    this.lastRawTitle = rawTitle;
    this.lastMetadata = metadata;
    this.notifyListeners(metadata);

    return metadata;
  }

  // Icecast can announce a track before the timing endpoint has switched.
  // Retry only what is missing, without repeating artwork searches. The server also knows the
  // cover of our own episodes, which music archives do not have.
  private async refreshTiming(): Promise<void> {
    const current = this.lastMetadata;
    if (!current) return;
    const hasTiming = Boolean(current.startedAt && current.durationSec);
    if (hasTiming && !isDefaultCoverUrl(current.coverUrl)) return;
    if (Date.now() - this.timingCheckedAt < 5000) return;
    this.timingCheckedAt = Date.now();
    const revision = this.trackRevision;
    const timing = await this.fetchServerTiming(current.title, current.artist);
    if (!timing || revision !== this.trackRevision || !this.lastMetadata) return;
    const key = `${current.title}-${current.artist}`.toLowerCase();
    const durationSec = timing.durationSec ?? this.trackInfoCache.get(key)?.durationSec;
    const startedAt = this.nativeStartedAt ?? timing.startedAt;
    const newTiming = !hasTiming && startedAt && durationSec ? { startedAt, durationSec } : null;
    const newCover =
      isDefaultCoverUrl(this.lastMetadata.coverUrl) && timing.coverUrl
        ? { coverUrl: timing.coverUrl }
        : null;
    if (!newTiming && !newCover) return;
    this.lastMetadata = { ...this.lastMetadata, ...newTiming, ...newCover };
    this.notifyListeners(this.lastMetadata);
  }

  /**
   * Fetch live track title and listener count from Icecast status-json.xsl.
   * Deduplicates unchanged track titles so cover art APIs are only queried on track change.
   */
  async fetchNowPlaying(): Promise<SongMetadata | null> {
    const request = ++this.statusRequest;
    this.lastFetchAt = Date.now();
    const task = (async (): Promise<SongMetadata | null> => {
      try {
        const response = await fetch(Config.WEBE_STATUS_URL, { cache: 'no-store' });
        if (response && response.ok === false) {
          return null;
        }

        const data = (await response.json()) as IcecastStatusResponse;
        if (request !== this.statusRequest) return this.lastMetadata;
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

        if (rawTitle && rawTitle === this.lastRawTitle && this.lastMetadata) {
          if (this.lastMetadata.listeners !== listeners) {
            this.lastMetadata = { ...this.lastMetadata, listeners };
            this.notifyListeners(this.lastMetadata);
          }
          await this.refreshTiming();
          return this.lastMetadata;
        }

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
   * Fetch cover art and duration from various sources with three-tier fallback
   */
  private async fetchTrackInfo(
    artist: string,
    title: string,
    _album: string
  ): Promise<TrackInfo> {
    // Try iTunes first (fastest, ~200ms)
    const iTunesInfo = await this.fetchITunesTrackInfo(artist, title);
    if (iTunesInfo.coverUrl) {
      if (__DEV__) console.log('Cover found via iTunes API');
      return iTunesInfo;
    }

    // Try MusicBrainz second (slower, ~800ms)
    const mbInfo = await this.fetchMusicBrainzTrackInfo(artist, title);
    const durationSec = iTunesInfo.durationSec ?? mbInfo.durationSec;
    if (mbInfo.coverUrl) {
      if (__DEV__) console.log('Cover found via MusicBrainz API');
      return { coverUrl: mbInfo.coverUrl, durationSec };
    }

    // Try Discogs as final fallback (slowest, ~1000ms, requires auth)
    const discogsCover = await this.fetchDiscogsCover(artist, title);
    if (discogsCover) {
      if (__DEV__) console.log('Cover found via Discogs API');
      return { coverUrl: discogsCover, durationSec };
    }

    if (__DEV__) console.log('No cover found for:', artist, '-', title);
    return { coverUrl: null, durationSec };
  }

  /**
   * Fetch cover and duration from iTunes API
   */
  private async fetchITunesTrackInfo(artist: string, title: string): Promise<TrackInfo> {
    try {
      const query = `${title} ${artist}`.trim();
      const url = `${CoverArtAPIs.ITUNES_SEARCH}?term=${encodeURIComponent(query)}&media=music&limit=1`;

      const response = await fetch(url);
      const data = await response.json();

      if (data.results && data.results.length > 0) {
        const first = data.results[0];
        const coverUrl = first.artworkUrl100
          ? String(first.artworkUrl100).replace('100x100', '600x600')
          : null;
        const durationSec =
          typeof first.trackTimeMillis === 'number' && first.trackTimeMillis > 0
            ? Math.round(first.trackTimeMillis / 1000)
            : null;
        return { coverUrl, durationSec };
      }
    } catch (error) {
      if (__DEV__) console.log('iTunes API error:', error);
    }
    return { coverUrl: null, durationSec: null };
  }

  /**
   * Fetch cover and duration from MusicBrainz/Cover Art Archive
   */
  private async fetchMusicBrainzTrackInfo(artist: string, title: string): Promise<TrackInfo> {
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
        const durationSec =
          typeof recording.length === 'number' && recording.length > 0
            ? Math.round(recording.length / 1000)
            : null;
        const releaseId = recording.releases?.[0]?.id;
        let coverUrl: string | null = null;

        if (releaseId) {
          // Try to get cover art
          const candidateUrl = `${CoverArtAPIs.COVERART_ARCHIVE}/${releaseId}/front-500`;

          // Check if cover exists
          const coverResponse = await fetch(candidateUrl, { method: 'HEAD' });
          if (coverResponse.ok) {
            coverUrl = candidateUrl;
          }
        }
        return { coverUrl, durationSec };
      }
    } catch (error) {
      if (__DEV__) console.log('MusicBrainz API error:', error);
    }
    return { coverUrl: null, durationSec: null };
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
    this.trackRevision++;
    this.statusRequest++;
    this.nativeStartedAt = undefined;
    this.timingCheckedAt = 0;
    this.trackInfoCache.clear();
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
