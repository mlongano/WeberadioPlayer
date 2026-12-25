import React, { useCallback } from 'react';
import Feather from '@expo/vector-icons/Feather';
import { BottomTabBar, BottomTabBarProps, Tabs } from 'expo-router/js-tabs';
import { View, type ColorValue } from 'react-native';
import { useTheme } from 'react-native-paper';

import MiniPlayer from '@/src/components/MiniPlayer';
import SeasonalScreen from '@/src/components/SeasonalScreen';
import { useClientOnlyValue } from '@/src/components/useClientOnlyValue';

function tabIcon(name: React.ComponentProps<typeof Feather>['name']) {
  return ({ color }: { color: ColorValue | number | null | undefined }) => (
    <Feather name={name} size={24} color={typeof color === 'string' ? color : undefined} />
  );
}

export default function TabLayout() {
  const theme = useTheme();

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
      screenLayout={({ children }) => <SeasonalScreen>{children}</SeasonalScreen>}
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
          headerShown: false,
          tabBarIcon: ({ focused }) => (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
              {[6, 16, 24, 16, 6].map((height, index) => (
                <View
                  key={index}
                  style={{
                    width: 2,
                    height,
                    borderRadius: 1,
                    backgroundColor: focused ? theme.colors.primary : theme.colors.onSurfaceVariant,
                  }}
                />
              ))}
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="ascolta"
        options={{
          title: 'Ascolta',
          headerShown: false,
          tabBarIcon: tabIcon('headphones'),
        }}
      />
      <Tabs.Screen
        name="podcasts"
        options={{
          title: 'Novità',
          tabBarIcon: tabIcon('mic'),
        }}
      />
      <Tabs.Screen
        name="explore"
        options={{
          title: 'Ricerca',
          tabBarIcon: tabIcon('search'),
        }}
      />
      <Tabs.Screen
        name="news"
        options={{
          title: 'Notizie',
          tabBarIcon: tabIcon('file-text'),
        }}
      />
    </Tabs>
  );
}
