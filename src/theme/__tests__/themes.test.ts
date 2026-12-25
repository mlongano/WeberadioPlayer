import { ThemePreferenceService, THEME_STORAGE_KEY } from '../../services/ThemePreferenceService';
import { getAvailableThemes, isChristmasSeason, resolveThemeOption, THEME_OPTIONS } from '../themes';

const CHRISTMAS = new Date(2026, 11, 25);
const SUMMER = new Date(2027, 6, 1);

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('themes', () => {
  it('offers the Christmas theme from 1 December to 6 January only', () => {
    expect(isChristmasSeason(new Date(2026, 10, 30))).toBe(false);
    expect(isChristmasSeason(new Date(2026, 11, 1))).toBe(true);
    expect(isChristmasSeason(new Date(2027, 0, 6, 23, 59))).toBe(true);
    expect(isChristmasSeason(new Date(2027, 0, 7))).toBe(false);
    expect(getAvailableThemes(SUMMER).map((t) => t.id)).toEqual(['system', 'light', 'dark']);
  });

  it('follows the device for unknown and out-of-season choices', () => {
    expect(resolveThemeOption('christmas', CHRISTMAS).id).toBe('christmas');
    expect(resolveThemeOption('christmas', SUMMER).id).toBe('system');
    expect(resolveThemeOption('removed-theme', CHRISTMAS).id).toBe('system');
  });

  it('uses Christmas by default in season, without overriding a choice', () => {
    expect(resolveThemeOption(null, CHRISTMAS).id).toBe('christmas');
    expect(resolveThemeOption(null, SUMMER).id).toBe('system');
    expect(resolveThemeOption('system', CHRISTMAS).id).toBe('system');
    expect(resolveThemeOption('light', CHRISTMAS).id).toBe('light');
  });

  it('keeps Christmas text readable', () => {
    const { colors: c } = THEME_OPTIONS.find((t) => t.id === 'christmas')!.theme!;
    const pairs = [
      [c.onBackground, c.background], [c.onSurface, c.surface], [c.onSurfaceVariant, c.surfaceVariant],
      [c.onSurfaceVariant, c.background], [c.primary, c.background], [c.primary, c.surfaceVariant],
      [c.primary, c.accentSurface], [c.onSurface, c.accentSurface], [c.onPrimary, c.primary],
      [c.onPrimaryContainer, c.primaryContainer], [c.onSecondaryContainer, c.secondaryContainer],
      [c.onTertiaryContainer, c.tertiaryContainer], [c.error, c.background],
    ].map(([a, b]) => contrast(a, b));
    expect(Math.min(...pairs)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('ThemePreferenceService', () => {
  function memoryStorage(initial: Record<string, string> = {}) {
    const data = { ...initial };
    return {
      data,
      getItem: async (key: string) => data[key] ?? null,
      setItem: async (key: string, value: string) => { data[key] = value; },
    };
  }

  it('saves the choice and restores it at the next start', async () => {
    const storage = memoryStorage();
    await new ThemePreferenceService(storage).setTheme('dark');
    expect(storage.data[THEME_STORAGE_KEY]).toBe('dark');
    const next = new ThemePreferenceService(storage);
    const listener = jest.fn();
    next.subscribe(listener);
    expect(next.getSnapshot()).toBeNull();
    await next.hydrate();
    expect(next.getSnapshot()).toBe('dark');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not overwrite a choice made while the stored one is loading', async () => {
    const service = new ThemePreferenceService(memoryStorage({ [THEME_STORAGE_KEY]: 'dark' }));
    const hydrating = service.hydrate();
    await service.setTheme('light');
    await hydrating;
    expect(service.getSnapshot()).toBe('light');
  });

  it('starts without a choice when storage fails', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const service = new ThemePreferenceService({
      getItem: async () => { throw new Error('broken'); },
      setItem: async () => {},
    });
    await expect(service.hydrate()).resolves.toBeUndefined();
    expect(service.getSnapshot()).toBeNull();
    error.mockRestore();
  });
});
