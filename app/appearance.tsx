import React from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { Text } from 'react-native-paper';

import { useThemePreference } from '../src/hooks/useThemePreference';
import { themePreferenceService } from '../src/services/ThemePreferenceService';
import { getAvailableThemes, useAppTheme } from '../src/theme/themes';

export default function AppearanceScreen() {
  const { colors } = useAppTheme();
  const current = useThemePreference();

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
      <Text variant="titleMedium" style={styles.title} accessibilityRole="header">Tema dell'app</Text>
      <View accessibilityRole="radiogroup" style={styles.list}>
        {getAvailableThemes().map((option) => {
          const selected = option.id === current.id;
          return (
            <Pressable
              key={option.id}
              onPress={() => { void themePreferenceService.setTheme(option.id); }}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={`${option.label}. ${option.description}`}
              style={({ pressed }) => [styles.option, {
                borderColor: selected ? colors.primary : colors.outlineVariant,
                backgroundColor: selected ? colors.accentSurface : colors.surface,
                opacity: pressed ? 0.7 : 1,
              }]}
            >
              <MaterialCommunityIcons
                name={option.icon as React.ComponentProps<typeof MaterialCommunityIcons>['name']}
                size={26}
                color={selected ? colors.primary : colors.onSurfaceVariant}
              />
              <View style={styles.text}>
                <Text variant="bodyLarge" style={styles.label}>{option.label}</Text>
                <Text variant="bodySmall" style={{ color: selected ? colors.onSurface : colors.onSurfaceVariant }}>
                  {option.description}
                </Text>
              </View>
              {selected ? <MaterialCommunityIcons name="check" size={24} color={colors.primary} /> : null}
            </Pressable>
          );
        })}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 32, width: '100%', maxWidth: 560, alignSelf: 'center' },
  title: { fontWeight: '700', marginBottom: 12 },
  list: { gap: 10 },
  option: {
    flexDirection: 'row', alignItems: 'center', gap: 14,
    minHeight: 68, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, borderWidth: 1,
  },
  text: { flex: 1 },
  label: { fontWeight: '600' },
});
