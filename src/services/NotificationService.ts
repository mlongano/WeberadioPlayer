import { Platform } from 'react-native';
import { Config } from '../utils/config';
import { getDefaultStorage, KeyValueStorage } from './EpisodeStorageService';

export const NOTIFICATION_PREFS_STORAGE_KEY = '@weberadio/notification-prefs:v1';

export type NotificationTopicKey = 'episodes' | 'news' | 'live';

export interface NotificationTopics {
  episodes: boolean;
  news: boolean;
  live: boolean;
}

export interface NotificationPreferences {
  enabled: boolean;
  topics: NotificationTopics;
  schoolSlugs: string[];
}

export type NotificationPermissionState =
  | 'undetermined'
  | 'granted'
  | 'denied'
  | 'unsupported';

export interface NotificationSnapshot {
  hydrated: boolean;
  preferences: NotificationPreferences;
  permissionStatus: NotificationPermissionState;
  syncing: boolean;
  lastError: string | null;
  registeredToken: string | null;
}

export type NotificationTapTarget =
  | { type: 'episode'; slug: string }
  | { type: 'news'; slug?: string }
  | { type: 'live' };

export interface NativeNotificationAdapter {
  isSupported(): boolean;
  configureForegroundAndChannel(): Promise<void>;
  getPermissionStatus(): Promise<'undetermined' | 'granted' | 'denied'>;
  requestPermission(): Promise<'undetermined' | 'granted' | 'denied'>;
  getNativePushToken(): Promise<{ platform: 'android' | 'ios'; token: string }>;
  subscribeResponses(onData: (data: unknown) => void): () => void;
}

export interface NotificationServiceOptions {
  adapter?: NativeNotificationAdapter;
  storage?: KeyValueStorage | null;
  fetchImpl?: typeof globalThis.fetch;
  pushServiceUrl?: string;
}

