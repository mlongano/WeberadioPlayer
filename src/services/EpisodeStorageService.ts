export interface SavedEpisodeMetadata {
  audioUrl: string;
  title: string;
  description: string;
  imageUrl: string;
  schools: string;
  podcastTitle: string;
  slug?: string;
}

export type SavedEpisode = SavedEpisodeMetadata & {
  savedAt: number;
};

export interface PlaybackProgressEntry {
  episode: SavedEpisodeMetadata;
  positionSeconds: number;
  durationSeconds: number;
  updatedAt: number;
}

export interface EpisodeStorageSnapshot {
  hydrated: boolean;
  progressByUrl: Record<string, PlaybackProgressEntry>;
  favoritesByUrl: Record<string, SavedEpisode>;
}

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export const PROGRESS_STORAGE_KEY = '@weberadio/playback-progress:v1';
export const FAVORITES_STORAGE_KEY = '@weberadio/favorite-episodes:v1';
export const MIN_RESUME_SECONDS = 5;
export const COMPLETION_RATIO = 0.95;
export const COMPLETION_TAIL_SECONDS = 15;
export const COMPLETION_MIN_DURATION_SECONDS = 30;
export const MAX_PROGRESS_ENTRIES = 50;

export function normalizeEpisodeKey(audioUrl?: string | null): string {
  return (audioUrl ?? '').trim();
}

export function isEpisodeCompleted(
  positionSeconds: number,
  durationSeconds: number,
): boolean {
  if (!Number.isFinite(positionSeconds) || !Number.isFinite(durationSeconds)) {
    return false;
  }
  if (durationSeconds <= 0) {
    return false;
  }
  if (positionSeconds / durationSeconds >= COMPLETION_RATIO) {
    return true;
  }
  if (
    durationSeconds > COMPLETION_MIN_DURATION_SECONDS &&
    durationSeconds - positionSeconds <= COMPLETION_TAIL_SECONDS
  ) {
    return true;
  }
  return false;
}

export function getDefaultStorage(): KeyValueStorage | null {
  try {
    // Lazy-load native AsyncStorage so unit tests injecting an in-memory adapter never import native modules.
    const mod =
      require('@react-native-async-storage/async-storage') as {
        default?: KeyValueStorage;
      } & Partial<KeyValueStorage>;
    const candidate = mod.default ?? mod;
    if (
      candidate &&
      typeof candidate.getItem === 'function' &&
      typeof candidate.setItem === 'function'
    ) {
      return candidate as KeyValueStorage;
    }
  } catch {
    // Fallback gracefully if AsyncStorage cannot be resolved in the test environment.
  }
  return null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pickNonEmpty(incoming: string | undefined, existing: string | undefined): string {
  const trimmedIncoming = (incoming ?? '').trim();
  if (trimmedIncoming.length > 0) return incoming ?? '';
  return existing ?? '';
}

function mergeEpisodeMetadata(
  incoming: SavedEpisodeMetadata,
  existing?: SavedEpisodeMetadata,
): SavedEpisodeMetadata {
  const key = normalizeEpisodeKey(incoming.audioUrl || existing?.audioUrl);
  const slug = (incoming.slug ?? '').trim() || existing?.slug;
  return {
    audioUrl: key,
    title: pickNonEmpty(incoming.title, existing?.title),
    description: pickNonEmpty(incoming.description, existing?.description),
    imageUrl: pickNonEmpty(incoming.imageUrl, existing?.imageUrl),
    schools: pickNonEmpty(incoming.schools, existing?.schools),
    podcastTitle: pickNonEmpty(incoming.podcastTitle, existing?.podcastTitle),
    ...(slug ? { slug } : {}),
  };
}

function sanitizeMetadata(raw: unknown, fallbackKey: string): SavedEpisodeMetadata | null {
  if (!isPlainRecord(raw)) return null;
  const audioUrl = normalizeEpisodeKey(
    typeof raw.audioUrl === 'string' ? raw.audioUrl : fallbackKey,
  );
  if (!audioUrl) return null;

  const slug = typeof raw.slug === 'string' && raw.slug.trim() ? raw.slug.trim() : undefined;
  return {
    audioUrl,
    title: typeof raw.title === 'string' ? raw.title : '',
    description: typeof raw.description === 'string' ? raw.description : '',
    imageUrl: typeof raw.imageUrl === 'string' ? raw.imageUrl : '',
    schools: typeof raw.schools === 'string' ? raw.schools : '',
    podcastTitle: typeof raw.podcastTitle === 'string' ? raw.podcastTitle : '',
    ...(slug ? { slug } : {}),
  };
}

function parseProgressRecord(rawJson: string | null): Record<string, PlaybackProgressEntry> {
  if (!rawJson) return {};
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!isPlainRecord(parsed)) return {};
    const result: Record<string, PlaybackProgressEntry> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (!isPlainRecord(value)) continue;
      const episode = sanitizeMetadata(value.episode, key);
      const positionSeconds = value.positionSeconds;
      const durationSeconds = value.durationSeconds;
      const updatedAt = value.updatedAt;
      if (
        !episode ||
        typeof positionSeconds !== 'number' ||
        !Number.isFinite(positionSeconds) ||
        positionSeconds < MIN_RESUME_SECONDS ||
        typeof durationSeconds !== 'number' ||
        !Number.isFinite(durationSeconds) ||
        durationSeconds < 0 ||
        typeof updatedAt !== 'number' ||
        !Number.isFinite(updatedAt)
      ) {
        continue;
      }
      result[episode.audioUrl] = {
        episode,
        positionSeconds,
        durationSeconds,
        updatedAt,
      };
    }
    return result;
  } catch {
    return {};
  }
}

