export const Config = {
  STRAPI_URL_BASE: process.env.EXPO_PUBLIC_STRAPI_URL_BASE || 'https://api.webe.radio',
  PUSH_SERVICE_URL:
    process.env.EXPO_PUBLIC_PUSH_SERVICE_URL ||
    (process.env.EXPO_PUBLIC_STRAPI_URL_BASE
      ? `${process.env.EXPO_PUBLIC_STRAPI_URL_BASE.replace(/\/+$/, '')}/push`
      : 'https://api.webe.radio/push'),
  DEFAULT_PAGE_SIZE: process.env.EXPO_PUBLIC_DEFAULT_PAGE_SIZE || '50',
  DISCOGS_KEY: process.env.EXPO_PUBLIC_DISCOGS_KEY,
  DISCOGS_SECRET: process.env.EXPO_PUBLIC_DISCOGS_SECRET,
  WEBE_STREAM_URL: process.env.EXPO_PUBLIC_WEBE_STREAM_URL || 'https://stream.webe.radio/live',
  WEBE_HLS_STREAM_URL:
    process.env.EXPO_PUBLIC_WEBE_HLS_STREAM_URL || 'https://stream.webe.radio/hls/live.m3u8',
  WEBE_STATUS_URL:
    process.env.EXPO_PUBLIC_WEBE_STATUS_URL || 'https://stream.webe.radio/status-json.xsl',
  WEBE_METADATA_URL:
    process.env.EXPO_PUBLIC_WEBE_METADATA_URL || 'https://metadata.webe.radio',
};

/**
 * Return the preferred live radio stream URL for the given platform.
 * iOS uses HLS for native AVPlayer buffering stability, while Android uses direct Icecast MP3.
 */
export function getRadioStreamUrl(platform: string): string {
  return platform === 'ios' ? Config.WEBE_HLS_STREAM_URL : Config.WEBE_STREAM_URL;
}

// Cover Art API URLs (public APIs, no authentication needed except Discogs)
export const CoverArtAPIs = {
  ITUNES_SEARCH: 'https://itunes.apple.com/search',
  MUSICBRAINZ_SEARCH: 'https://musicbrainz.org/ws/2/recording/',
  COVERART_ARCHIVE: 'https://coverartarchive.org/release',
  DISCOGS_SEARCH: 'https://api.discogs.com/database/search',
};
