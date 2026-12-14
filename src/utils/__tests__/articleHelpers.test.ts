import { DEFAULT_EPISODE_COVER_URL } from '../../api/fetch';
import type { PostQuery } from '../../api/types';
import {
  cachePost,
  cachePosts,
  clearPostCache,
  extractInternalPostSlug,
  formatPostDate,
  getArticlePreview,
  getCachedPost,
  getPostWebUrl,
  normalizeArticleMarkdown,
  resolvePostImageUrl,
} from '../articleHelpers';

const originalBaseUrl = process.env.EXPO_PUBLIC_STRAPI_URL_BASE;

function makePost(overrides: Partial<PostQuery> = {}): PostQuery {
  return {
    id: 26,
    title: 'Voci di Pace: il regolamento del contest',
    slug: 'voci-di-pace-regolamento',
    subtitle: 'Podcast sulla pace dalle scuole del Trentino',
    date: '2026-10-30',
    article: '# Regolamento\n\nContenuto completo dell articolo.',
    tags: [{ id: 1, name: 'contest' }],
    image: {
      id: 10,
      url: '/uploads/locandina.jpg',
      caption: null,
      hash: 'locandina_123',
      ext: '.jpg',
      width: 1920,
      height: 1080,
      size: 120,
    },
    ...overrides,
  };
}

describe('resolvePostImageUrl', () => {
  afterAll(() => {
    process.env.EXPO_PUBLIC_STRAPI_URL_BASE = originalBaseUrl;
  });

  it('uses small_ derivative for list cards when hash and ext are present and preferFull is false', () => {
    const post = makePost();
    const url = resolvePostImageUrl(post, false);
    expect(url).toMatch(/\/uploads\/small_locandina_123\.jpg$/);
  });

  it('uses full image url when preferFull is true', () => {
    const post = makePost();
    const url = resolvePostImageUrl(post, true);
    expect(url).toMatch(/\/uploads\/locandina\.jpg$/);
    expect(url).not.toContain('small_');
  });

  it('falls back to full url when hash or ext is missing, and to default cover when image is null', () => {
    const partialImagePost = makePost({
      image: {
        id: 11,
        url: '/uploads/only-url.png',
        caption: null,
        hash: '',
        ext: '',
        width: 800,
        height: 600,
        size: 50,
      },
    });
    expect(resolvePostImageUrl(partialImagePost, false)).toMatch(/\/uploads\/only-url\.png$/);
    expect(resolvePostImageUrl({ image: null }, false)).toBe(DEFAULT_EPISODE_COVER_URL);
  });
});

describe('getArticlePreview', () => {
  it('prefers trimmed subtitle over article body', () => {
    expect(
      getArticlePreview({
        subtitle: '  Sottotitolo editoriale  ',
        article: '# Titolo lungo\n\nTesto lungo',
      }),
    ).toBe('Sottotitolo editoriale');
  });

  it('falls back to stripped markdown/html preview when subtitle is empty', () => {
    expect(
      getArticlePreview({
        subtitle: '   ',
        article: '# Novità\n\n<video controls><source src="/a.mp4"></video>\nGuarda il **regolamento**.',
      }),
    ).toBe('Novità Guarda il regolamento.');
  });
});

describe('formatPostDate', () => {
  it('returns formatted Italian date for valid dates and empty string for empty/invalid dates', () => {
    const formatted = formatPostDate('2026-10-30');
    expect(formatted).toMatch(/30/);
    expect(formatted).toMatch(/ottobre/i);
    expect(formatted).toMatch(/2026/);

    expect(formatPostDate('')).toBe('');
    expect(formatPostDate(null)).toBe('');
    expect(formatPostDate('not-a-date')).toBe('');
  });
});

describe('extractInternalPostSlug & getPostWebUrl', () => {
  it('extracts slugs from relative and absolute webe.radio post URLs', () => {
    expect(extractInternalPostSlug('/posts/voci-di-pace-regolamento')).toBe(
      'voci-di-pace-regolamento',
    );
    expect(extractInternalPostSlug('https://webe.radio/posts/voci-di-pace-regolamento/')).toBe(
      'voci-di-pace-regolamento',
    );
    expect(extractInternalPostSlug('http://webe.radio/posts/nuovo-palinsesto?ref=app#top')).toBe(
      'nuovo-palinsesto',
    );
  });

  it('returns null for non-post or external URLs', () => {
    expect(extractInternalPostSlug('https://webe.radio/episodes/abc')).toBeNull();
    expect(extractInternalPostSlug('https://example.com/posts/abc')).toBeNull();
    expect(extractInternalPostSlug('/posts/')).toBeNull();
    expect(extractInternalPostSlug('')).toBeNull();
    expect(extractInternalPostSlug(null)).toBeNull();
  });

  it('builds public post web URLs cleanly', () => {
    expect(getPostWebUrl('voci-di-pace-regolamento')).toBe(
      'https://webe.radio/posts/voci-di-pace-regolamento',
    );
    expect(getPostWebUrl('')).toBe('https://webe.radio');
    expect(getPostWebUrl(null)).toBe('https://webe.radio');
  });
});

