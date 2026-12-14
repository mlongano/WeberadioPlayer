import { DEFAULT_EPISODE_COVER_URL, resolveStrapiMediaUrl } from '../api/fetch';
import type { PostQuery } from '../api/types';
import { Config } from './config';
import { getFriendlyDate, stripMarkdown } from './helpers';

const postCache = new Map<string, PostQuery>();

/**
 * Resolve the cover image URL for a post.
 * List cards use Strapi's `small_` derivative when available to keep feeds light;
 * full article detail views prefer the original higher-resolution image.
 */
export function resolvePostImageUrl(
  post: Pick<PostQuery, 'image'>,
  preferFull = false,
): string {
  const hash = post.image?.hash;
  const ext = post.image?.ext;
  if (!preferFull && hash && ext) {
    const base = (Config.STRAPI_URL_BASE ?? 'https://api.webe.radio').replace(/\/+$/, '');
    return `${base}/uploads/small_${hash}${ext}`;
  }
  return resolveStrapiMediaUrl(post.image?.url) ?? DEFAULT_EPISODE_COVER_URL;
}

/**
 * Build a concise plain-text preview for News cards, preferring the editorial subtitle.
 */
export function getArticlePreview(
  post: Pick<PostQuery, 'subtitle' | 'article'>,
): string {
  const subtitle = post.subtitle?.trim();
  if (subtitle) {
    return subtitle;
  }
  return stripMarkdown(post.article);
}

/**
 * Format a Strapi post date for Italian UI labels, returning '' if empty or invalid.
 */
export function formatPostDate(date?: string | null): string {
  const trimmed = date?.trim();
  if (!trimmed) {
    return '';
  }
  if (Number.isNaN(new Date(trimmed).getTime())) {
    return '';
  }
  return getFriendlyDate(trimmed);
}

/**
 * Extract the post slug from an internal `/posts/<slug>` path or `https://webe.radio/posts/<slug>` URL.
 */
export function extractInternalPostSlug(url?: string | null): string | null {
  const trimmed = url?.trim();
  if (!trimmed) {
    return null;
  }
  const match = trimmed.match(
    /^(?:https?:\/\/webe\.radio)?\/posts\/([^/?#]+)\/?(?:[?#].*)?$/i,
  );
  if (!match?.[1]) {
    return null;
  }
  try {
    return decodeURIComponent(match[1]).trim() || null;
  } catch {
    return match[1].trim() || null;
  }
}

/**
 * Build the public web URL for a post on webe.radio.
 */
export function getPostWebUrl(slug?: string | null): string {
  const trimmed = slug?.trim();
  return trimmed ? `https://webe.radio/posts/${trimmed}` : 'https://webe.radio';
}

const HTML_ENTITY_MAP: Record<string, string> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&lt;': '<',
  '&gt;': '>',
};

function extractVideoSrc(blockHtml: string, innerHtml: string): string {
  const sourceMatch =
    innerHtml.match(/<source\b[^>]*src=(?:"([^"]+)"|'([^']+)')/i) ??
    blockHtml.match(/<video\b[^>]*src=(?:"([^"]+)"|'([^']+)')/i);
  return (sourceMatch?.[1] || sourceMatch?.[2] || '').trim();
}

/**
 * Normalize mixed Markdown + inline HTML returned by Strapi posts so
 * `react-native-markdown-display` renders clickable links and clean paragraphs
 * without raw tags or HTML comments.
 */
export function normalizeArticleMarkdown(raw?: string | null): string {
  if (!raw) {
    return '';
  }

  let text = raw.replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '');

  const videoUrls: string[] = [];
  text = text.replace(
    /<video\b[^>]*>([\s\S]*?)<\/video>/gi,
    (fullMatch, inner: string) => {
      const idx = videoUrls.length;
      videoUrls.push(extractVideoSrc(fullMatch, inner));
      return `\u0000VIDEO_${idx}\u0000`;
    },
  );

  for (let i = 0; i < videoUrls.length; i += 1) {
    const token = `\u0000VIDEO_${i}\u0000`;
    const src = videoUrls[i];
    const withoutToken = text.replace(token, '');
    const replacement =
      src && !withoutToken.includes(src) ? `\n\n[Guarda il video](${src})\n\n` : '';
    text = text.replace(token, replacement);
  }

  text = text.replace(
    /<a\b[^>]*href=(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/a>/gi,
    (_fullMatch, dq: string | undefined, sq: string | undefined, inner: string) => {
      const href = (dq || sq || '').trim();
      const label = inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      const displayLabel = label || href;
      return href ? `[${displayLabel}](${href})` : displayLabel;
    },
  );

  text = text
    .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_m, inner: string) => {
      const trimmed = inner.trim();
      return trimmed ? `**${trimmed}**` : '';
    })
    .replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, (_m, inner: string) => {
      const trimmed = inner.trim();
      return trimmed ? `*${trimmed}*` : '';
    })
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner: string) => `\n- ${inner.trim()}\n`)
    .replace(/<br\s*\/?>/gi, '\n\n')
    .replace(/<\/?(?:div|p|ul|ol|section|article|header|footer|h[1-6])\b[^>]*>/gi, '\n\n')
    .replace(/<\/?(?!(?:https?:|mailto:))[a-z][a-z0-9-]*(?:\s[^>]*)?\/?>/gi, '')
    .replace(
      /&(?:nbsp|amp|quot|#39|apos|lt|gt);/gi,
      (entity) => HTML_ENTITY_MAP[entity.toLowerCase()] ?? entity,
    )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return text;
}

export function cachePost(post: PostQuery): void {
  const key = post.slug?.trim();
  if (key) {
    postCache.set(key, post);
  }
}

export function cachePosts(posts: PostQuery[]): void {
  for (const post of posts) {
    cachePost(post);
  }
}

export function getCachedPost(slug?: string | null): PostQuery | null {
  const key = slug?.trim();
  if (!key) {
    return null;
  }
  return postCache.get(key) ?? null;
}

export function clearPostCache(): void {
  postCache.clear();
}
