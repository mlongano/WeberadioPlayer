import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';

import { Appearance, Platform, useColorScheme } from 'react-native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Provider as PaperProvider } from 'react-native-paper';
import { episodeFetchFirst, flattenEpisode } from '../src/api/fetch';
import { audioManager } from '../src/services/AudioManager';
import { episodeStorageService } from '../src/services/EpisodeStorageService';
import { icecastMetadataService } from '../src/services/IcecastMetadataService';
import { notificationService } from '../src/services/NotificationService';
import { themePreferenceService } from '../src/services/ThemePreferenceService';
import { useThemePreference } from '../src/hooks/useThemePreference';
import Intro from '../src/components/Intro';
import { getSystemTheme } from '../src/theme/themes';

export {
  // Catch any errors thrown by the Layout component.
  ErrorBoundary,
} from 'expo-router';

export const unstable_settings = {
  // Ensure that reloading on `/modal` keeps a back button present.
  initialRouteName: '(tabs)',
};

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const router = useRouter();
  const [fontsLoaded, error] = useFonts({
    ...FontAwesome.font,
  });
  const [themeReady, setThemeReady] = useState(false);
  // Keep the splash screen until the chosen theme is known, so the app never flashes another one.
  const loaded = fontsLoaded && themeReady;

  useEffect(() => {
    void themePreferenceService.hydrate().then(() => setThemeReady(true));
  }, []);

  useEffect(() => {
    audioManager.initialize().catch((err) => {
      if (__DEV__) console.error('Error initializing audio:', err);
    });
    episodeStorageService.hydrate().catch((err) => {
      if (__DEV__) console.error('Error hydrating episode storage:', err);
    });
    notificationService.configureForegroundAndChannel().catch((err) => {
      if (__DEV__) console.error('Error configuring notifications:', err);
    });
    notificationService
      .hydrate()
      .then(() => notificationService.syncRegistrationIfEnabled())
      .catch((err) => {
        if (__DEV__) console.error('Error initializing notifications:', err);
      });
  }, []);

  useEffect(() => {
    if (!loaded) return;
    return notificationService.subscribeResponses((target) => {
      if (target.type === 'live') {
        if (router.canDismiss()) {
          router.dismissAll();
        }
        router.navigate('/(tabs)');
        void audioManager.clearNonRadioSource();
        void icecastMetadataService.fetchNowPlaying().catch(() => {});
        return;
      }
      if (target.type === 'news') {
        if (target.slug) {
          router.push({
            pathname: '/article',
            params: { slug: target.slug },
          });
          return;
        }
        router.navigate('/(tabs)/news');
        return;
      }
      if (target.type === 'episode' && target.slug) {
        episodeFetchFirst(target.slug)
          .then((rawEpisode) => {
            if (!rawEpisode) {
              router.navigate('/(tabs)/podcasts');
              return;
            }
            const ep = flattenEpisode(rawEpisode);
            router.push({
              pathname: '/episode',
              params: {
                title: ep.title,
                description: ep.description ?? '',
                audioUrl: ep.audioUrl,
                imageUrl: ep.coverImageUrl,
                schools: ep.schools.map((s) => s.short_name).join(' '),
                podcastTitle: ep.podcast?.title || '',
                slug: ep.slug,
              },
            });
          })
          .catch(() => {
            router.navigate('/(tabs)/podcasts');
          });
      }
    });
  }, [loaded, router]);

  // Expo Router uses Error Boundaries to catch errors in the navigation tree.
  useEffect(() => {
    if (error) throw error;
  }, [error]);

  if (!loaded) {
    return null;
  }

  return <RootLayoutNav />;
}

const hideSystemSplash = () => {
  SplashScreen.hideAsync().catch(() => {});
};

function RootLayoutNav() {
  const [introDone, setIntroDone] = useState(false);
  const endIntro = useCallback(() => setIntroDone(true), []);
  const colorScheme = useColorScheme();
  const { theme: chosenTheme } = useThemePreference();
  const paperTheme = chosenTheme ?? getSystemTheme(colorScheme === 'dark');
  const isDarkMode = paperTheme.dark;
  const nativeScheme = !chosenTheme ? 'unspecified' : chosenTheme.dark ? 'dark' : 'light';

  // Keyboards, dialogs and other native views follow the app theme too.
  useEffect(() => {
    if (Platform.OS !== 'web') Appearance.setColorScheme(nativeScheme);
  }, [nativeScheme]);

  const navigationTheme = useMemo(() => {
    const baseTheme = isDarkMode ? DarkTheme : DefaultTheme;
    return {
      ...baseTheme,
      dark: isDarkMode,
      colors: {
        ...baseTheme.colors,
        primary: paperTheme.colors.primary,
        background: paperTheme.colors.background,
        card: paperTheme.colors.surface,
        text: paperTheme.colors.onSurface,
        border: paperTheme.colors.outlineVariant,
        notification: paperTheme.colors.error,
      },
    };
  }, [isDarkMode, paperTheme]);

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(paperTheme.colors.background).catch(() => {});
  }, [paperTheme.colors.background]);

  return (
    <ThemeProvider value={navigationTheme}>
      <PaperProvider theme={paperTheme}>
        <StatusBar style={isDarkMode ? 'light' : 'dark'} />
        <Stack>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen
            name="about"
            options={{ title: 'Informazioni', presentation: 'modal' }}
          />
          <Stack.Screen
            name="notifications"
            options={{ title: 'Notifiche', presentation: 'modal' }}
          />
          <Stack.Screen
            name="appearance"
            options={{ title: 'Aspetto', presentation: 'modal' }}
          />
          <Stack.Screen
            name="episode"
            options={{ title: 'Episodio', presentation: 'modal' }}
          />
          <Stack.Screen
            name="article"
            options={{ title: 'Articolo', presentation: 'modal' }}
          />
          <Stack.Screen name="+not-found" options={{ title: 'Not Found' }} />
        </Stack>
        {introDone ? null : <Intro onReady={hideSystemSplash} onEnd={endIntro} />}
      </PaperProvider>
    </ThemeProvider>
  );
}
