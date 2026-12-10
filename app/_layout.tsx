import FontAwesome from '@expo/vector-icons/FontAwesome';
import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native';
import { useFonts } from 'expo-font';
import { Stack, useRouter } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';

import { useColorScheme } from 'react-native';
import React, { useEffect } from 'react';
import { Provider as PaperProvider } from 'react-native-paper';
import { MD3DarkTheme, MD3LightTheme } from 'react-native-paper';
import { episodeFetchFirst, flattenEpisode } from '../src/api/fetch';
import { audioManager } from '../src/services/AudioManager';
import { episodeStorageService } from '../src/services/EpisodeStorageService';
import { notificationService } from '../src/services/NotificationService';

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
  const [loaded, error] = useFonts({
    ...FontAwesome.font,
  });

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
    return notificationService.subscribeResponses((target) => {
      if (target.type === 'live') {
        router.navigate('/(tabs)');
        return;
      }
      if (target.type === 'news') {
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
  }, [router]);

  // Expo Router uses Error Boundaries to catch errors in the navigation tree.
  useEffect(() => {
    if (error) throw error;
  }, [error]);

  useEffect(() => {
    if (loaded) {
      SplashScreen.hideAsync();
      //      SplashScreenExpo.hideAsync();
    }
  }, [loaded]);

  if (!loaded) {
    return null;
  }

  return <RootLayoutNav />;
}

function RootLayoutNav() {
  const colorScheme = useColorScheme();
  if (__DEV__) console.log('colorScheme: ', colorScheme);
  const isDarkMode = colorScheme === 'dark';
  const theme = isDarkMode ? MD3DarkTheme : MD3LightTheme;
  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <PaperProvider theme={theme}>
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
            name="episode"
            options={{ title: 'Episodio', presentation: 'modal' }}
          />
          <Stack.Screen name="+not-found" options={{ title: 'Not Found' }} />
        </Stack>
      </PaperProvider>
    </ThemeProvider>
  );
}
