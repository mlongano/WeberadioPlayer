import { icecastMetadataService } from '../IcecastMetadataService';

describe('parseIcyTitle', () => {
  it('parses 4-part format: Title - Artist - Year - Album', () => {
    const result = icecastMetadataService.parseIcyTitle('Jump - Van Halen - 1984 - 1984');
    expect(result).toEqual({
      title: 'Jump',
      artist: 'Van Halen',
      year: '1984',
      album: '1984',
    });
  });

  it('parses title-only input', () => {
    const result = icecastMetadataService.parseIcyTitle('WeBe Radio');
    expect(result).toEqual({
      title: 'WeBe Radio',
      artist: '',
      year: '',
      album: '',
    });
  });

  it('parses 2-part input (title + artist)', () => {
    const result = icecastMetadataService.parseIcyTitle('Bohemian Rhapsody - Queen');
    expect(result).toEqual({
      title: 'Bohemian Rhapsody',
      artist: 'Queen',
      year: '',
      album: '',
    });
  });

  it('handles extra hyphens in title', () => {
    const result = icecastMetadataService.parseIcyTitle('Rock \'n\' Roll - Led Zeppelin - 1971 - Led Zeppelin IV');
    expect(result.title).toBe("Rock 'n' Roll");
    expect(result.artist).toBe('Led Zeppelin');
    expect(result.year).toBe('1971');
    expect(result.album).toBe('Led Zeppelin IV');
  });

  it('trims whitespace from parts', () => {
    const result = icecastMetadataService.parseIcyTitle('  Hello  -  World  ');
    expect(result.title).toBe('Hello');
    expect(result.artist).toBe('World');
  });
});

describe('listener notification', () => {
  afterEach(() => {
    icecastMetadataService.clearCache();
  });

  it('notifies added listener on processIcyMetadata', async () => {
    const callback = jest.fn();
    icecastMetadataService.addListener(callback);

    global.fetch = jest.fn().mockResolvedValue({
      json: () => Promise.resolve({ results: [] }),
      ok: true,
    }) as jest.Mock;

    await icecastMetadataService.processIcyMetadata('Test Song - Test Artist - 2024 - Test Album');

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Test Song',
        artist: 'Test Artist',
        year: '2024',
        album: 'Test Album',
      }),
    );

    icecastMetadataService.removeListener(callback);
  });

  it('does not notify after removeListener', async () => {
    const callback = jest.fn();
    icecastMetadataService.addListener(callback);
    icecastMetadataService.removeListener(callback);

    global.fetch = jest.fn().mockResolvedValue({
      json: () => Promise.resolve({ results: [] }),
      ok: true,
    }) as jest.Mock;

    await icecastMetadataService.processIcyMetadata('Another - Song');

    expect(callback).not.toHaveBeenCalled();
    icecastMetadataService.clearCache();
  });
});

describe('cache behavior', () => {
  afterEach(() => {
    icecastMetadataService.clearCache();
  });

  it('uses cached cover on second call with same title', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      json: () => Promise.resolve({
        results: [{ artworkUrl100: 'https://example.com/art100x100.jpg' }],
      }),
      ok: true,
    });
    global.fetch = fetchMock as jest.Mock;

    const result1 = await icecastMetadataService.processIcyMetadata('Cached Song - Cached Artist');
    const fetchCountAfterFirst = fetchMock.mock.calls.length;

    const result2 = await icecastMetadataService.processIcyMetadata('Cached Song - Cached Artist');

    expect(result1.coverUrl).toBe(result2.coverUrl);
    expect(fetchMock.mock.calls.length).toBe(fetchCountAfterFirst);
  });
});