describe('post cache helpers', () => {
  beforeEach(() => {
    clearPostCache();
  });

  it('stores, retrieves, and clears posts by trimmed slug', () => {
    const post = makePost();
    expect(getCachedPost(post.slug)).toBeNull();

    cachePost(post);
    expect(getCachedPost(' voci-di-pace-regolamento ')).toEqual(post);

    const secondPost = makePost({ id: 24, slug: 'voci-di-pace-contest', title: 'Contest' });
    cachePosts([secondPost]);
    expect(getCachedPost('voci-di-pace-contest')).toEqual(secondPost);

    clearPostCache();
    expect(getCachedPost(post.slug)).toBeNull();
  });
});

describe('normalizeArticleMarkdown', () => {
  it('converts mixed HTML link lists and strips wrapper divs and comments', () => {
    const raw = [
      'Il contest "Voci di Pace" continua.',
      '',
      '[1] <a href="https://www.ufficiostampa.provincia.tn.it/Comunicati/Al-via">https://www.ufficiostampa.provincia.tn.it</a></div><div>[2] <a href="https://www.vitatrentina.it/2026/09/14/art">https://www.vitatrentina.it</a></div><div>[3] <a href=\'https://www.marconirovereto.it/post\'>Marconi &amp; Web</a></div><p><!--TgQPHd|||[]--></p></div><div data-sfc-root="ep"><!--TgQPHd|||[]--></div>',
    ].join('\n');

    const normalized = normalizeArticleMarkdown(raw);
    expect(normalized).toContain(
      '[1] [https://www.ufficiostampa.provincia.tn.it](https://www.ufficiostampa.provincia.tn.it/Comunicati/Al-via)',
    );
    expect(normalized).toContain(
      '[2] [https://www.vitatrentina.it](https://www.vitatrentina.it/2026/09/14/art)',
    );
    expect(normalized).toContain('[3] [Marconi & Web](https://www.marconirovereto.it/post)');
    expect(normalized).toContain('\n\n[2] ');
    expect(normalized).toContain('\n\n[3] ');
    expect(normalized).not.toMatch(/<\/?(?:div|p|a)\b|<!--/i);
  });

  it('strips video blocks without duplicating existing link and converts standalone video to a link', () => {
    const withExistingLink = [
      '# Presentazione video',
      '',
      '<video controls width="560"> <source src="/uploads/webe_Radio_Presentation_979a3a8a17.mp4"></video>',
      '',
      '[Presentazione Webe Radio 2023](/uploads/webe_Radio_Presentation_979a3a8a17.mp4)',
    ].join('\n');

    const cleaned = normalizeArticleMarkdown(withExistingLink);
    expect(cleaned).not.toContain('<video');
    expect(cleaned).not.toContain('[Guarda il video]');
    expect(cleaned).toContain(
      '[Presentazione Webe Radio 2023](/uploads/webe_Radio_Presentation_979a3a8a17.mp4)',
    );

    const standaloneVideo =
      'Introduzione\n\n<video controls><source src="/uploads/demo.mp4"></video>';
    expect(normalizeArticleMarkdown(standaloneVideo)).toBe(
      'Introduzione\n\n[Guarda il video](/uploads/demo.mp4)',
    );
  });

  it('preserves standard Markdown syntax and autolinks', () => {
    const md = [
      '## Titolo',
      '',
      '- **Voce**: dettaglio & <https://webe.radio>',
      '',
      'Testo finale con <strong>HTML inline</strong> e <em>enfasi</em>.',
    ].join('\n');

    expect(normalizeArticleMarkdown(md)).toBe(
      [
        '## Titolo',
        '',
        '- **Voce**: dettaglio & <https://webe.radio>',
        '',
        'Testo finale con **HTML inline** e *enfasi*.',
      ].join('\n'),
    );
  });
});
