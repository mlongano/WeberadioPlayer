import {
  EpisodeStorageService,
  FAVORITES_STORAGE_KEY,
  KeyValueStorage,
  MAX_PROGRESS_ENTRIES,
  PROGRESS_STORAGE_KEY,
  SavedEpisodeMetadata,
} from '../EpisodeStorageService';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const storage: KeyValueStorage = {
    getItem: jest.fn(async (key: string) => store.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
  };
  return { storage, store };
}

function makeEpisode(index: number): SavedEpisodeMetadata {
  return {
    audioUrl: `https://api.webe.radio/uploads/episode-${index}.mp3`,
    title: `Episodio ${index}`,
    description: `Descrizione ${index}`,
    imageUrl: `https://api.webe.radio/uploads/cover-${index}.jpg`,
    schools: 'ITT Marconi',
    podcastTitle: 'Podcast Marconi',
    slug: `episode-${index}`,
  };
}

describe('EpisodeStorageService', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-10T12:00:00Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('maintains a referentially stable snapshot until state actually mutates', async () => {
    const { storage } = createMemoryStorage();
    const service = new EpisodeStorageService(storage);

    const snapBefore = service.getSnapshot();
    expect(service.getSnapshot()).toBe(snapBefore);

    await service.hydrate();
    const snapHydrated = service.getSnapshot();
    expect(snapHydrated).not.toBe(snapBefore);
    expect(snapHydrated.hydrated).toBe(true);
    expect(service.getSnapshot()).toBe(snapHydrated);

    // No-op clearProgress does not create a new snapshot
    service.clearProgress('https://api.webe.radio/uploads/nonexistent.mp3');
    expect(service.getSnapshot()).toBe(snapHydrated);
  });

  it('hydrates valid progress and favorites from AsyncStorage while ignoring corrupt entries', async () => {
    const ep1 = makeEpisode(1);
    const { storage } = createMemoryStorage({
      [PROGRESS_STORAGE_KEY]: JSON.stringify({
        [ep1.audioUrl]: {
          episode: ep1,
          positionSeconds: 95,
          durationSeconds: 300,
          updatedAt: 1000,
        },
        invalidShort: {
          episode: makeEpisode(2),
          positionSeconds: 2,
          durationSeconds: 300,
          updatedAt: 2000,
        },
        corruptShape: { bad: true },
      }),
      [FAVORITES_STORAGE_KEY]: JSON.stringify({
        [ep1.audioUrl]: {
          ...ep1,
          savedAt: 500,
        },
        corruptFav: null,
      }),
    });

    const service = new EpisodeStorageService(storage);
    await service.hydrate();

    expect(service.getResumePosition(ep1.audioUrl)).toBe(95);
    expect(service.getContinueListening()).toHaveLength(1);
    expect(service.isFavorite(ep1.audioUrl)).toBe(true);
    expect(service.getFavorites()).toHaveLength(1);
  });

  it('recovers gracefully from corrupt JSON strings on disk', async () => {
    const { storage } = createMemoryStorage({
      [PROGRESS_STORAGE_KEY]: '{not-valid-json',
      [FAVORITES_STORAGE_KEY]: '[]',
    });

    const service = new EpisodeStorageService(storage);
    await expect(service.hydrate()).resolves.toBeUndefined();
    expect(service.getSnapshot().hydrated).toBe(true);
    expect(service.getContinueListening()).toEqual([]);
    expect(service.getFavorites()).toEqual([]);
  });

  it('merges pre-hydration writes with disk data keeping newer timestamps', async () => {
    const ep1 = makeEpisode(1);
    const ep2 = makeEpisode(2);
    let resolveProgress!: (val: string | null) => void;

    const slowStorage: KeyValueStorage = {
      getItem: jest.fn((key: string) => {
        if (key === PROGRESS_STORAGE_KEY) {
          return new Promise<string | null>((res) => {
            resolveProgress = res;
          });
        }
        return Promise.resolve(null);
      }),
      setItem: jest.fn().mockResolvedValue(undefined),
    };

    const service = new EpisodeStorageService(slowStorage);
    const hydratePromise = service.hydrate();

    // User saves progress at t = 2000 before slow hydration resolves
    jest.setSystemTime(2000);
    service.saveProgress({
      episode: ep1,
      positionSeconds: 120,
      durationSeconds: 300,
    });

    resolveProgress(
      JSON.stringify({
        [ep1.audioUrl]: {
          episode: ep1,
          positionSeconds: 40,
          durationSeconds: 300,
          updatedAt: 1000, // older than memory write
        },
        [ep2.audioUrl]: {
          episode: ep2,
          positionSeconds: 65,
          durationSeconds: 200,
          updatedAt: 1500,
        },
      }),
    );

    await hydratePromise;
    expect(service.getResumePosition(ep1.audioUrl)).toBe(120);
    expect(service.getResumePosition(ep2.audioUrl)).toBe(65);
  });

  it('toggles favorites and orders newest first', async () => {
    const { storage, store } = createMemoryStorage();
    const service = new EpisodeStorageService(storage);
    await service.hydrate();

    const ep1 = makeEpisode(1);
    const ep2 = makeEpisode(2);

    jest.setSystemTime(1000);
    expect(service.toggleFavorite(ep1)).toBe(true);
    jest.setSystemTime(2000);
    expect(service.toggleFavorite(ep2)).toBe(true);

    expect(service.isFavorite(ep1.audioUrl)).toBe(true);
    expect(service.isFavorite(ep2.audioUrl)).toBe(true);
    expect(service.getFavorites().map((f) => f.audioUrl)).toEqual([
      ep2.audioUrl,
      ep1.audioUrl,
    ]);

    expect(service.toggleFavorite(ep1)).toBe(false);
    expect(service.isFavorite(ep1.audioUrl)).toBe(false);
    expect(service.getFavorites().map((f) => f.audioUrl)).toEqual([ep2.audioUrl]);
    expect(JSON.parse(store.get(FAVORITES_STORAGE_KEY)!)[ep1.audioUrl]).toBeUndefined();
  });

  it('ignores positions below MIN_RESUME_SECONDS (5s)', async () => {
    const { storage } = createMemoryStorage();
    const service = new EpisodeStorageService(storage);
    await service.hydrate();

    const ep1 = makeEpisode(1);
    service.saveProgress({
      episode: ep1,
      positionSeconds: 4.9,
      durationSeconds: 180,
    });

    expect(service.getProgress(ep1.audioUrl)).toBeNull();
    expect(service.getResumePosition(ep1.audioUrl)).toBe(0);
    expect(service.getContinueListening()).toEqual([]);
  });

  it('automatically removes progress when episode is near completion (>= 95% or <= 15s remaining on > 30s)', async () => {
    const { storage } = createMemoryStorage();
    const service = new EpisodeStorageService(storage);
    await service.hydrate();

    const ep1 = makeEpisode(1);
    const ep2 = makeEpisode(2);

    service.saveProgress({ episode: ep1, positionSeconds: 50, durationSeconds: 100 });
    expect(service.getResumePosition(ep1.audioUrl)).toBe(50);

    // 95% completion removes progress even if > 15s left (e.g. 950 / 1000)
    service.saveProgress({ episode: ep1, positionSeconds: 950, durationSeconds: 1000 });
    expect(service.getProgress(ep1.audioUrl)).toBeNull();

    // <= 15s remaining on duration > 30s (e.g. 46 / 60 = 76.7%, 14s remaining)
    service.saveProgress({ episode: ep2, positionSeconds: 20, durationSeconds: 60 });
    expect(service.getResumePosition(ep2.audioUrl)).toBe(20);
    service.saveProgress({ episode: ep2, positionSeconds: 46, durationSeconds: 60 });
    expect(service.getProgress(ep2.audioUrl)).toBeNull();
  });

  it('prunes oldest progress entries beyond MAX_PROGRESS_ENTRIES (50)', async () => {
    const { storage } = createMemoryStorage();
    const service = new EpisodeStorageService(storage);
    await service.hydrate();

    for (let i = 1; i <= MAX_PROGRESS_ENTRIES + 5; i += 1) {
      jest.setSystemTime(1000 + i * 10);
      service.saveProgress({
        episode: makeEpisode(i),
        positionSeconds: 30,
        durationSeconds: 300,
      });
    }

    const list = service.getContinueListening();
    expect(list).toHaveLength(MAX_PROGRESS_ENTRIES);
    expect(service.getProgress(makeEpisode(1).audioUrl)).toBeNull();
    expect(service.getProgress(makeEpisode(5).audioUrl)).toBeNull();
    expect(service.getProgress(makeEpisode(6).audioUrl)).not.toBeNull();
    expect(service.getProgress(makeEpisode(MAX_PROGRESS_ENTRIES + 5).audioUrl)).not.toBeNull();
  });
});
