import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function normalizeSchoolSlugs(slugs) {
  if (!Array.isArray(slugs)) return [];
  const seen = new Set();
  for (const item of slugs) {
    if (typeof item !== 'string') continue;
    const normalized = item.trim().toLowerCase();
    if (normalized) seen.add(normalized);
  }
  return Array.from(seen);
}

function parseSchoolSlugsJson(raw) {
  if (typeof raw !== 'string') return [];
  try {
    return normalizeSchoolSlugs(JSON.parse(raw));
  } catch {
    return [];
  }
}

export class PushDatabase {
  constructor(dbPath = ':memory:') {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.initSchema();
  }

  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS devices (
        token TEXT PRIMARY KEY,
        platform TEXT NOT NULL CHECK(platform IN ('android','ios')),
        enabled INTEGER NOT NULL DEFAULT 1,
        topic_episodes INTEGER NOT NULL DEFAULT 1,
        topic_news INTEGER NOT NULL DEFAULT 1,
        topic_live INTEGER NOT NULL DEFAULT 1,
        school_slugs TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sent_notifications (
        event_key TEXT PRIMARY KEY,
        model TEXT NOT NULL,
        title TEXT NOT NULL,
        sent_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
    `);
  }

  upsertDevice({
    token,
    platform,
    enabled = true,
    topics = {},
    schoolSlugs = [],
  }) {
    const now = Date.now();
    const cleanSlugs = normalizeSchoolSlugs(schoolSlugs);
    const stmt = this.db.prepare(`
      INSERT INTO devices (
        token, platform, enabled, topic_episodes, topic_news, topic_live, school_slugs, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(token) DO UPDATE SET
        platform = excluded.platform,
        enabled = excluded.enabled,
        topic_episodes = excluded.topic_episodes,
        topic_news = excluded.topic_news,
        topic_live = excluded.topic_live,
        school_slugs = excluded.school_slugs,
        updated_at = excluded.updated_at
    `);
    stmt.run(
      token.trim(),
      platform,
      enabled ? 1 : 0,
      topics.episodes === false ? 0 : 1,
      topics.news === false ? 0 : 1,
      topics.live === false ? 0 : 1,
      JSON.stringify(cleanSlugs),
      now,
      now,
    );
  }

  deleteDevice(token) {
    if (typeof token !== 'string' || !token.trim()) return false;
    const result = this.db
      .prepare('DELETE FROM devices WHERE token = ?')
      .run(token.trim());
    return Number(result.changes) > 0;
  }

  countEnabledDevices() {
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM devices WHERE enabled = 1')
      .get();
    return Number(row?.count ?? 0);
  }

  getTargetDevices({ topic = 'all', schoolSlugs = [] } = {}) {
    let topicClause = '';
    if (topic === 'episodes') topicClause = 'AND topic_episodes = 1';
    else if (topic === 'news') topicClause = 'AND topic_news = 1';
    else if (topic === 'live') topicClause = 'AND topic_live = 1';

    const rows = this.db
      .prepare(
        `SELECT token, platform, school_slugs, topic_episodes, topic_news, topic_live, updated_at
         FROM devices
         WHERE enabled = 1 ${topicClause}`,
      )
      .all();

    const targetSlugs = normalizeSchoolSlugs(schoolSlugs);
    return rows
      .map((row) => ({
        token: row.token,
        platform: row.platform,
        schoolSlugs: parseSchoolSlugsJson(row.school_slugs),
        topics: {
          episodes: Boolean(row.topic_episodes),
          news: Boolean(row.topic_news),
          live: Boolean(row.topic_live),
        },
        updatedAt: Number(row.updated_at),
      }))
      .filter((device) => {
        if (targetSlugs.length === 0) return true;
        if (device.schoolSlugs.length === 0) return true;
        return device.schoolSlugs.some((slug) => targetSlugs.includes(slug));
      });
  }

  hasSent(eventKey) {
    if (!eventKey) return false;
    const row = this.db
      .prepare('SELECT 1 AS found FROM sent_notifications WHERE event_key = ?')
      .get(eventKey);
    return Boolean(row?.found);
  }

  recordSent(eventKey, model, title, sentCount = 0) {
    if (!eventKey) return;
    this.db
      .prepare(
        `INSERT OR REPLACE INTO sent_notifications (event_key, model, title, sent_count, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(eventKey, model, title, sentCount, Date.now());
  }

  close() {
    this.db.close();
  }
}
