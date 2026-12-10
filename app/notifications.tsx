import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import {
  Button,
  Card,
  Chip,
  Divider,
  Switch,
  Text,
  useTheme,
} from 'react-native-paper';
import * as Linking from 'expo-linking';
import { schoolsFetchAllBasic } from '../src/api/fetch';
import { SchoolQuery } from '../src/api/types';
import { useNotificationPreferences } from '../src/hooks/useNotificationPreferences';

export default function NotificationsScreen() {
  const theme = useTheme();
  const [schools, setSchools] = useState<SchoolQuery[]>([]);
  const {
    preferences,
    permissionStatus,
    syncing,
    lastError,
    toggleEnabled,
    toggleTopic,
    toggleSchool,
    selectAllSchools,
  } = useNotificationPreferences();

  useEffect(() => {
    let mounted = true;
    schoolsFetchAllBasic()
      .then((list) => {
        if (mounted && Array.isArray(list)) {
          setSchools(list);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          flex: 1,
          backgroundColor: theme.colors.background,
        },
        content: {
          padding: 16,
          paddingBottom: 32,
          gap: 14,
        },
        introCard: {
          backgroundColor: theme.colors.secondaryContainer,
        },
        introTitle: {
          fontWeight: '700',
          color: theme.colors.onSecondaryContainer,
          marginBottom: 4,
        },
        introBody: {
          color: theme.colors.onSecondaryContainer,
          opacity: 0.9,
        },
        noticeCard: {
          backgroundColor: theme.colors.surfaceVariant,
        },
        noticeText: {
          color: theme.colors.onSurfaceVariant,
          marginBottom: 8,
        },
        switchRow: {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingVertical: 6,
          gap: 12,
        },
        switchTextWrap: {
          flex: 1,
        },
        switchTitle: {
          fontWeight: '600',
        },
        switchSub: {
          color: theme.colors.onSurfaceVariant,
          marginTop: 2,
        },
        sectionHeader: {
          fontWeight: '700',
          marginBottom: 8,
        },
        chipsWrap: {
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 8,
          marginTop: 8,
        },
        errorText: {
          color: theme.colors.error,
        },
      }),
    [theme],
  );

  const masterDisabled = syncing || permissionStatus === 'unsupported';
  const topicsDisabled = !preferences.enabled || syncing;
  const schoolsDisabled =
    !preferences.enabled || !preferences.topics.episodes || syncing;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Card style={styles.introCard} mode="contained">
        <Card.Content>
          <Text variant="titleMedium" style={styles.introTitle}>
            Avvisi su misura, senza account
          </Text>
          <Text variant="bodyMedium" style={styles.introBody}>
            Nessun account richiesto: il dispositivo riceve solo gli avvisi che
            scegli qui, disattivabili in ogni momento.
          </Text>
        </Card.Content>
      </Card>

      {permissionStatus === 'unsupported' ? (
        <Card style={styles.noticeCard} mode="contained">
          <Card.Content>
            <Text variant="bodyMedium" style={styles.noticeText}>
              Le notifiche push sono disponibili sull'app mobile iOS e Android.
            </Text>
          </Card.Content>
        </Card>
      ) : null}

      {permissionStatus === 'denied' ? (
        <Card style={styles.noticeCard} mode="contained">
          <Card.Content>
            <Text variant="bodyMedium" style={styles.noticeText}>
              Il permesso notifiche è disattivato nelle impostazioni del
              dispositivo. Abilitalo per ricevere gli aggiornamenti di WeBe Radio.
            </Text>
            <Button
              mode="outlined"
              icon="cog-outline"
              onPress={() => {
                void Linking.openSettings();
              }}
              accessibilityLabel="Apri impostazioni notifiche del dispositivo"
            >
              Apri impostazioni
            </Button>
          </Card.Content>
        </Card>
      ) : null}

      <Card mode="outlined">
        <Card.Content>
          <View style={styles.switchRow}>
            <View style={styles.switchTextWrap}>
              <Text variant="titleMedium" style={styles.switchTitle}>
                Attiva notifiche
              </Text>
              <Text variant="bodySmall" style={styles.switchSub}>
                {preferences.enabled
                  ? 'Notifiche attive su questo dispositivo'
                  : 'Tocca per ricevere gli aggiornamenti di WeBe Radio'}
              </Text>
            </View>
            <Switch
              value={preferences.enabled}
              disabled={masterDisabled}
              onValueChange={() => {
                void toggleEnabled();
              }}
              accessibilityLabel="Attiva notifiche"
            />
          </View>
        </Card.Content>
      </Card>

      {lastError ? (
        <Text variant="bodySmall" style={styles.errorText}>
          {lastError}
        </Text>
      ) : null}

      <Card
        mode="outlined"
        style={!preferences.enabled ? { opacity: 0.6 } : undefined}
      >
        <Card.Content>
          <Text variant="titleMedium" style={styles.sectionHeader}>
            Cosa vuoi ricevere
          </Text>

          <View style={styles.switchRow}>
            <View style={styles.switchTextWrap}>
              <Text variant="bodyLarge" style={styles.switchTitle}>
                Nuovi episodi podcast
              </Text>
              <Text variant="bodySmall" style={styles.switchSub}>
                Quando una redazione pubblica una nuova puntata
              </Text>
            </View>
            <Switch
              value={preferences.topics.episodes}
              disabled={topicsDisabled}
              onValueChange={() => {
                void toggleTopic('episodes');
              }}
              accessibilityLabel="Notifiche nuovi episodi podcast"
            />
          </View>

          <Divider />

          <View style={styles.switchRow}>
            <View style={styles.switchTextWrap}>
              <Text variant="bodyLarge" style={styles.switchTitle}>
                Notizie e contest
              </Text>
              <Text variant="bodySmall" style={styles.switchSub}>
                Eventi, contest e novità dalla rete WeBe Radio
              </Text>
            </View>
            <Switch
              value={preferences.topics.news}
              disabled={topicsDisabled}
              onValueChange={() => {
                void toggleTopic('news');
              }}
              accessibilityLabel="Notifiche notizie e contest"
            />
          </View>

          <Divider />

          <View style={styles.switchRow}>
            <View style={styles.switchTextWrap}>
              <Text variant="bodyLarge" style={styles.switchTitle}>
                Dirette speciali
              </Text>
              <Text variant="bodySmall" style={styles.switchSub}>
                Avvisi quando parte una trasmissione in diretta
              </Text>
            </View>
            <Switch
              value={preferences.topics.live}
              disabled={topicsDisabled}
              onValueChange={() => {
                void toggleTopic('live');
              }}
              accessibilityLabel="Notifiche dirette speciali"
            />
          </View>
        </Card.Content>
      </Card>

      <Card
        mode="outlined"
        style={schoolsDisabled ? { opacity: 0.6 } : undefined}
      >
        <Card.Content>
          <Text variant="titleMedium" style={styles.sectionHeader}>
            Scuole da seguire
          </Text>
          <Text variant="bodySmall" style={styles.switchSub}>
            Scegli una o più scuole per i nuovi episodi, oppure lascia "Tutte le
            scuole".
          </Text>
          <View style={styles.chipsWrap}>
            <Chip
              selected={preferences.schoolSlugs.length === 0}
              disabled={schoolsDisabled}
              onPress={() => {
                void selectAllSchools();
              }}
              compact
              accessibilityLabel="Segui tutte le scuole"
            >
              Tutte le scuole
            </Chip>
            {schools.map((school) => {
              const slug = school.slug.toLowerCase();
              const isSelected = preferences.schoolSlugs.includes(slug);
              return (
                <Chip
                  key={school.slug}
                  selected={isSelected}
                  disabled={schoolsDisabled}
                  onPress={() => {
                    void toggleSchool(slug);
                  }}
                  compact
                  accessibilityLabel={`Segui ${school.short_name || school.name}`}
                >
                  {school.short_name || school.name}
                </Chip>
              );
            })}
          </View>
        </Card.Content>
      </Card>
    </ScrollView>
  );
}
