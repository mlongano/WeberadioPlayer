import { sign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import http2 from 'node:http2';

const INVALID_APNS_REASONS = new Set([
  'BadDeviceToken',
  'Unregistered',
  'DeviceTokenNotForTopic',
]);

function toBase64Url(input) {
  return Buffer.from(input).toString('base64url');
}

export function createApnsJwt({
  keyPem,
  keyId,
  teamId,
  nowSec = Math.floor(Date.now() / 1000),
}) {
  if (!keyPem || !keyId || !teamId) {
    throw new Error('Invalid APNs JWT parameters');
  }
  const header = toBase64Url(JSON.stringify({ alg: 'ES256', kid: keyId }));
  const claims = toBase64Url(JSON.stringify({ iss: teamId, iat: nowSec }));
  const signingInput = `${header}.${claims}`;
  const signature = sign('sha256', Buffer.from(signingInput), {
    key: keyPem,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');
  return `${signingInput}.${signature}`;
}

function loadPrivateKey(keyPath, logger) {
  if (!keyPath || !existsSync(keyPath)) return null;
  try {
    const pem = readFileSync(keyPath, 'utf8').trim();
    return pem || null;
  } catch (err) {
    logger?.warn?.(`Failed to read APNs .p8 key: ${err.message}`);
    return null;
  }
}

export function createApnsProvider({
  keyPath,
  keyId = '',
  teamId = '',
  bundleId = '',
  env = 'production',
  http2Impl = http2,
  logger = console,
} = {}) {
  const keyPem = loadPrivateKey(keyPath, logger);
  const cleanKeyId = keyId.trim();
  const cleanTeamId = teamId.trim();
  const cleanBundleId = bundleId.trim();
  const configured = Boolean(keyPem && cleanKeyId && cleanTeamId && cleanBundleId);
  const host =
    env === 'sandbox'
      ? 'https://api.sandbox.push.apple.com'
      : 'https://api.push.apple.com';

  let cachedJwt = null;
  let jwtIssuedMs = 0;
  let client = null;

  function getJwt() {
    const nowMs = Date.now();
    if (cachedJwt && nowMs - jwtIssuedMs < 50 * 60 * 1000) {
      return cachedJwt;
    }
    cachedJwt = createApnsJwt({
      keyPem,
      keyId: cleanKeyId,
      teamId: cleanTeamId,
      nowSec: Math.floor(nowMs / 1000),
    });
    jwtIssuedMs = nowMs;
    return cachedJwt;
  }

  function getClient() {
    if (client && !client.closed && !client.destroyed) {
      return client;
    }
    client = http2Impl.connect(host);
    client.on('error', () => {
      client = null;
    });
    client.on('goaway', () => {
      client = null;
    });
    return client;
  }

  return {
    isConfigured() {
      return configured;
    },

    close() {
      if (client && !client.closed) {
        client.close();
      }
      client = null;
    },

    async send(token, payload) {
      if (!configured) {
        return { ok: false, invalidToken: false, unconfigured: true, error: 'APNs not configured' };
      }

      const customData =
        payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
          ? payload.data
          : null;
      const body = JSON.stringify({
        aps: {
          alert: {
            title: payload.title,
            body: payload.body,
          },
          sound: 'default',
        },
        ...(customData ? { ...customData, body: customData } : {}),
      });

      return new Promise((resolve) => {
        let settled = false;
        const finish = (result) => {
          if (!settled) {
            settled = true;
            resolve(result);
          }
        };

        try {
          const session = getClient();
          const req = session.request({
            ':method': 'POST',
            ':path': `/3/device/${encodeURIComponent(token)}`,
            authorization: `bearer ${getJwt()}`,
            'apns-topic': cleanBundleId,
            'apns-push-type': 'alert',
            'apns-priority': '10',
            'content-type': 'application/json',
          });

          let status = 0;
          const chunks = [];

          req.setTimeout(10000, () => {
            req.close();
            finish({ ok: false, invalidToken: false, error: 'APNs request timed out' });
          });

          req.on('response', (headers) => {
            status = Number(headers[':status'] ?? 0);
          });

          req.on('data', (chunk) => {
            chunks.push(chunk);
          });

          req.on('end', () => {
            if (status >= 200 && status < 300) {
              finish({ ok: true });
              return;
            }
            const rawBody = Buffer.concat(chunks).toString('utf8');
            let reason = '';
            try {
              reason = JSON.parse(rawBody)?.reason || '';
            } catch {
              reason = rawBody;
            }
            finish({
              ok: false,
              invalidToken: status === 410 || INVALID_APNS_REASONS.has(reason),
              error: reason || `APNs HTTP ${status}`,
            });
          });

          req.on('error', (err) => {
            client = null;
            finish({
              ok: false,
              invalidToken: false,
              error: err?.message || 'APNs stream error',
            });
          });

          req.end(body);
        } catch (err) {
          client = null;
          finish({
            ok: false,
            invalidToken: false,
            error: err?.message || 'APNs connection failed',
          });
        }
      });
    },
  };
}
