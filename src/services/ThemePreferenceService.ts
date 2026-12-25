import { getDefaultStorage, type KeyValueStorage } from './EpisodeStorageService';

export const THEME_STORAGE_KEY = '@weberadio/theme:v1';

export class ThemePreferenceService {
  /** Null until the user chooses a theme. */
  private themeId: string | null = null;
  private changed = false;
  private listeners = new Set<() => void>();

  constructor(private readonly storage: KeyValueStorage | null = getDefaultStorage()) {}

  /** Never rejects: without a readable preference the app uses its default theme. */
  async hydrate(): Promise<void> {
    try {
      const stored = await this.storage?.getItem(THEME_STORAGE_KEY);
      // A choice made while reading wins over the stored one.
      if (stored && !this.changed) this.apply(stored);
    } catch (err) {
      if (__DEV__) console.error('Error reading theme preference:', err);
    }
  }

  async setTheme(themeId: string): Promise<void> {
    this.changed = true;
    this.apply(themeId);
    try {
      await this.storage?.setItem(THEME_STORAGE_KEY, themeId);
    } catch (err) {
      if (__DEV__) console.error('Error saving theme preference:', err);
    }
  }

  getSnapshot = (): string | null => this.themeId;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private apply(themeId: string): void {
    if (themeId === this.themeId) return;
    this.themeId = themeId;
    this.listeners.forEach((listener) => listener());
  }
}

export const themePreferenceService = new ThemePreferenceService();
