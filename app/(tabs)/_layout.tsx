import React, { useCallback } from 'react';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import { Link } from 'expo-router';
import { BottomTabBar, BottomTabBarProps, Tabs } from 'expo-router/js-tabs';
import { Pressable, View, type ColorValue } from 'react-native';
import { useTheme } from 'react-native-paper';

import MiniPlayer from '@/src/components/MiniPlayer';
import { useClientOnlyValue } from '@/src/components/useClientOnlyValue';
import { useNotificationPreferences } from '@/src/hooks/useNotificationPreferences';

// You can explore the built-in icon families and icons on the web at https://icons.expo.fyi/
function TabBarIcon(props: {
  name: React.ComponentProps<typeof FontAwesome>['name'];
  color: ColorValue | null | undefined;
}) {
  const iconColor =
    props.color == null || typeof props.color === 'number'
      ? undefined
      : props.color;
  return (
    <FontAwesome
      size={28}
      style={{ marginBottom: -3 }}
      name={props.name}
      color={iconColor}
    />
  );
}

export default function TabLayout() {
  const theme = useTheme();
  const { preferences: notificationPrefs } = useNotificationPreferences();
  const renderTabBar = useCallback(
    (props: BottomTabBarProps) => (
      <View>
        <MiniPlayer currentRouteName={props.state.routes[props.state.index]?.name} />
        <BottomTabBar {...props} />
      </View>
    ),
    [],
  );

  return (
    <Tabs
      tabBar={renderTabBar}
      screenOptions={{
        tabBarActiveTintColor: theme.colors.primary,
        tabBarInactiveTintColor: theme.colors.onSurfaceVariant,
        // Disable the static render of the header on web
        // to prevent a hydration error in React Navigation v6.
        headerShown: useClientOnlyValue(false, true),
        headerStyle: {
          backgroundColor: theme.colors.surface,
          borderBottomColor: theme.colors.outlineVariant,
        },
        headerTintColor: theme.colors.onSurface,
        tabBarStyle: {
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.outlineVariant,
        },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Player',
          tabBarIcon: ({ color }) => (
            <TabBarIcon name="play-circle" color={color} />
          ),
          headerRight: () => (
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Link href="/notifications" asChild>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Impostazioni notifiche"
                >
                  {({ pressed }) => (
                    <FontAwesome
                      name={notificationPrefs.enabled ? 'bell' : 'bell-o'}
                      size={22}
                      color={theme.colors.primary}
                      style={{ marginRight: 16, opacity: pressed ? 0.5 : 1 }}
                    />
                  )}
                </Pressable>
              </Link>
              <Link href="/about" asChild>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Informazioni sull'app"
                >
                  {({ pressed }) => (
                    <FontAwesome
                      name="info-circle"
                      size={25}
                      color={theme.colors.primary}
                      style={{ marginRight: 15, opacity: pressed ? 0.5 : 1 }}
                    />
                  )}
                </Pressable>
              </Link>
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="ascolta"
        options={{
          title: 'Ascolta',
          tabBarIcon: ({ color }) => (
            <TabBarIcon name="headphones" color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="podcasts"
        options={{
          title: 'Novità',
          tabBarIcon: ({ color }) => <TabBarIcon name="podcast" color={color} />,
        }}
      />
      <Tabs.Screen
        name="explore"
        options={{
          title: 'Ricerca',
          tabBarIcon: ({ color }) => <TabBarIcon name="search" color={color} />,
        }}
      />
      <Tabs.Screen
        name="news"
        options={{
          title: 'Notizie',
          tabBarIcon: ({ color }) => (
            <TabBarIcon name="newspaper-o" color={color} />
          ),
        }}
      />
    </Tabs>
  );
}
