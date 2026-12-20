import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';

interface Props {
  title: string;
  artist: string;
  album: string;
  year: string;
  live: boolean;
  /** Overrides the eyebrow above the title. */
  label?: string;
}

export default function TrackDetails({ title, artist, album, year, live, label }: Props) {
  const { colors, dark } = useTheme();
  const credits = [album, year].filter(Boolean).join(' · ');
  return (
    <View style={styles.details}>
      <Text style={[styles.label, { color: live ? (dark ? '#ff98ac' : '#ae2146') : colors.primary }]}>
        {label ?? (live ? '●  In onda ora' : 'Podcast')}
      </Text>
      <Text style={[styles.title, title.length > 48 && styles.longTitle]}>{title}</Text>
      {artist ? <Text style={styles.artist}>{artist}</Text> : null}
      {credits ? <Text style={[styles.credits, { color: colors.onSurfaceVariant }]}>{credits}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  details: { flex: 1 },
  label: { fontSize: 13, fontWeight: '700' },
  title: { marginVertical: 4, fontSize: 26, letterSpacing: -0.8, fontWeight: '800' },
  longTitle: { fontSize: 21, letterSpacing: -0.5 },
  artist: { fontSize: 16 },
  credits: { fontSize: 14, marginTop: 2 },
});
