import { normalizeSchoolSlugs } from './db.mjs';

function collectSchools(rawSchools, slugSet, labels) {
  if (!Array.isArray(rawSchools)) return;
  for (const s of rawSchools) {
    if (!s || typeof s !== 'object') continue;
    const slug = typeof s.slug === 'string' ? s.slug.trim().toLowerCase() : '';
    const label =
      (typeof s.short_name === 'string' && s.short_name.trim()) ||
      (typeof s.name === 'string' && s.name.trim()) ||
      '';
    if (slug) slugSet.add(slug);
    if (label && !labels.includes(label)) labels.push(label);
  }
}

async function fetchEpisodeSchools(strapiPublicUrl, slug, fetchImpl, logger) {
  if (!strapiPublicUrl || !slug) return { slugs: [], labels: [] };
  const baseUrl = strapiPublicUrl.replace(/\/+$/, '');
  const queryUrl =
    `${baseUrl}/api/episodes` +
    `?filters[slug][$eq]=${encodeURIComponent(slug)}` +
    `&populate[schools][fields][0]=slug` +
    `&populate[schools][fields][1]=short_name` +
    `&_nc=${Date.now()}`;

  try {
    const res = await fetchImpl(queryUrl, {
      headers: { accept: 'application/json' },
    });
    if (!res.ok) return { slugs: [], labels: [] };
    const json = await res.json();
    const item = Array.isArray(json?.data) ? json.data[0] : null;
    if (!item) return { slugs: [], labels: [] };

    const slugSet = new Set();
    const labels = [];
    collectSchools(item.schools, slugSet, labels);
    return {
      slugs: Array.from(slugSet),
      labels,
    };
  } catch (err) {
    logger?.warn?.(`Failed to enrich episode schools from Strapi: ${err?.message || err}`);
    return { slugs: [], labels: [] };
  }
}

function normalizeModel(payload) {
  if (payload?.model === 'episode' || payload?.uid === 'api::episode.episode') {
    return 'episode';
  }
  if (payload?.model === 'post' || payload?.uid === 'api::post.post') {
    return 'post';
  }
  if (payload?.model === 'live-alert' || payload?.uid === 'api::live-alert.live-alert') {
    return 'live-alert';
  }
  return null;
}

export async function resolveStrapiWebhookNotification(
  payload,
  { strapiPublicUrl = '', fetchImpl = globalThis.fetch, logger = console } = {},
) {
  if (!payload || payload.event !== 'entry.publish') {
    return null;
  }

  const model = normalizeModel(payload);
  const entry = payload.entry;
  if (!model || !entry || typeof entry !== 'object') {
    return null;
  }
  if (entry.publishedAt === null) {
    return null;
  }

  const rawId = entry.documentId || entry.id || entry.slug;
  if (!rawId) {
    return null;
  }
  const eventKey = `${model}:${String(rawId)}`;
  const slug = typeof entry.slug === 'string' ? entry.slug.trim() : '';

  if (model === 'episode') {
    const slugSet = new Set();
    const labels = [];
    collectSchools(entry.schools, slugSet, labels);

    if (slugSet.size === 0 && slug) {
      const enriched = await fetchEpisodeSchools(strapiPublicUrl, slug, fetchImpl, logger);
      for (const s of enriched.slugs) slugSet.add(s);
      for (const label of enriched.labels) {
        if (!labels.includes(label)) labels.push(label);
      }
    }

    const schoolSlugs = normalizeSchoolSlugs(Array.from(slugSet));
    const schoolLabel = labels.slice(0, 2).join(', ');
    const title = schoolLabel
      ? `Nuovo episodio · ${schoolLabel}`
      : 'Nuovo episodio · WeBe Radio';
    const body =
      (typeof entry.title === 'string' && entry.title.trim()) ||
      'Ascolta il nuovo episodio su WeBe Radio';

    return {
      eventKey,
      model,
      topic: 'episodes',
      schoolSlugs,
      title,
      body,
      data: {
        type: 'episode',
        slug,
      },
    };
  }

  if (model === 'live-alert') {
    const title =
      (typeof entry.title === 'string' && entry.title.trim()) ||
      'Diretta speciale · WeBe Radio';
    const body =
      (typeof entry.message === 'string' && entry.message.trim()) ||
      (typeof entry.body === 'string' && entry.body.trim()) ||
      'Siamo in diretta su WeBe Radio!';

    return {
      eventKey,
      model,
      topic: 'live',
      schoolSlugs: [],
      title,
      body,
      data: {
        type: 'live',
      },
    };
  }

  const body =
    (typeof entry.title === 'string' && entry.title.trim()) ||
    (typeof entry.subtitle === 'string' && entry.subtitle.trim()) ||
    'Scopri la novità su WeBe Radio';

  return {
    eventKey,
    model,
    topic: 'news',
    schoolSlugs: [],
    title: 'Nuova notizia · WeBe Radio',
    body,
    data: {
      type: 'news',
      slug,
    },
  };
}
