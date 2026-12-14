import { KeyValueStorage } from '../EpisodeStorageService';
import {
  extractNotificationResponseData,
  NativeNotificationAdapter,
  NOTIFICATION_PREFS_STORAGE_KEY,
  NotificationService,
  parseNotificationTarget,
} from '../NotificationService';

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

function createMockAdapter(
  overrides: Partial<jest.Mocked<NativeNotificationAdapter>> = {},
) {
  let responseCallback: ((data: unknown) => void) | null = null;
  const adapter: jest.Mocked<NativeNotificationAdapter> = {
    isSupported: jest.fn().mockReturnValue(true),
    configureForegroundAndChannel: jest.fn().mockResolvedValue(undefined),
    getPermissionStatus: jest.fn().mockResolvedValue('undetermined'),
    requestPermission: jest.fn().mockResolvedValue('granted'),
    getNativePushToken: jest
      .fn()
      .mockResolvedValue({ platform: 'android', token: 'fcm-token-123' }),
    subscribeResponses: jest.fn((cb) => {
      responseCallback = cb;
      return () => {
        if (responseCallback === cb) responseCallback = null;
      };
    }),
    ...overrides,
  };
  return {
    adapter,
    emitResponse: (data: unknown) => responseCallback?.(data),
  };
}

describe('parseNotificationTarget', () => {
  it('parses valid episode, news, and live payloads cleanly', () => {
    expect(parseNotificationTarget({ type: 'episode', slug: 'ep-1' })).toEqual({
      type: 'episode',
      slug: 'ep-1',
    });
    expect(parseNotificationTarget({ type: 'news', slug: 'post-1' })).toEqual({
      type: 'news',
      slug: 'post-1',
    });
    expect(parseNotificationTarget({ type: 'news' })).toEqual({ type: 'news' });
    expect(parseNotificationTarget({ type: 'live' })).toEqual({ type: 'live' });
  });

  it('returns null for missing slug on episode or unknown payloads', () => {
    expect(parseNotificationTarget(null)).toBeNull();
    expect(parseNotificationTarget({})).toBeNull();
    expect(parseNotificationTarget({ type: 'episode', slug: '' })).toBeNull();
    expect(parseNotificationTarget({ type: 'unknown' })).toBeNull();
  });
});

describe('extractNotificationResponseData', () => {
  it('prefers content.data when it contains a valid target', () => {
    const response = {
      notification: {
        request: {
          content: { data: { type: 'news', slug: 'voci-di-pace' } },
          trigger: { payload: { type: 'live' } },
        },
      },
    };
    expect(extractNotificationResponseData(response)).toEqual({
      type: 'news',
      slug: 'voci-di-pace',
    });
  });

  it('falls back to trigger.payload when iOS APNs content.data is missing or empty', () => {
    const episodeFallback = {
      notification: {
        request: {
          content: { data: null },
          trigger: { payload: { aps: { alert: {} }, type: 'episode', slug: 'ep-1' } },
        },
      },
    };
    expect(extractNotificationResponseData(episodeFallback)).toEqual({
      aps: { alert: {} },
      type: 'episode',
      slug: 'ep-1',
    });

    const liveFallback = {
      notification: {
        request: {
          content: {},
          trigger: { payload: { type: 'live' } },
        },
      },
    };
    expect(extractNotificationResponseData(liveFallback)).toEqual({ type: 'live' });
  });
});