function parseFavoritesRecord(rawJson: string | null): Record<string, SavedEpisode> {
  if (!rawJson) return {};
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!isPlainRecord(parsed)) return {};
    const result: Record<string, SavedEpisode> = {};
    for (const [key, value] of Object.entries(parsed)) {
      const episode = sanitizeMetadata(value, key);
      if (!episode || !isPlainRecord(value)) continue;
      const savedAt = value.savedAt;
      if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)) continue;
      result[episode.audioUrl] = {
        ...episode,
        savedAt,
      };
    }
    return result;
  } catch {
    return {};
  }
}

function pruneProgressEntries(
  entries: Record<string, PlaybackProgressEntry>,
): Record<string, PlaybackProgressEntry> {
  const keys = Object.keys(entries);
  if (keys.length <= MAX_PROGRESS_ENTRIES) {
    return entries;
  }
  const sorted = Object.values(entries)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_PROGRESS_ENTRIES);
  const pruned: Record<string, PlaybackProgressEntry> = {};
  for (const entry of sorted) {
    pruned[entry.episode.audioUrl] = entry;
  }
  return pruned;
}

export class EpisodeStorageService {
  private storageOverride: KeyValueStorage | null;
  private listeners = new Set<() => void>();
  private hydratePromise: Promise<void> | null = null;
  private snapshot: EpisodeStorageSnapshot = {
    hydrated: false,
    progressByUrl: {},
    favoritesByUrl: {},
  };

  constructor(storage?: KeyValueStorage) {
    this.storageOverride = storage ?? null;
  }

  private getStorage(): KeyValueStorage | null {
    return this.storageOverride ?? getDefaultStorage();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): EpisodeStorageSnapshot => {
    return this.snapshot;
  };

  private emitChange(): void {
    this.listeners.forEach((listener) => listener());
  }