describe('fetchNowPlaying', () => {
  afterEach(() => {
    jest.useRealTimers();
    icecastMetadataService.clearCache();
  });

  it('handles a single source object and enriches metadata', async () => {
    const callback = jest.fn();
    icecastMetadataService.addListener(callback);

    global.fetch = jest.fn().mockImplementation((url: string) => {
      if (url.includes('status-json.xsl')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              icestats: {
                source: {
                  title: 'Heroes - David Bowie - 1977 - Heroes',
                  listeners: 12,
                },
              },
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            results: [{ artworkUrl100: 'https://example.com/heroes100x100.jpg' }],
          }),
      });
    }) as jest.Mock;

    const result = await icecastMetadataService.fetchNowPlaying();

    expect(result).toEqual({
      title: 'Heroes',
      artist: 'David Bowie',
      year: '1977',
      album: 'Heroes',
      coverUrl: 'https://example.com/heroes600x600.jpg',
      listeners: 12,
    });
    expect(callback).toHaveBeenCalledTimes(1);

    icecastMetadataService.removeListener(callback);
  });

  it('picks first source with non-empty title from an array of sources', async () => {
    global.fetch = jest.fn().mockImplementation((url: string) => {
      if (url.includes('status-json.xsl')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              icestats: {
                source: [
                  { title: '', listeners: 0 },
                  { title: 'Africa - Toto - 1982 - Toto IV', listeners: 5 },
                ],
              },
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ results: [] }),
      });
    }) as jest.Mock;

    const result = await icecastMetadataService.fetchNowPlaying();

    expect(result?.title).toBe('Africa');
    expect(result?.artist).toBe('Toto');
    expect(result?.listeners).toBe(5);
  });

  it('updates listener count without redundant cover art fetches when title is unchanged', async () => {
    const callback = jest.fn();
    icecastMetadataService.addListener(callback);

    let currentListeners = 4;
    const fetchMock = jest.fn().mockImplementation((url: string) => {
      if (url.includes('status-json.xsl')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              icestats: {
                source: {
                  title: 'Yesterday - The Beatles',
                  listeners: currentListeners,
                },
              },
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            results: [{ artworkUrl100: 'https://example.com/beatles100x100.jpg' }],
          }),
      });
    });
    global.fetch = fetchMock as jest.Mock;

    await icecastMetadataService.fetchNowPlaying();
    const coverCallsAfterFirst = fetchMock.mock.calls.filter(
      (call) => !(call[0] as string).includes('status-json.xsl')
    ).length;

    // Identical title and listeners -> no extra cover call and no redundant notify
    await icecastMetadataService.fetchNowPlaying();
    expect(callback).toHaveBeenCalledTimes(1);

    // Same title but changed listener count -> notify updated count, no cover fetch
    currentListeners = 9;
    const updated = await icecastMetadataService.fetchNowPlaying();
    const coverCallsAfterListenerChange = fetchMock.mock.calls.filter(
      (call) => !(call[0] as string).includes('status-json.xsl')
    ).length;

    expect(updated?.listeners).toBe(9);
    expect(callback).toHaveBeenCalledTimes(2);
    expect(coverCallsAfterListenerChange).toBe(coverCallsAfterFirst);

    icecastMetadataService.removeListener(callback);
  });

  it('handles generic "WeBe Radio" or empty title without overwriting track with cover fetch', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          icestats: {
            source: {
              title: 'WeBe Radio',
              listeners: 3,
            },
          },
        }),
    }) as jest.Mock;

    const result = await icecastMetadataService.fetchNowPlaying();
    expect(result).toEqual({
      title: '',
      artist: '',
      album: '',
      year: '',
      coverUrl: 'https://webe.radio/images/logo-light.png',
      listeners: 3,
    });
  });

  it('returns null gracefully on network or HTTP errors', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('Network down')) as jest.Mock;
    await expect(icecastMetadataService.fetchNowPlaying()).resolves.toBeNull();

    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 503 }) as jest.Mock;
    await expect(icecastMetadataService.fetchNowPlaying()).resolves.toBeNull();
  });

  it('starts polling idempotently and cleans up on stopPolling', () => {
    jest.useFakeTimers();
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ icestats: {} }),
    });
    global.fetch = fetchMock as jest.Mock;

    icecastMetadataService.startPolling(10000);
    icecastMetadataService.startPolling(10000);
    expect(icecastMetadataService.isPolling()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(10000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    icecastMetadataService.stopPolling();
    expect(icecastMetadataService.isPolling()).toBe(false);

    jest.advanceTimersByTime(20000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('pollIfStale throttles background refreshes and avoids overlapping in-flight fetches', async () => {
    jest.useFakeTimers();
    let resolveStatus!: (value: unknown) => void;
    const fetchMock = jest.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveStatus = resolve;
        }),
    );
    global.fetch = fetchMock as jest.Mock;

    // Initial stale poll starts a fetch; subsequent pollIfStale calls while in flight are skipped
    icecastMetadataService.pollIfStale(10000);
    icecastMetadataService.pollIfStale(10000);
    jest.advanceTimersByTime(15000);
    icecastMetadataService.pollIfStale(10000);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveStatus({ ok: true, json: () => Promise.resolve({ icestats: {} }) });
    for (let i = 0; i < 6; i++) await Promise.resolve();

    // Wait out minIntervalMs -> next pollIfStale triggers another fetch
    jest.advanceTimersByTime(10000);
    icecastMetadataService.pollIfStale(10000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Calls within minIntervalMs are throttled even after fetch resolves
    resolveStatus({ ok: true, json: () => Promise.resolve({ icestats: {} }) });
    for (let i = 0; i < 6; i++) await Promise.resolve();
    jest.advanceTimersByTime(5000);
    icecastMetadataService.pollIfStale(10000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('syncs track changes to handleNativeTimedMetadata, pre-warms upcoming cover art, and falls back when disabled', async () => {
    let statusRawTitle = 'First Song - Artist One - 2020 - Album One';
    let statusListeners = 4;

    const fetchMock = jest.fn((url: string) => {
      if (url.includes('status-json.xsl')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              icestats: {
                source: {
                  title: statusRawTitle,
                  listeners: statusListeners,
                },
              },
            }),
        });
      }
      if (url.includes('Artist%20One') || url.includes('Artist+One')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              results: [{ artworkUrl100: 'https://is1-ssl.mzstatic.com/art1/100x100bb.jpg' }],
            }),
        });
      }
      if (url.includes('Artist%20Two') || url.includes('Artist+Two')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              results: [{ artworkUrl100: 'https://is1-ssl.mzstatic.com/art2/100x100bb.jpg' }],
            }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ results: [] }) });
    });
    global.fetch = fetchMock as unknown as jest.Mock;

    const received: unknown[] = [];
    const listener = (meta: unknown) => received.push(meta);
    icecastMetadataService.addListener(listener);

    try {
      // Enable native sync mode: before first in-band event arrives, status-json bootstraps initial track
      icecastMetadataService.setNativeSyncMode(true);
      const bootstrapped = await icecastMetadataService.fetchNowPlaying();
      expect(bootstrapped?.title).toBe('First Song');
      expect(bootstrapped?.listeners).toBe(4);

      // In-band frame confirms First Song (activates native sync lock) and deduplicates identical repeat
      const nativeFirst = await icecastMetadataService.handleNativeTimedMetadata(
        'First Song - Artist One - 2020 - Album One',
      );
      expect(nativeFirst?.title).toBe('First Song');

      const countBeforeAdvance = received.length;
      const callsBeforeAdvance = fetchMock.mock.calls.length;

      // Server switches early to Next Song & listeners rise to 9: UI keeps First Song, updates listeners & pre-warms cover art
      statusRawTitle = 'Next Song - Artist Two - 2024 - Album Two';
      statusListeners = 9;
      const lockedMeta = await icecastMetadataService.fetchNowPlaying();
      expect(lockedMeta?.title).toBe('First Song');
      expect(lockedMeta?.coverUrl).toBe('https://is1-ssl.mzstatic.com/art1/600x600bb.jpg');
      expect(lockedMeta?.listeners).toBe(9);
      expect(received.length).toBe(countBeforeAdvance + 1);

      // Let background pre-warm cover fetch complete
      for (let i = 0; i < 6; i++) await Promise.resolve();
      const itunesCallsDuringPrewarm = fetchMock.mock.calls.filter(([u]) =>
        String(u).includes('itunes.apple.com'),
      ).length;
      expect(itunesCallsDuringPrewarm).toBe(2);

      // Deduplicate subsequent identical timed event
      const repeatedFirst = await icecastMetadataService.handleNativeTimedMetadata(
        'First Song - Artist One - 2020 - Album One',
      );
      expect(repeatedFirst?.title).toBe('First Song');

      // When native ICY/ID3 frame actually reaches audio playback, artwork hits pre-warmed cache with 0 extra API calls!
      const callsBeforeNextNative = fetchMock.mock.calls.length;
      const nativeNext = await icecastMetadataService.handleNativeTimedMetadata(
        'Next Song - Artist Two - 2024 - Album Two',
      );
      expect(nativeNext).toEqual({
        title: 'Next Song',
        artist: 'Artist Two',
        album: 'Album Two',
        year: '2024',
        coverUrl: 'https://is1-ssl.mzstatic.com/art2/600x600bb.jpg',
        listeners: 9,
      });
      expect(fetchMock.mock.calls.length).toBe(callsBeforeNextNative);
      expect(callsBeforeAdvance).toBeGreaterThan(0);

      // Disabling native sync mode restores direct status-json track updates
      icecastMetadataService.setNativeSyncMode(false);
      statusRawTitle = 'Third Song - Artist Three - 2025 - Album Three';
      const unlocked = await icecastMetadataService.fetchNowPlaying();
      expect(unlocked?.title).toBe('Third Song');
    } finally {
      icecastMetadataService.removeListener(listener);
    }
  });

  it('merges startedAt and durationSec from metadata server with clock-skew compensation', async () => {
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(2_000_000_000);
    global.fetch = jest.fn((url: string) => {
      if (url.includes('status-json.xsl')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              icestats: {
                source: {
                  title: 'Prelude - Stefano Bollani - 2020 - Piano Variations',
                  listeners: 3,
                },
              },
            }),
        });
      }
      if (url.includes('metadata.webe.radio')) {
        // Server clock is 5000ms ahead; song started 30_000ms ago on server clock
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              title: 'Prelude',
              artist: 'Stefano Bollani',
              startedAt: 2_000_005_000 - 30_000,
              serverNow: 2_000_005_000,
              durationSec: 102,
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            results: [{ artworkUrl100: 'https://is1-ssl.mzstatic.com/art1/100x100bb.jpg' }],
          }),
      });
    }) as unknown as jest.Mock;

    try {
      const result = await icecastMetadataService.fetchNowPlaying();
      // iOS default test Platform.OS adjusts +18000ms stream buffer latency -> 30s - 18s = 12s elapsed
      expect(result?.durationSec).toBe(102);
      expect(result?.startedAt).toBe(2_000_000_000 - 12_000);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('applies pre-warmed iTunes trackTimeMillis and local startedAt on handleNativeTimedMetadata with zero extra fetches', async () => {
    let statusRawTitle = 'Initial Track - Artist One - 2020 - Album One';
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(3_000_000_000);

    const fetchMock = jest.fn((url: string) => {
      if (url.includes('status-json.xsl')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              icestats: { source: { title: statusRawTitle, listeners: 2 } },
            }),
        });
      }
      if (url.includes('Artist%20Two') || url.includes('Artist+Two')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              results: [
                {
                  artworkUrl100: 'https://is1-ssl.mzstatic.com/art2/100x100bb.jpg',
                  trackTimeMillis: 245400,
                },
              ],
            }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ results: [] }) });
    });
    global.fetch = fetchMock as unknown as jest.Mock;

    try {
      icecastMetadataService.setNativeSyncMode(true);
      await icecastMetadataService.fetchNowPlaying();
      await icecastMetadataService.handleNativeTimedMetadata(statusRawTitle);

      // Server advances early to Track Two -> pre-warms artwork + durationSec (245s)
      statusRawTitle = 'Track Two - Artist Two - 2024 - Album Two';
      await icecastMetadataService.fetchNowPlaying();
      for (let i = 0; i < 6; i++) await Promise.resolve();

      const callsBeforeNative = fetchMock.mock.calls.length;
      nowSpy.mockReturnValue(3_000_015_000);
      const nextMeta = await icecastMetadataService.handleNativeTimedMetadata(statusRawTitle);

      expect(fetchMock.mock.calls.length).toBe(callsBeforeNative);
      expect(nextMeta).toEqual({
        title: 'Track Two',
        artist: 'Artist Two',
        album: 'Album Two',
        year: '2024',
        coverUrl: 'https://is1-ssl.mzstatic.com/art2/600x600bb.jpg',
        listeners: 2,
        startedAt: 3_000_015_000,
        durationSec: 245,
      });
    } finally {
      nowSpy.mockRestore();
      icecastMetadataService.setNativeSyncMode(false);
    }
  });
});

