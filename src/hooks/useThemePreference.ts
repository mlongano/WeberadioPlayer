import { useSyncExternalStore } from 'react';
import { themePreferenceService } from '../services/ThemePreferenceService';
import { resolveThemeOption, type ThemeOption } from '../theme/themes';

/** The theme option in use, already resolved for the season. */
export function useThemePreference(): ThemeOption {
  const id = useSyncExternalStore(
    themePreferenceService.subscribe,
    themePreferenceService.getSnapshot,
    themePreferenceService.getSnapshot,
  );
  return resolveThemeOption(id);
}
