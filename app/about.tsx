import React, { useEffect, useState, useMemo, useCallback } from 'react';
import {
  View,
  StyleSheet,
  Image,
  TouchableOpacity,
  ScrollView,
  Share,
  useWindowDimensions,
} from 'react-native';
import { Button, Card, Text, useTheme } from 'react-native-paper';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import Markdown from 'react-native-markdown-display';
import * as Linking from 'expo-linking';
import { useRouter } from 'expo-router';
import Constants from 'expo-constants';
import {
  fetchHeroConfig,
  fetchNetworkStats,
  resolveStrapiMediaUrl,
  schoolsFetchAllBasic,
  strapiFetch,
} from '../src/api/fetch';
import { NetworkStats, SchoolQuery } from '../src/api/types';

const DEFAULT_SUBTITLE =
  'La web radio delle scuole del Trentino: ogni istituto una redazione autonoma in un unico palinsesto.';
const DEFAULT_ABOUT =
  'WeBe Radio è la web radio costituita e gestita da una rete di scuole del Trentino.';

const isSupportedRasterUrl = (url?: string): url is string =>
  Boolean(url && !url.toLowerCase().split('?')[0].endsWith('.svg'));

interface SchoolTileProps {
  school: SchoolQuery;
  size: number;
  selected: boolean;
  onPress: (slug: string) => void;
}

const SchoolTile: React.FC<SchoolTileProps> = ({ school, size, selected, onPress }) => {
  const theme = useTheme();
  const [candidateIdx, setCandidateIdx] = useState(0);

  const candidates = useMemo(() => {
    const raw = [
      resolveStrapiMediaUrl(school.image?.url),
      `https://webe.radio/images/${school.slug}-Quadrato.jpg`,
      resolveStrapiMediaUrl(school.logo?.url),
    ];
    return Array.from(new Set(raw.filter(isSupportedRasterUrl)));
  }, [school.image?.url, school.logo?.url, school.slug]);

  useEffect(() => {
    setCandidateIdx(0);
  }, [candidates]);

  const currentUri = candidateIdx < candidates.length ? candidates[candidateIdx] : null;

  return (
    <TouchableOpacity
      onPress={() => onPress(school.slug)}
      accessibilityRole="button"
      accessibilityLabel={`Scopri ${school.name}`}
      accessibilityState={{ selected }}
      style={{
        width: size,
        height: size,
        borderRadius: 12,
        overflow: 'hidden',
        borderWidth: 2,
        borderColor: selected ? theme.colors.primary : theme.colors.outlineVariant,
        backgroundColor: theme.colors.surfaceVariant,
        justifyContent: 'center',
        alignItems: 'center',
      }}
    >
      {currentUri ? (
        <Image
          source={{ uri: currentUri }}
          style={{ width: '100%', height: '100%' }}
          resizeMode="cover"
          onError={() => setCandidateIdx(prev => prev + 1)}
          accessibilityLabel={school.name}
        />
      ) : (
        <View style={{ padding: 8, alignItems: 'center', justifyContent: 'center' }}>
          <Text
            style={{
              color: theme.colors.onSurfaceVariant,
              fontSize: 12,
              fontWeight: '700',
              textAlign: 'center',
            }}
            numberOfLines={3}
          >
            {school.short_name}
          </Text>
        </View>
      )}
    </TouchableOpacity>
  );
};