describe('live track transitions', () => {
  const service = icecastMetadataService;
  afterEach(() => {
    service.clearCache();
    jest.useRealTimers();
  });

  it('recovers timing on the next poll when Icecast changes before the metadata server', async () => {
    jest.useFakeTimers();
    let ready = false;
    const fetchMock = jest.fn(async (url: string) => ({
      ok: true,
      json: async () => url.includes('status-json')
        ? { icestats: { source: { title: 'Qui Danza - Giovanni Allevi' } } }
        : url.includes('metadata.webe.radio')
          ? { title: ready ? 'Qui Danza' : 'Previous', startedAt: Date.now() - 15000, durationSec: 200 }
          : { results: [{ artworkUrl100: 'cover.jpg' }] },
    }));
    global.fetch = fetchMock as unknown as jest.Mock;
    expect((await service.fetchNowPlaying())?.startedAt).toBeUndefined();
    ready = true;
    jest.advanceTimersByTime(10000);
    expect(await service.fetchNowPlaying()).toMatchObject({
      title: 'Qui Danza', durationSec: 200, startedAt: expect.any(Number), coverUrl: 'cover.jpg',
    });
    expect(fetchMock.mock.calls.filter(([url]) => url.includes('itunes.apple.com'))).toHaveLength(1);
  });

  it('retains the native audio timestamp when a later poll supplies the duration', async () => {
    jest.useFakeTimers();
    const start = Date.now();
    const raw = 'Easy Healing - Stefano Bollani';
    global.fetch = jest.fn(async (url: string) => ({
      ok: true,
      json: async () => url.includes('status-json')
        ? { icestats: { source: { title: raw } } }
        : url.includes('metadata.webe.radio')
          ? { title: 'Easy Healing', startedAt: start - 45000, durationSec: 566 }
          : { results: [{ artworkUrl100: 'cover.jpg' }] },
    })) as unknown as jest.Mock;
    service.setNativeSyncMode(true);
    await service.handleNativeTimedMetadata('Previous - Artist');
    await service.handleNativeTimedMetadata(raw);
    jest.advanceTimersByTime(10000);
    expect(await service.fetchNowPlaying()).toMatchObject({ durationSec: 566, startedAt: start });
  });

  it('shows cover and real progress of an episode when tuning in halfway through', async () => {
    jest.useFakeTimers();
    const start = Date.now();
    const raw = 'Webe Radio - Good Morning School - 9 marzo 2026 -  -';
    let serverReady = false;
    global.fetch = jest.fn(async (url: string) => ({
      ok: true,
      json: async () => url.includes('status-json')
        ? { icestats: { source: { title: raw } } }
        : url.includes('metadata.webe.radio') && serverReady
          ? {
              title: 'Webe Radio', artist: 'Good Morning School',
              startedAt: start - 1200000, durationSec: 2416, coverUrl: 'https://api.webe.radio/gms.png',
            }
          : { results: [] },
    })) as unknown as jest.Mock;
    service.setNativeSyncMode(true);
    const first = await service.handleNativeTimedMetadata(raw);
    expect(first?.startedAt).toBeUndefined();
    serverReady = true;
    jest.advanceTimersByTime(10000);
    expect(await service.fetchNowPlaying()).toMatchObject({
      durationSec: 2416, startedAt: start - 1200000 + 18000, coverUrl: 'https://api.webe.radio/gms.png',
    });
  });

  it('publishes the new title before artwork loads and ignores late results for the previous song', async () => {
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    global.fetch = jest.fn(async (url: string) => {
      if (url.includes('Slow')) await pending;
      return { ok: true, json: async () => ({ results: [{ artworkUrl100: url.includes('Slow') ? 'a.jpg' : 'b.jpg' }] }) };
    }) as unknown as jest.Mock;
    await service.handleNativeTimedMetadata('Initial - Artist');
    const slow = service.handleNativeTimedMetadata('Slow - Artist');
    const during = service.getLastMetadata()?.title;
    await service.handleNativeTimedMetadata('New - Artist');
    finish();
    await slow;
    expect(service.getLastMetadata()).toMatchObject({ title: 'New', coverUrl: 'b.jpg' });
    expect(during).toBe('Slow');
  });
});