  private async persistProgress(
    progressByUrl: Record<string, PlaybackProgressEntry>,
  ): Promise<void> {
    const storage = this.getStorage();
    if (!storage) return;
    try {
      await storage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(progressByUrl));
    } catch {
      // Persistence errors must never crash playback UI.
    }
  }

  private async persistFavorites(
    favoritesByUrl: Record<string, SavedEpisode>,
  ): Promise<void> {
    const storage = this.getStorage();
    if (!storage) return;
    try {
      await storage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(favoritesByUrl));
    } catch {
      // Persistence errors must never crash favorites UI.
    }
  }

  hydrate(): Promise<void> {
    if (!this.hydratePromise) {
      this.hydratePromise = this.performHydrate();
    }
    return this.hydratePromise;
  }

  private async performHydrate(): Promise<void> {
    const storage = this.getStorage();
    if (!storage) {
      this.snapshot = { ...this.snapshot, hydrated: true };
      this.emitChange();
      return;
    }

    let rawProgress: string | null = null;
    let rawFavorites: string | null = null;
    try {
      [rawProgress, rawFavorites] = await Promise.all([
        storage.getItem(PROGRESS_STORAGE_KEY),
        storage.getItem(FAVORITES_STORAGE_KEY),
      ]);
    } catch {
      this.snapshot = { ...this.snapshot, hydrated: true };
      this.emitChange();
      return;
    }

    const diskProgress = parseProgressRecord(rawProgress);
    const diskFavorites = parseFavoritesRecord(rawFavorites);

    // Merge disk state with any writes made prior to hydration completing, preferring newer timestamps.
    const mergedProgress: Record<string, PlaybackProgressEntry> = { ...diskProgress };
    for (const [key, memEntry] of Object.entries(this.snapshot.progressByUrl)) {
      const diskEntry = mergedProgress[key];
      if (!diskEntry || memEntry.updatedAt >= diskEntry.updatedAt) {
        mergedProgress[key] = memEntry;
      }
    }

    const mergedFavorites: Record<string, SavedEpisode> = { ...diskFavorites };
    for (const [key, memFav] of Object.entries(this.snapshot.favoritesByUrl)) {
      const diskFav = mergedFavorites[key];
      if (!diskFav || memFav.savedAt >= diskFav.savedAt) {
        mergedFavorites[key] = memFav;
      }
    }

    this.snapshot = {
      hydrated: true,
      progressByUrl: pruneProgressEntries(mergedProgress),
      favoritesByUrl: mergedFavorites,
    };
    this.emitChange();
  }

  getProgress(audioUrl: string): PlaybackProgressEntry | null {
    const key = normalizeEpisodeKey(audioUrl);
    if (!key) return null;
    return this.snapshot.progressByUrl[key] ?? null;
  }

  getResumePosition(audioUrl: string): number {
    const entry = this.getProgress(audioUrl);
    if (!entry || entry.positionSeconds < MIN_RESUME_SECONDS) {
      return 0;
    }
    return entry.positionSeconds;
  }

  saveProgress(input: {
    episode: SavedEpisodeMetadata;
    positionSeconds: number;
    durationSeconds: number;
  }): void {
    const key = normalizeEpisodeKey(input.episode.audioUrl);
    if (!key || !Number.isFinite(input.positionSeconds) || input.positionSeconds < 0) {
      return;
    }

    const existing = this.snapshot.progressByUrl[key];
    const durationSeconds =
      Number.isFinite(input.durationSeconds) && input.durationSeconds > 0
        ? input.durationSeconds
        : (existing?.durationSeconds ?? 0);

    if (isEpisodeCompleted(input.positionSeconds, durationSeconds)) {
      this.clearProgress(key);
      return;
    }

    if (input.positionSeconds < MIN_RESUME_SECONDS) {
      return;
    }

    const mergedEpisode = mergeEpisodeMetadata(input.episode, existing?.episode);
    const nextProgress = pruneProgressEntries({
      ...this.snapshot.progressByUrl,
      [key]: {
        episode: mergedEpisode,
        positionSeconds: input.positionSeconds,
        durationSeconds,
        updatedAt: Date.now(),
      },
    });

    this.snapshot = {
      ...this.snapshot,
      progressByUrl: nextProgress,
    };
    this.emitChange();
    void this.persistProgress(nextProgress);
  }

  clearProgress(audioUrl: string): void {
    const key = normalizeEpisodeKey(audioUrl);
    if (!key || !(key in this.snapshot.progressByUrl)) {
      return;
    }
    const nextProgress = { ...this.snapshot.progressByUrl };
    delete nextProgress[key];
    this.snapshot = {
      ...this.snapshot,
      progressByUrl: nextProgress,
    };
    this.emitChange();
    void this.persistProgress(nextProgress);
  }

  isFavorite(audioUrl: string): boolean {
    const key = normalizeEpisodeKey(audioUrl);
    if (!key) return false;
    return key in this.snapshot.favoritesByUrl;
  }

  toggleFavorite(episode: SavedEpisodeMetadata): boolean {
    const key = normalizeEpisodeKey(episode.audioUrl);
    if (!key) return false;

    const existing = this.snapshot.favoritesByUrl[key];
    const nextFavorites = { ...this.snapshot.favoritesByUrl };
    let nowFavorite: boolean;

    if (existing) {
      delete nextFavorites[key];
      nowFavorite = false;
    } else {
      const progressEpisode = this.snapshot.progressByUrl[key]?.episode;
      nextFavorites[key] = {
        ...mergeEpisodeMetadata(episode, progressEpisode),
        savedAt: Date.now(),
      };
      nowFavorite = true;
    }

    this.snapshot = {
      ...this.snapshot,
      favoritesByUrl: nextFavorites,
    };
    this.emitChange();
    void this.persistFavorites(nextFavorites);
    return nowFavorite;
  }

  getContinueListening(): PlaybackProgressEntry[] {
    return Object.values(this.snapshot.progressByUrl).sort(
      (a, b) => b.updatedAt - a.updatedAt,
    );
  }

  getFavorites(): SavedEpisode[] {
    return Object.values(this.snapshot.favoritesByUrl).sort(
      (a, b) => b.savedAt - a.savedAt,
    );
  }
}

export const episodeStorageService = new EpisodeStorageService();
