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
