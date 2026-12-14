import { timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { normalizeSchoolSlugs } from './db.mjs';
import { resolveStrapiWebhookNotification } from './strapi.mjs';

const MAX_BODY_BYTES = 64 * 1024;
const VALID_PLATFORMS = new Set(['android', 'ios']);
const VALID_TOPICS = new Set(['episodes', 'news', 'live', 'all']);

function safeSecretEquals(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !expected) {
    return false;
  }
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function sendJson(res, status, payload, { cors = false } = {}) {
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  };
  if (cors) {
    headers['access-control-allow-origin'] = '*';
    headers['access-control-allow-methods'] = 'GET,POST,DELETE,OPTIONS';
    headers['access-control-allow-headers'] = 'content-type';
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(payload));
}

function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let oversized = false;

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        oversized = true;
        req.destroy();
        reject(Object.assign(new Error('Payload too large'), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (oversized) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(Object.assign(new Error('Expected JSON object body'), { statusCode: 400 }));
          return;
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
      }
    });

    req.on('error', (err) => {
      if (!oversized) {
        reject(Object.assign(err, { statusCode: 400 }));
      }
    });
  });
}

function createRateLimiter({ maxRequests = 60, windowMs = 60_000 } = {}) {
  const buckets = new Map();

  return (key) => {
    const now = Date.now();
    if (buckets.size > 1000) {
      for (const [bucketKey, entry] of buckets.entries()) {
        if (entry.resetAt <= now) buckets.delete(bucketKey);
      }
    }
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    existing.count += 1;
    return existing.count <= maxRequests;
  };
}

function extractClientIp(req) {
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function createApp({
  db,
  dispatcher,
  fcm,
  apns,
  config = {},
  fetchImpl = globalThis.fetch,
  logger = console,
}) {
  const allowDeviceRequest = createRateLimiter();

  const handler = async (req, res) => {
    const method = (req.method || 'GET').toUpperCase();
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    const isPublicRoute =
      pathname === '/health' || pathname === '/v1/devices';

    if (method === 'OPTIONS' && isPublicRoute) {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
        'access-control-allow-headers': 'content-type',
        'access-control-max-age': '86400',
      });
      res.end();
      return;
    }

    if (method === 'GET' && pathname === '/health') {
      sendJson(
        res,
        200,
        {
          ok: true,
          service: 'weberadio-push',
          devices: db.countEnabledDevices(),
          providers: {
            fcm: Boolean(fcm?.isConfigured()),
            apns: Boolean(apns?.isConfigured()),
          },
        },
        { cors: true },
      );
      return;
    }

    if (pathname === '/v1/devices' && (method === 'POST' || method === 'DELETE')) {
      const clientIp = extractClientIp(req);
      if (!allowDeviceRequest(clientIp)) {
        sendJson(res, 429, { error: 'Too many requests' }, { cors: true });
        return;
      }

      let body;
      try {
        body = await parseJsonBody(req);
      } catch (err) {
        sendJson(
          res,
          err.statusCode || 400,
          { error: err.message || 'Bad request' },
          { cors: true },
        );
        return;
      }

      const token = typeof body.token === 'string' ? body.token.trim() : '';
      if (!token || token.length > 4096) {
        sendJson(res, 400, { error: 'Invalid device token' }, { cors: true });
        return;
      }

      if (method === 'DELETE') {
        db.deleteDevice(token);
        sendJson(res, 200, { ok: true }, { cors: true });
        return;
      }

      const platform = body.platform;
      if (!VALID_PLATFORMS.has(platform)) {
        sendJson(res, 400, { error: 'Invalid platform' }, { cors: true });
        return;
      }

      if (body.schoolSlugs !== undefined && !Array.isArray(body.schoolSlugs)) {
        sendJson(res, 400, { error: 'schoolSlugs must be an array' }, { cors: true });
        return;
      }

      const schoolSlugs = normalizeSchoolSlugs(body.schoolSlugs).slice(0, 100);
      const enabled = body.enabled !== false;
      const topics =
        body.topics && typeof body.topics === 'object' ? body.topics : {};

      db.upsertDevice({
        token,
        platform,
        enabled,
        topics: {
          episodes: topics.episodes !== false,
          news: topics.news !== false,
          live: topics.live !== false,
        },
        schoolSlugs,
      });

      sendJson(res, 200, { ok: true }, { cors: true });
      return;
    }

    if (method === 'POST' && pathname === '/webhooks/strapi') {
      const secret = req.headers['x-webhook-secret'];
      if (!safeSecretEquals(secret, config.webhookSecret)) {
        sendJson(res, 401, { error: 'Unauthorized' });
        return;
      }

      let body;
      try {
        body = await parseJsonBody(req);
      } catch (err) {
        sendJson(res, err.statusCode || 400, { error: err.message || 'Bad request' });
        return;
      }

      const notification = await resolveStrapiWebhookNotification(body, {
        strapiPublicUrl: config.strapiPublicUrl,
        fetchImpl,
        logger,
      });

      if (!notification) {
        sendJson(res, 200, { ok: true, ignored: true });
        return;
      }

      if (db.hasSent(notification.eventKey)) {
        sendJson(res, 200, {
          ok: true,
          duplicate: true,
          eventKey: notification.eventKey,
        });
        return;
      }

      const stats = await dispatcher.dispatch(notification);
      db.recordSent(
        notification.eventKey,
        notification.model,
        notification.title,
        stats.sent,
      );
      sendJson(res, 200, {
        ok: true,
        eventKey: notification.eventKey,
        ...stats,
      });
      return;
    }

    if (method === 'POST' && pathname === '/admin/broadcast') {
      const authHeader = String(req.headers.authorization || '');
      const bearer = authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : '';
      if (!safeSecretEquals(bearer, config.adminToken)) {
        sendJson(res, 401, { error: 'Unauthorized' });
        return;
      }

      let body;
      try {
        body = await parseJsonBody(req);
      } catch (err) {
        sendJson(res, err.statusCode || 400, { error: err.message || 'Bad request' });
        return;
      }

      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const messageBody = typeof body.body === 'string' ? body.body.trim() : '';
      const topic = typeof body.topic === 'string' ? body.topic : 'live';

      if (!title || !messageBody) {
        sendJson(res, 400, { error: 'title and body are required' });
        return;
      }
      if (!VALID_TOPICS.has(topic)) {
        sendJson(res, 400, { error: 'Invalid topic' });
        return;
      }

      const schoolSlugs = normalizeSchoolSlugs(body.schoolSlugs);
      const data = body.data && typeof body.data === 'object' ? body.data : {};
      const dryRun = Boolean(body.dryRun);

      const stats = await dispatcher.dispatch({
        title,
        body: messageBody,
        topic,
        schoolSlugs,
        data,
        dryRun,
      });

      sendJson(res, 200, { ok: true, ...stats });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  };

  return http.createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch((err) => {
      logger?.error?.('Unhandled request error:', err);
      if (!res.headersSent) {
        sendJson(res, 500, { error: 'Internal server error' });
      }
    });
  });
}