const AboutScreen: React.FC = () => {
  const router = useRouter();
  const [title, setTitle] = useState<string>('WeBe RADIO');
  const [about, setAbout] = useState<string>('');
  const [heroImageUrl, setHeroImageUrl] = useState<string>('');
  const [schools, setSchools] = useState<SchoolQuery[]>([]);
  const [stats, setStats] = useState<NetworkStats | null>(null);
  const [selectedSchoolSlug, setSelectedSchoolSlug] = useState<string | null>(null);
  const [storyExpanded, setStoryExpanded] = useState<boolean>(false);

  const appVersion = Constants.expoConfig?.version;
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const tileSize = Math.floor((Math.max(width, 280) - 48) / 3);

  useEffect(() => {
    let mounted = true;

    (async () => {
      const [aboutRes, heroRes, schoolsRes, statsRes] = await Promise.allSettled([
        strapiFetch('/api/about-us', { fields: ['title', 'about', 'home_page_text'] }),
        fetchHeroConfig(),
        schoolsFetchAllBasic(),
        fetchNetworkStats(),
      ]);

      if (!mounted) return;

      if (aboutRes.status === 'fulfilled') {
        const data = aboutRes.value?.data;
        if (data?.title) setTitle(data.title);
        setAbout(data?.about || DEFAULT_ABOUT);
      } else {
        setAbout(DEFAULT_ABOUT);
      }

      if (heroRes.status === 'fulfilled' && heroRes.value.images.chi_siamo) {
        setHeroImageUrl(heroRes.value.images.chi_siamo);
      }

      if (schoolsRes.status === 'fulfilled' && Array.isArray(schoolsRes.value)) {
        setSchools(schoolsRes.value);
      }

      if (statsRes.status === 'fulfilled') {
        setStats(statsRes.value);
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  const handleSelectSchool = useCallback((slug: string) => {
    setSelectedSchoolSlug(prev => (prev === slug ? null : slug));
  }, []);

  const handleShare = useCallback(async () => {
    try {
      await Share.share({
        message: 'Ascolta WeBe Radio, la web radio delle scuole del Trentino: https://webe.radio',
        url: 'https://webe.radio',
      });
    } catch (error) {
      if (__DEV__) console.log('Share error:', error);
    }
  }, []);

  const selectedSchool = useMemo(
    () => schools.find(s => s.slug === selectedSchoolSlug) ?? null,
    [schools, selectedSchoolSlug],
  );

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: {
          flex: 1,
          backgroundColor: theme.colors.background,
        },
        contentContainer: {
          padding: 16,
          paddingBottom: 28,
        },
        heroCard: {
          backgroundColor: theme.colors.secondaryContainer,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: theme.colors.outlineVariant,
          padding: 14,
          flexDirection: 'row',
          alignItems: 'center',
        },
        heroImage: {
          width: 76,
          height: 76,
          borderRadius: 12,
          backgroundColor: theme.colors.surface,
        },
        heroTextWrap: {
          flex: 1,
          marginLeft: 14,
        },
        heroTitle: {
          fontSize: 20,
          fontWeight: 'bold',
          color: theme.colors.onSecondaryContainer,
        },
        heroSubtitle: {
          fontSize: 13,
          lineHeight: 18,
          marginTop: 4,
          color: theme.colors.onSecondaryContainer,
          opacity: 0.9,
        },
        statsRow: {
          flexDirection: 'row',
          justifyContent: 'space-between',
          marginTop: 14,
          gap: 8,
        },
        statCard: {
          flex: 1,
          backgroundColor: theme.colors.surfaceVariant,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: theme.colors.outlineVariant,
          paddingVertical: 10,
          paddingHorizontal: 6,
          alignItems: 'center',
        },
        statValue: {
          fontSize: 20,
          fontWeight: 'bold',
          color: theme.colors.primary,
        },
        statLabel: {
          fontSize: 12,
          color: theme.colors.onSurfaceVariant,
          marginTop: 2,
        },
        sectionHeader: {
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'baseline',
          marginTop: 20,
          marginBottom: 10,
        },
        sectionTitle: {
          fontSize: 16,
          fontWeight: '700',
          color: theme.colors.onBackground,
        },
        sectionHint: {
          fontSize: 12,
          color: theme.colors.onSurfaceVariant,
        },
        schoolsGrid: {
          flexDirection: 'row',
          flexWrap: 'wrap',
          gap: 8,
        },
        schoolDetailCard: {
          marginTop: 12,
          backgroundColor: theme.colors.surfaceVariant,
          borderColor: theme.colors.primary,
          borderWidth: 1,
        },
        schoolDetailTitle: {
          fontSize: 16,
          fontWeight: '700',
          color: theme.colors.onSurfaceVariant,
          marginBottom: 4,
        },
        accordionCard: {
          marginTop: 16,
          backgroundColor: theme.colors.surfaceVariant,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: theme.colors.outlineVariant,
          overflow: 'hidden',
        },
        accordionHeader: {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: 14,
          paddingVertical: 12,
        },
        accordionTitle: {
          fontSize: 15,
          fontWeight: '700',
          color: theme.colors.onSurfaceVariant,
        },
        accordionBody: {
          paddingHorizontal: 14,
          paddingBottom: 14,
        },
        actionsRow: {
          flexDirection: 'row',
          gap: 8,
          marginTop: 16,
        },
        notificationsButton: {
          marginTop: 16,
        },
        actionButton: {
          flex: 1,
        },
        version: {
          marginTop: 20,
          textAlign: 'center',
          fontSize: 12,
          opacity: 0.6,
          color: theme.colors.onBackground,
        },
      }),
    [theme],
  );

  const detailMarkdownStyle = useMemo(
    () => ({
      body: {
        backgroundColor: theme.colors.surfaceVariant,
        color: theme.colors.onSurfaceVariant,
        fontSize: 13,
      },
    }),
    [theme.colors.surfaceVariant, theme.colors.onSurfaceVariant],
  );

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
      <TouchableOpacity
        style={styles.heroCard}
        onPress={() => Linking.openURL('https://webe.radio')}
        accessibilityRole="link"
        accessibilityLabel="Visita il sito web di WeBe Radio"
        accessibilityHint="Apre il sito webe.radio nel browser"
      >
        <Image
          source={heroImageUrl ? { uri: heroImageUrl } : require('./assets/logo.png')}
          style={styles.heroImage}
          resizeMode="contain"
          accessible={true}
          accessibilityLabel="Immagine WeBe Radio"
        />
        <View style={styles.heroTextWrap}>
          <Text style={styles.heroTitle}>{title}</Text>
          <Text style={styles.heroSubtitle}>{DEFAULT_SUBTITLE}</Text>
        </View>
      </TouchableOpacity>

      {stats ? (
        <View style={styles.statsRow}>
          <View style={styles.statCard} accessible={true} accessibilityLabel={`${stats.schools} scuole`}>
            <Text style={styles.statValue}>{stats.schools}</Text>
            <Text style={styles.statLabel}>Scuole</Text>
          </View>
          <View style={styles.statCard} accessible={true} accessibilityLabel={`${stats.podcasts} podcast`}>
            <Text style={styles.statValue}>{stats.podcasts}</Text>
            <Text style={styles.statLabel}>Podcast</Text>
          </View>
          <View style={styles.statCard} accessible={true} accessibilityLabel={`${stats.episodes} episodi`}>
            <Text style={styles.statValue}>{stats.episodes}</Text>
            <Text style={styles.statLabel}>Episodi</Text>
          </View>
        </View>
      ) : null}

      {schools.length > 0 ? (
        <>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Le scuole della rete</Text>
            <Text style={styles.sectionHint}>Tocca una scuola</Text>
          </View>

          <View style={styles.schoolsGrid}>
            {schools.map(school => (
              <SchoolTile
                key={school.slug}
                school={school}
                size={tileSize}
                selected={selectedSchoolSlug === school.slug}
                onPress={handleSelectSchool}
              />
            ))}
          </View>

          {selectedSchool ? (
            <Card style={styles.schoolDetailCard}>
              <Card.Content>
                <Text style={styles.schoolDetailTitle}>{selectedSchool.name}</Text>
                {selectedSchool.description ? (
                  <Markdown style={detailMarkdownStyle}>{selectedSchool.description}</Markdown>
                ) : null}
              </Card.Content>
              <Card.Actions>
                <Button
                  mode="text"
                  icon="open-in-new"
                  onPress={() => Linking.openURL(`https://webe.radio/schools/${selectedSchool.slug}`)}
                  accessibilityLabel={`Apri la pagina di ${selectedSchool.short_name} su webe.radio`}
                >
                  Apri pagina scuola su webe.radio
                </Button>
              </Card.Actions>
            </Card>
          ) : null}
        </>
      ) : null}

      <View style={styles.accordionCard}>
        <TouchableOpacity
          style={styles.accordionHeader}
          onPress={() => setStoryExpanded(prev => !prev)}
          accessibilityRole="button"
          accessibilityState={{ expanded: storyExpanded }}
          accessibilityLabel="Mission e storia del progetto"
        >
          <Text style={styles.accordionTitle}>Mission e storia del progetto</Text>
          <MaterialCommunityIcons
            name={storyExpanded ? 'chevron-up' : 'chevron-down'}
            size={22}
            color={theme.colors.primary}
          />
        </TouchableOpacity>
        {storyExpanded && about ? (
          <View style={styles.accordionBody}>
            <Markdown style={detailMarkdownStyle}>{about}</Markdown>
          </View>
        ) : null}
      </View>

      <Button
        mode="outlined"
        icon="bell-outline"
        style={styles.notificationsButton}
        onPress={() => router.push('/notifications')}
        accessibilityLabel="Gestisci notifiche"
      >
        Gestisci notifiche
      </Button>

      <Button
        mode="outlined"
        icon="palette-outline"
        style={styles.notificationsButton}
        onPress={() => router.push('/appearance')}
        accessibilityLabel="Scegli il tema dell'app"
      >
        Aspetto
      </Button>

      <View style={styles.actionsRow}>
        <Button
          mode="contained-tonal"
          icon="web"
          compact
          style={styles.actionButton}
          onPress={() => Linking.openURL('https://webe.radio')}
          accessibilityLabel="Apri sito web webe.radio"
        >
          webe.radio
        </Button>
        <Button
          mode="contained-tonal"
          icon="email-outline"
          compact
          style={styles.actionButton}
          onPress={() => Linking.openURL('mailto:producer@webe.radio')}
          accessibilityLabel="Scrivi alla redazione"
        >
          Redazione
        </Button>
        <Button
          mode="contained-tonal"
          icon="share-variant"
          compact
          style={styles.actionButton}
          onPress={handleShare}
          accessibilityLabel="Condividi WeBe Radio"
        >
          Condividi
        </Button>
      </View>

      <Text style={styles.version}>
        {appVersion ? `WeBe Radio · Versione ${appVersion}` : 'WeBe Radio'}
      </Text>
    </ScrollView>
  );
};

export default AboutScreen;
