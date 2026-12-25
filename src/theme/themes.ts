import { MD3DarkTheme, MD3LightTheme, useTheme, type MD3Theme } from 'react-native-paper';

export type AppTheme = MD3Theme & {
  colors: MD3Theme['colors'] & {
    /** Tinted background of highlighted cards and round action buttons. */
    accentSurface: string;
  };
  /** Decoration drawn behind the player. */
  decoration?: 'snow';
};

const light: AppTheme = {
  ...MD3LightTheme,
  colors: { ...MD3LightTheme.colors, accentSurface: '#eee7fa' },
};

const dark: AppTheme = {
  ...MD3DarkTheme,
  colors: { ...MD3DarkTheme.colors, accentSurface: '#32293f' },
};

const christmas: AppTheme = {
  ...MD3DarkTheme,
  decoration: 'snow',
  colors: {
    ...MD3DarkTheme.colors,
    primary: '#f2c35b',
    onPrimary: '#3d2b00',
    primaryContainer: '#5a4300',
    onPrimaryContainer: '#ffe2a0',
    secondary: '#ffb3ac',
    onSecondary: '#5f1414',
    secondaryContainer: '#7d1f25',
    onSecondaryContainer: '#ffe4e1',
    tertiary: '#a8d5b0',
    onTertiary: '#12381f',
    tertiaryContainer: '#2a4f36',
    onTertiaryContainer: '#c4f1cb',
    background: '#0f1f17',
    onBackground: '#f3efe4',
    surface: '#12261c',
    onSurface: '#f3efe4',
    surfaceVariant: '#27402f',
    onSurfaceVariant: '#c3d0c5',
    surfaceDisabled: 'rgba(243, 239, 228, 0.12)',
    onSurfaceDisabled: 'rgba(243, 239, 228, 0.38)',
    error: '#f2b8b5',
    outline: '#8a9a8d',
    outlineVariant: '#3b5243',
    inverseSurface: '#f3efe4',
    inverseOnSurface: '#1d2f25',
    inversePrimary: '#785900',
    elevation: {
      level0: 'transparent',
      level1: '#182e22',
      level2: '#1c3427',
      level3: '#203a2c',
      level4: '#223c2e',
      level5: '#254132',
    },
    accentSurface: '#6b1d23',
  },
};

export interface ThemeOption {
  id: string;
  label: string;
  description: string;
  icon: string;
  /** Missing for the option that follows the device. */
  theme?: AppTheme;
  /** Seasonal themes are offered, and applied, only while this returns true. */
  isAvailable?: (date: Date) => boolean;
  /** While available, used by everyone who has not chosen a theme. */
  isSeasonalDefault?: boolean;
}

/** From 1 December to 6 January. */
export function isChristmasSeason(date: Date): boolean {
  return date.getMonth() === 11 || (date.getMonth() === 0 && date.getDate() <= 6);
}

/** To add a theme, add an entry here: the picker and the app follow. */
export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: 'system',
    label: 'Automatico',
    description: 'Segue le impostazioni del dispositivo',
    icon: 'theme-light-dark',
  },
  { id: 'light', label: 'Chiaro', description: 'Sempre chiaro', icon: 'white-balance-sunny', theme: light },
  { id: 'dark', label: 'Scuro', description: 'Sempre scuro', icon: 'weather-night', theme: dark },
  {
    id: 'christmas',
    label: 'Natale',
    description: 'Verde, rosso e oro, con la neve. Fino al 6 gennaio',
    icon: 'pine-tree',
    theme: christmas,
    isAvailable: isChristmasSeason,
    isSeasonalDefault: true,
  },
];

export function getAvailableThemes(date = new Date()): ThemeOption[] {
  return THEME_OPTIONS.filter((option) => option.isAvailable?.(date) ?? true);
}

/**
 * The option in use. Without a choice (null) it is the seasonal theme, if there is one;
 * an unknown or out-of-season choice falls back to the device setting.
 */
export function resolveThemeOption(id: string | null, date = new Date()): ThemeOption {
  return (
    getAvailableThemes(date).find((option) =>
      id === null ? option.isSeasonalDefault : option.id === id,
    ) ?? THEME_OPTIONS[0]
  );
}

export function getSystemTheme(isDark: boolean): AppTheme {
  return isDark ? dark : light;
}

export const useAppTheme = () => useTheme<AppTheme>();
