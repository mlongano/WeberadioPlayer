import { createSign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

function toBase64Url(input) {
  return Buffer.from(input).toString('base64url');
}

export function createServiceAccountJwt(
  serviceAccount,
  nowSec = Math.floor(Date.now() / 1000),
) {
  if (!serviceAccount?.client_email || !serviceAccount?.private_key) {
    throw new Error('Invalid FCM service account credentials');
  }
  const header = toBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = toBase64Url(
    JSON.stringify({
      iss: serviceAccount.client_email,
      scope: FCM_SCOPE,
      aud: GOOGLE_TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const unsigned = `${header}.${payload}`;
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const signature = signer.sign(serviceAccount.private_key, 'base64url');
  return `${unsigned}.${signature}`;
}

function loadServiceAccount(serviceAccountPath, logger) {
  if (!serviceAccountPath || !existsSync(serviceAccountPath)) {
    return null;
  }
  try {
    const raw = JSON.parse(readFileSync(serviceAccountPath, 'utf8'));
    if (
      typeof raw?.client_email === 'string' &&
      typeof raw?.private_key === 'string' &&
      typeof raw?.project_id === 'string'
    ) {
      return {
        client_email: raw.client_email,
        private_key: raw.private_key,
        project_id: raw.project_id,
      };
    }
    logger?.warn?.('FCM service account JSON is missing client_email, private_key, or project_id');
  } catch (err) {
    logger?.warn?.(`Failed to read FCM service account JSON: ${err.message}`);
  }
  return null;
}

function stringifyDataPayload(data) {
  const result = {};
  if (!data || typeof data !== 'object') return result;
  for (const [key, value] of Object.entries(data)) {
    if (value !== undefined && value !== null) {
      result[key] = String(value);
    }
  }
  return result;
}

function isInvalidFcmTokenError(status, bodyJson) {
  if (status === 404) return true;
  const details = bodyJson?.error?.details;
  if (Array.isArray(details)) {
    for (const detail of details) {
      if (detail?.errorCode === 'UNREGISTERED') return true;
    }
  }
  const errStatus = bodyJson?.error?.status;
  const errMsg = String(bodyJson?.error?.message ?? '').toLowerCase();
  if (errStatus === 'UNREGISTERED') return true;
  if (errStatus === 'INVALID_ARGUMENT' && errMsg.includes('registration token')) {
    return true;
  }
  return false;
}

export function createFcmProvider({
  serviceAccountPath,
  fetchImpl = globalThis.fetch,
  logger = console,
} = {}) {
  const account = loadServiceAccount(serviceAccountPath, logger);
  let cachedToken = null;
  let expiresAtMs = 0;

  async function getAccessToken() {
    if (cachedToken && Date.now() < expiresAtMs - 5 * 60 * 1000) {
      return cachedToken;
    }
    const assertion = createServiceAccountJwt(account);
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    });
    const res = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.access_token) {
      throw new Error(json?.error_description || json?.error || `OAuth HTTP ${res.status}`);
    }
    cachedToken = json.access_token;
    const ttlSec = typeof json.expires_in === 'number' ? json.expires_in : 3600;
    expiresAtMs = Date.now() + ttlSec * 1000;
    return cachedToken;
  }

  async function sendOnce(token, payload) {
    const accessToken = await getAccessToken();
    const endpoint = `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`;
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          token,
          notification: {
            title: payload.title,
            body: payload.body,
          },
          data: stringifyDataPayload(payload.data),
          android: {
            notification: {
              channel_id: 'weberadio-default',
              color: '#6750a4',
            },
          },
        },
      }),
    });
    const json = await res.json().catch(() => ({}));
    return { res, json };
  }

  return {
    isConfigured() {
      return Boolean(account);
    },

    async send(token, payload) {
      if (!account) {
        return { ok: false, invalidToken: false, unconfigured: true, error: 'FCM not configured' };
      }
      try {
        let { res, json } = await sendOnce(token, payload);
        if (res.status === 401) {
          cachedToken = null;
          expiresAtMs = 0;
          ({ res, json } = await sendOnce(token, payload));
        }
        if (res.ok) {
          return { ok: true };
        }
        return {
          ok: false,
          invalidToken: isInvalidFcmTokenError(res.status, json),
          error: json?.error?.message || `FCM HTTP ${res.status}`,
        };
      } catch (err) {
        return {
          ok: false,
          invalidToken: false,
          error: err?.message || 'FCM request failed',
        };
      }
    },
  };
}