const DEFAULT_PREFERENCES: NotificationPreferences = {
  enabled: false,
  topics: {
    episodes: true,
    news: true,
    live: true,
  },
  schoolSlugs: [],
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeSchoolSlugs(slugs: unknown): string[] {
  if (!Array.isArray(slugs)) return [];
  const seen = new Set<string>();
  for (const item of slugs) {
    if (typeof item !== 'string') continue;
    const normalized = item.trim().toLowerCase();
    if (normalized) seen.add(normalized);
  }
  return Array.from(seen);
}

function normalizePreferences(raw: unknown): NotificationPreferences {
  if (!isPlainRecord(raw)) {
    return {
      enabled: false,
      topics: { ...DEFAULT_PREFERENCES.topics },
      schoolSlugs: [],
    };
  }
  const rawTopics = isPlainRecord(raw.topics) ? raw.topics : {};
  return {
    enabled: Boolean(raw.enabled),
    topics: {
      episodes: rawTopics.episodes !== false,
      news: rawTopics.news !== false,
      live: rawTopics.live !== false,
    },
    schoolSlugs: normalizeSchoolSlugs(raw.schoolSlugs),
  };
}

export function parseNotificationTarget(data: unknown): NotificationTapTarget | null {
  if (!isPlainRecord(data)) return null;
  const type = typeof data.type === 'string' ? data.type.trim().toLowerCase() : '';
  const slug = typeof data.slug === 'string' ? data.slug.trim() : '';

  if (type === 'episode' && slug) {
    return { type: 'episode', slug };
  }
  if (type === 'news') {
    return slug ? { type: 'news', slug } : { type: 'news' };
  }
  if (type === 'live') {
    return { type: 'live' };
  }
  return null;
}

/**
 * Extract the notification payload from an Expo NotificationResponse, falling back
 * to `trigger.payload` on iOS remote notifications when `content.data` omits custom keys.
 */
export function extractNotificationResponseData(response: unknown): unknown {
  if (!isPlainRecord(response)) return undefined;
  const notification = isPlainRecord(response.notification)
    ? response.notification
    : null;
  const request =
    notification && isPlainRecord(notification.request) ? notification.request : null;
  const content =
    request && isPlainRecord(request.content) ? request.content : null;
  const contentData = content?.data;
  if (parseNotificationTarget(contentData)) {
    return contentData;
  }

  const trigger = request && isPlainRecord(request.trigger) ? request.trigger : null;
  const triggerPayload = trigger?.payload;
  if (parseNotificationTarget(triggerPayload)) {
    return triggerPayload;
  }

  return contentData ?? triggerPayload;
}

function mapExpoPermissionStatus(
  settings: { status?: string; granted?: boolean; ios?: { status?: number } },
  provisionalStatusValue?: number,
): 'undetermined' | 'granted' | 'denied' {
  if (
    settings.granted ||
    (typeof provisionalStatusValue === 'number' &&
      settings.ios?.status === provisionalStatusValue)
  ) {
    return 'granted';
  }
  if (settings.status === 'denied') {
    return 'denied';
  }
  return 'undetermined';
}

function createDefaultNativeAdapter(): NativeNotificationAdapter {
  let handledInitialResponseId: string | null = null;
  let handlerConfigured = false;

  const loadModules = () => {
    const Notifications =
      require('expo-notifications') as typeof import('expo-notifications');
    const Device = require('expo-device') as typeof import('expo-device');
    return { Notifications, Device };
  };

  return {
    isSupported() {
      if (Platform.OS === 'web') return false;
      if (Platform.OS !== 'android' && Platform.OS !== 'ios') return false;
      try {
        const { Device } = loadModules();
        return Boolean(Device.isDevice);
      } catch {
        return false;
      }
    },

    async configureForegroundAndChannel() {
      if (Platform.OS === 'web') return;
      try {
        const { Notifications } = loadModules();
        if (!handlerConfigured) {
          Notifications.setNotificationHandler({
            handleNotification: async () => ({
              shouldShowBanner: true,
              shouldShowList: true,
              shouldPlaySound: true,
              shouldSetBadge: false,
            }),
          });
          handlerConfigured = true;
        }
        if (Platform.OS === 'android') {
          await Notifications.setNotificationChannelAsync('weberadio-default', {
            name: 'WeBe Radio',
            importance: Notifications.AndroidImportance.DEFAULT,
          });
        }
      } catch {
        // Non-fatal in environments without native notification modules.
      }
    },

    async getPermissionStatus() {
      const { Notifications } = loadModules();
      const settings = await Notifications.getPermissionsAsync();
      return mapExpoPermissionStatus(
        settings,
        Notifications.IosAuthorizationStatus?.PROVISIONAL,
      );
    },

    async requestPermission() {
      const { Notifications } = loadModules();
      const settings = await Notifications.requestPermissionsAsync({
        ios: {
          allowAlert: true,
          allowBadge: false,
          allowSound: true,
        },
      });
      return mapExpoPermissionStatus(
        settings,
        Notifications.IosAuthorizationStatus?.PROVISIONAL,
      );
    },

    async getNativePushToken() {
      const { Notifications } = loadModules();
      const result = await Notifications.getDevicePushTokenAsync();
      const token =
        typeof result?.data === 'string'
          ? result.data.trim()
          : JSON.stringify(result?.data ?? '');
      if (!token) {
        throw new Error('Empty native push token');
      }
      return {
        platform: Platform.OS === 'ios' ? 'ios' : 'android',
        token,
      };
    },

    subscribeResponses(onData) {
      if (Platform.OS === 'web') {
        return () => {};
      }
      try {
        const { Notifications } = loadModules();
        const subscription = Notifications.addNotificationResponseReceivedListener(
          (response) => {
            onData(extractNotificationResponseData(response));
          },
        );

        Notifications.getLastNotificationResponseAsync()
          .then((response) => {
            const id = response?.notification?.request?.identifier;
            if (id && id !== handledInitialResponseId) {
              handledInitialResponseId = id;
              onData(extractNotificationResponseData(response));
            }
          })
          .catch(() => {});

        return () => {
          subscription.remove();
        };
      } catch {
        return () => {};
      }
    },
  };
}

export class NotificationService {
  private adapter: NativeNotificationAdapter;
  private storageOverride: KeyValueStorage | null | undefined;
  private fetchOverride?: typeof globalThis.fetch;
  private pushServiceUrl: string;
  private listeners = new Set<() => void>();
  private hydratePromise: Promise<void> | null = null;
  private snapshot: NotificationSnapshot = {
    hydrated: false,
    preferences: {
      enabled: false,
      topics: { ...DEFAULT_PREFERENCES.topics },
      schoolSlugs: [],
    },
    permissionStatus: 'undetermined',
    syncing: false,
    lastError: null,
    registeredToken: null,
  };

  constructor(options: NotificationServiceOptions = {}) {
    this.adapter = options.adapter ?? createDefaultNativeAdapter();
    this.storageOverride = options.storage;
    this.fetchOverride = options.fetchImpl;
    this.pushServiceUrl = (
      options.pushServiceUrl ?? Config.PUSH_SERVICE_URL
    ).replace(/\/+$/, '');
  }

  private getStorage(): KeyValueStorage | null {
    return this.storageOverride !== undefined
      ? this.storageOverride
      : getDefaultStorage();
  }

  private getFetch(): typeof globalThis.fetch {
    return this.fetchOverride ?? globalThis.fetch;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): NotificationSnapshot => {
    return this.snapshot;
  };

  private emitChange(): void {
    this.listeners.forEach((listener) => listener());
  }

  private updateSnapshot(partial: Partial<NotificationSnapshot>): void {
    this.snapshot = {
      ...this.snapshot,
      ...partial,
    };
    this.emitChange();
  }

  private async persistState(
    preferences: NotificationPreferences,
    registeredToken: string | null,
  ): Promise<void> {
    const storage = this.getStorage();
    if (!storage) return;
    try {
      await storage.setItem(
        NOTIFICATION_PREFS_STORAGE_KEY,
        JSON.stringify({ preferences, registeredToken }),
      );
    } catch {
      // Persistence errors must never crash UI.
    }
  }

  async configureForegroundAndChannel(): Promise<void> {
    await this.adapter.configureForegroundAndChannel();
  }

  hydrate(): Promise<void> {
    if (!this.hydratePromise) {
      this.hydratePromise = this.performHydrate();
    }
    return this.hydratePromise;
  }

  private async performHydrate(): Promise<void> {
    let loadedPrefs = this.snapshot.preferences;
    let loadedToken = this.snapshot.registeredToken;

    const storage = this.getStorage();
    if (storage) {
      try {
        const raw = await storage.getItem(NOTIFICATION_PREFS_STORAGE_KEY);
        if (raw) {
          const parsed: unknown = JSON.parse(raw);
          if (isPlainRecord(parsed)) {
            if ('preferences' in parsed) {
              loadedPrefs = normalizePreferences(parsed.preferences);
              loadedToken =
                typeof parsed.registeredToken === 'string' &&
                parsed.registeredToken.trim()
                  ? parsed.registeredToken.trim()
                  : null;
            } else {
              loadedPrefs = normalizePreferences(parsed);
            }
          }
        }
      } catch {
        // Ignore corrupt stored JSON and use defaults.
      }
    }

    let permissionStatus: NotificationPermissionState = 'unsupported';
    if (this.adapter.isSupported()) {
      try {
        permissionStatus = await this.adapter.getPermissionStatus();
      } catch {
        permissionStatus = 'undetermined';
      }
    }

    this.updateSnapshot({
      hydrated: true,
      preferences: loadedPrefs,
      registeredToken: loadedToken,
      permissionStatus,
    });
  }

  private async registerDeviceOnBackend(
    token: string,
    platform: 'android' | 'ios',
    preferences: NotificationPreferences,
  ): Promise<void> {
    const fetchFn = this.getFetch();
    const response = await fetchFn(`${this.pushServiceUrl}/v1/devices`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token,
        platform,
        enabled: true,
        topics: preferences.topics,
        schoolSlugs: preferences.schoolSlugs,
      }),
    });
    if (!response.ok) {
      throw new Error(`Push registration failed with HTTP ${response.status}`);
    }
  }

  private async unregisterDeviceOnBackend(token: string): Promise<void> {
    const fetchFn = this.getFetch();
    const response = await fetchFn(`${this.pushServiceUrl}/v1/devices`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    if (!response.ok) {
      throw new Error(`Push unregistration failed with HTTP ${response.status}`);
    }
  }

  async enableNotifications(): Promise<boolean> {
    await this.hydrate();

    if (!this.adapter.isSupported()) {
      this.updateSnapshot({
        permissionStatus: 'unsupported',
        lastError: 'Le notifiche push sono disponibili sull’app mobile iOS e Android.',
      });
      return false;
    }

    let perm = await this.adapter.getPermissionStatus();
    if (perm !== 'granted') {
      perm = await this.adapter.requestPermission();
    }

    if (perm !== 'granted') {
      const nextPrefs: NotificationPreferences = {
        ...this.snapshot.preferences,
        enabled: false,
      };
      this.updateSnapshot({
        permissionStatus: perm,
        preferences: nextPrefs,
        lastError: 'Permesso notifiche non concesso.',
      });
      await this.persistState(nextPrefs, this.snapshot.registeredToken);
      return false;
    }

    this.updateSnapshot({
      permissionStatus: 'granted',
      syncing: true,
      lastError: null,
    });

    try {
      const { platform, token } = await this.adapter.getNativePushToken();
      const nextPrefs: NotificationPreferences = {
        ...this.snapshot.preferences,
        enabled: true,
      };
      await this.registerDeviceOnBackend(token, platform, nextPrefs);
      this.updateSnapshot({
        preferences: nextPrefs,
        registeredToken: token,
        syncing: false,
        lastError: null,
      });
      await this.persistState(nextPrefs, token);
      return true;
    } catch {
      this.updateSnapshot({
        syncing: false,
        lastError: 'Impossibile attivare le notifiche al momento. Riprova più tardi.',
      });
      return false;
    }
  }

  async updatePreferences(
    patch: Partial<Pick<NotificationPreferences, 'topics' | 'schoolSlugs'>>,
  ): Promise<boolean> {
    await this.hydrate();

    const current = this.snapshot.preferences;
    const nextPrefs: NotificationPreferences = {
      enabled: current.enabled,
      topics: {
        ...current.topics,
        ...(patch.topics ?? {}),
      },
      schoolSlugs:
        patch.schoolSlugs !== undefined
          ? normalizeSchoolSlugs(patch.schoolSlugs)
          : current.schoolSlugs,
    };

    this.updateSnapshot({
      preferences: nextPrefs,
      syncing: nextPrefs.enabled,
      lastError: null,
    });
    await this.persistState(nextPrefs, this.snapshot.registeredToken);

    if (!nextPrefs.enabled) {
      return true;
    }

    try {
      const { platform, token } = await this.adapter.getNativePushToken();
      await this.registerDeviceOnBackend(token, platform, nextPrefs);
      this.updateSnapshot({
        registeredToken: token,
        syncing: false,
        lastError: null,
      });
      await this.persistState(nextPrefs, token);
      return true;
    } catch {
      this.updateSnapshot({
        syncing: false,
        lastError: 'Preferenze salvate in locale, sincronizzazione server non riuscita.',
      });
      return false;
    }
  }

  async disableNotifications(): Promise<void> {
    await this.hydrate();

    const existingToken = this.snapshot.registeredToken;
    this.updateSnapshot({ syncing: Boolean(existingToken), lastError: null });

    if (existingToken) {
      try {
        await this.unregisterDeviceOnBackend(existingToken);
      } catch {
        // Always let user disable notifications locally even if offline.
      }
    }

    const nextPrefs: NotificationPreferences = {
      ...this.snapshot.preferences,
      enabled: false,
    };
    this.updateSnapshot({
      preferences: nextPrefs,
      registeredToken: null,
      syncing: false,
      lastError: null,
    });
    await this.persistState(nextPrefs, null);
  }

  async syncRegistrationIfEnabled(): Promise<void> {
    await this.hydrate();

    if (
      !this.adapter.isSupported() ||
      !this.snapshot.preferences.enabled ||
      this.snapshot.permissionStatus !== 'granted'
    ) {
      return;
    }

    try {
      const { platform, token } = await this.adapter.getNativePushToken();
      await this.registerDeviceOnBackend(
        token,
        platform,
        this.snapshot.preferences,
      );
      if (token !== this.snapshot.registeredToken) {
        this.updateSnapshot({ registeredToken: token });
        await this.persistState(this.snapshot.preferences, token);
      }
    } catch {
      // Silent best-effort refresh on startup.
    }
  }

  subscribeResponses(onTarget: (target: NotificationTapTarget) => void): () => void {
    return this.adapter.subscribeResponses((data) => {
      const target = parseNotificationTarget(data);
      if (target) {
        onTarget(target);
      }
    });
  }
}

export const notificationService = new NotificationService();