describe('NotificationService', () => {
  it('keeps getSnapshot referentially stable until state changes', async () => {
    const { storage } = createMemoryStorage();
    const { adapter } = createMockAdapter();
    const service = new NotificationService({
      adapter,
      storage,
      pushServiceUrl: 'https://api.webe.radio/push',
    });

    const snap1 = service.getSnapshot();
    expect(service.getSnapshot()).toBe(snap1);

    await service.hydrate();
    const snap2 = service.getSnapshot();
    expect(snap2).not.toBe(snap1);
    expect(snap2.hydrated).toBe(true);
    expect(service.getSnapshot()).toBe(snap2);
  });

  it('hydrates stored preferences, token, and unsupported status on web/simulator', async () => {
    const { storage } = createMemoryStorage({
      [NOTIFICATION_PREFS_STORAGE_KEY]: JSON.stringify({
        preferences: {
          enabled: true,
          topics: { episodes: true, news: false, live: true },
          schoolSlugs: ['ITT-Marconi'],
        },
        registeredToken: 'saved-tok-1',
      }),
    });
    const { adapter } = createMockAdapter({
      isSupported: jest.fn().mockReturnValue(false),
    });

    const service = new NotificationService({
      adapter,
      storage,
      pushServiceUrl: 'https://api.webe.radio/push',
    });
    await service.hydrate();

    const snap = service.getSnapshot();
    expect(snap.permissionStatus).toBe('unsupported');
    expect(snap.preferences.enabled).toBe(true);
    expect(snap.preferences.topics.news).toBe(false);
    expect(snap.preferences.schoolSlugs).toEqual(['itt-marconi']);
    expect(snap.registeredToken).toBe('saved-tok-1');
  });

  it('enables notifications when permission granted and registers device via POST /v1/devices', async () => {
    const { storage, store } = createMemoryStorage();
    const { adapter } = createMockAdapter();
    const fetchMock = jest.fn(async () => ({ ok: true, status: 200 })) as unknown as typeof fetch;

    const service = new NotificationService({
      adapter,
      storage,
      fetchImpl: fetchMock,
      pushServiceUrl: 'https://api.webe.radio/push',
    });

    const enabled = await service.enableNotifications();
    expect(enabled).toBe(true);
    expect(adapter.requestPermission).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.webe.radio/push/v1/devices',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          token: 'fcm-token-123',
          platform: 'android',
          enabled: true,
          topics: { episodes: true, news: true, live: true },
          schoolSlugs: [],
        }),
      }),
    );

    const snap = service.getSnapshot();
    expect(snap.preferences.enabled).toBe(true);
    expect(snap.permissionStatus).toBe('granted');
    expect(snap.registeredToken).toBe('fcm-token-123');
    expect(JSON.parse(store.get(NOTIFICATION_PREFS_STORAGE_KEY)!).preferences.enabled).toBe(true);
  });

  it('sets denied permission state without calling backend when permission is rejected', async () => {
    const { storage } = createMemoryStorage();
    const { adapter } = createMockAdapter({
      requestPermission: jest.fn().mockResolvedValue('denied'),
    });
    const fetchMock = jest.fn() as unknown as typeof fetch;

    const service = new NotificationService({
      adapter,
      storage,
      fetchImpl: fetchMock,
      pushServiceUrl: 'https://api.webe.radio/push',
    });

    const enabled = await service.enableNotifications();
    expect(enabled).toBe(false);
    expect(service.getSnapshot().permissionStatus).toBe('denied');
    expect(service.getSnapshot().preferences.enabled).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('updates preferences locally and syncs to backend only when enabled', async () => {
    const { storage } = createMemoryStorage();
    const { adapter } = createMockAdapter({
      getPermissionStatus: jest.fn().mockResolvedValue('granted'),
    });
    const fetchMock = jest.fn(async () => ({ ok: true, status: 200 })) as unknown as typeof fetch;

    const service = new NotificationService({
      adapter,
      storage,
      fetchImpl: fetchMock,
      pushServiceUrl: 'https://api.webe.radio/push',
    });

    // While disabled, updating topics persists locally without network calls
    await service.updatePreferences({
      topics: { episodes: true, news: false, live: true },
      schoolSlugs: ['don-milani'],
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(service.getSnapshot().preferences.schoolSlugs).toEqual(['don-milani']);

    // Enable -> POSTs with saved preferences
    await service.enableNotifications();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Updating while enabled re-POSTs
    await service.updatePreferences({ schoolSlugs: ['itt-marconi', 'don-milani'] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://api.webe.radio/push/v1/devices',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"schoolSlugs":["itt-marconi","don-milani"]'),
      }),
    );
  });

  it('disables notifications via DELETE /v1/devices and clears registeredToken', async () => {
    const { storage } = createMemoryStorage();
    const { adapter } = createMockAdapter();
    const fetchMock = jest.fn(async () => ({ ok: true, status: 200 })) as unknown as typeof fetch;

    const service = new NotificationService({
      adapter,
      storage,
      fetchImpl: fetchMock,
      pushServiceUrl: 'https://api.webe.radio/push',
    });

    await service.enableNotifications();
    await service.disableNotifications();

    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://api.webe.radio/push/v1/devices',
      expect.objectContaining({
        method: 'DELETE',
        body: JSON.stringify({ token: 'fcm-token-123' }),
      }),
    );
    expect(service.getSnapshot().preferences.enabled).toBe(false);
    expect(service.getSnapshot().registeredToken).toBeNull();
  });

  it('refreshes registration silently on startup when enabled & granted', async () => {
    const { storage } = createMemoryStorage({
      [NOTIFICATION_PREFS_STORAGE_KEY]: JSON.stringify({
        preferences: {
          enabled: true,
          topics: { episodes: true, news: true, live: true },
          schoolSlugs: [],
        },
        registeredToken: 'old-token',
      }),
    });
    const { adapter, emitResponse } = createMockAdapter({
      getPermissionStatus: jest.fn().mockResolvedValue('granted'),
      getNativePushToken: jest
        .fn()
        .mockResolvedValue({ platform: 'ios', token: 'apns-token-999' }),
    });
    const fetchMock = jest.fn(async () => ({ ok: true, status: 200 })) as unknown as typeof fetch;

    const service = new NotificationService({
      adapter,
      storage,
      fetchImpl: fetchMock,
      pushServiceUrl: 'https://api.webe.radio/push',
    });

    await service.syncRegistrationIfEnabled();
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.webe.radio/push/v1/devices',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"token":"apns-token-999"'),
      }),
    );
    expect(service.getSnapshot().registeredToken).toBe('apns-token-999');

    const targets: unknown[] = [];
    const unsub = service.subscribeResponses((t) => targets.push(t));
    emitResponse({ type: 'episode', slug: 'ep-42' });
    emitResponse({ type: 'invalid' });
    expect(targets).toEqual([{ type: 'episode', slug: 'ep-42' }]);
    unsub();
  });
});
