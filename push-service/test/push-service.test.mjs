import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { EventEmitter } from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../src/app.mjs';
import { PushDatabase } from '../src/db.mjs';
import { createDispatcher } from '../src/dispatcher.mjs';
import { createApnsJwt, createApnsProvider } from '../src/providers/apns.mjs';
import { createFcmProvider, createServiceAccountJwt } from '../src/providers/fcm.mjs';
import { resolveStrapiWebhookNotification } from '../src/strapi.mjs';

test('PushDatabase stores devices, filters by topic and schoolSlugs, and deduplicates events', () => {
  const db = new PushDatabase(':memory:');
  db.upsertDevice({
    token: 'tok-all',
    platform: 'android',
    topics: { episodes: true, news: true, live: true },
    schoolSlugs: [],
  });
  db.upsertDevice({
    token: 'tok-marconi',
    platform: 'ios',
    topics: { episodes: true, news: false, live: true },
    schoolSlugs: ['ITT-Marconi'],
  });
  db.upsertDevice({
    token: 'tok-disabled',
    platform: 'android',
    enabled: false,
    topics: { episodes: true, news: true, live: true },
    schoolSlugs: [],
  });

  assert.equal(db.countEnabledDevices(), 2);

  // Episode for itt-marconi matches global + itt-marconi
  const epTargets = db.getTargetDevices({
    topic: 'episodes',
    schoolSlugs: ['itt-marconi'],
  });
  assert.deepEqual(
    epTargets.map((d) => d.token).sort(),
    ['tok-all', 'tok-marconi'],
  );

  // Episode for another school matches only device following all schools
  const otherSchoolTargets = db.getTargetDevices({
    topic: 'episodes',
    schoolSlugs: ['don-milani'],
  });
  assert.deepEqual(
    otherSchoolTargets.map((d) => d.token),
    ['tok-all'],
  );

  // News topic skips tok-marconi (topic_news = 0)
  const newsTargets = db.getTargetDevices({ topic: 'news' });
  assert.deepEqual(
    newsTargets.map((d) => d.token),
    ['tok-all'],
  );

  // Deduplication check
  assert.equal(db.hasSent('episode:abc'), false);
  db.recordSent('episode:abc', 'episode', 'Nuovo episodio', 2);
  assert.equal(db.hasSent('episode:abc'), true);

  db.close();
});

test('JWT signing helpers generate valid RS256 and ES256 JWTs', () => {
  const rsa = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const fcmJwt = createServiceAccountJwt(
    { client_email: 'push@example.iam.gserviceaccount.com', private_key: rsa.privateKey },
    1700000000,
  );
  assert.equal(fcmJwt.split('.').length, 3);
  const fcmHeader = JSON.parse(Buffer.from(fcmJwt.split('.')[0], 'base64url').toString('utf8'));
  assert.equal(fcmHeader.alg, 'RS256');

  const ec = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const apnsJwt = createApnsJwt({
    keyPem: ec.privateKey,
    keyId: 'KEY1234567',
    teamId: 'T666R2XYBA',
    nowSec: 1700000000,
  });
  assert.equal(apnsJwt.split('.').length, 3);
  const apnsHeader = JSON.parse(Buffer.from(apnsJwt.split('.')[0], 'base64url').toString('utf8'));
  assert.equal(apnsHeader.alg, 'ES256');
  assert.equal(apnsHeader.kid, 'KEY1234567');
});

test('resolveStrapiWebhookNotification ignores non-publish events and enriches episode schools from Strapi', async () => {
  assert.equal(
    await resolveStrapiWebhookNotification({ event: 'entry.update', model: 'episode', entry: { id: 1 } }),
    null,
  );

  let requestedUrl = '';
  const result = await resolveStrapiWebhookNotification(
    {
      event: 'entry.publish',
      model: 'episode',
      entry: {
        documentId: 'doc-123',
        title: 'Speciale Robotica',
        slug: 'speciale-robotica',
        publishedAt: '2026-12-10T10:00:00Z',
      },
    },
    {
      strapiPublicUrl: 'https://api.webe.radio',
      fetchImpl: async (url) => {
        requestedUrl = url;
        return new Response(
          JSON.stringify({
            data: [
              {
                schools: [{ slug: 'itt-marconi', short_name: 'ITT Marconi' }],
                podcast: { schools: [] },
              },
            ],
          }),
          { status: 200 },
        );
      },
    },
  );

  assert.match(requestedUrl, /^https:\/\/api\.webe\.radio\/api\/episodes\?filters\[slug\]\[\$eq\]=speciale-robotica/);
  assert.equal(result.eventKey, 'episode:doc-123');
  assert.equal(result.topic, 'episodes');
  assert.deepEqual(result.schoolSlugs, ['itt-marconi']);
  assert.equal(result.title, 'Nuovo episodio · ITT Marconi');
  assert.equal(result.body, 'Speciale Robotica');
  assert.deepEqual(result.data, { type: 'episode', slug: 'speciale-robotica' });

  const postNotification = await resolveStrapiWebhookNotification({
    event: 'entry.publish',
    model: 'post',
    entry: {
      documentId: 'post-9',
      title: 'Finale Voci di Pace',
      slug: 'finale-voci-di-pace',
      publishedAt: '2026-12-10T11:00:00Z',
    },
  });
  assert.equal(postNotification.topic, 'news');
  assert.equal(postNotification.title, 'Nuova notizia · WeBe Radio');
  assert.deepEqual(postNotification.data, { type: 'news', slug: 'finale-voci-di-pace' });
});

test('resolveStrapiWebhookNotification ignores podcast.schools and uses only episode schools', async () => {
  const inlineResult = await resolveStrapiWebhookNotification({
    event: 'entry.publish',
    model: 'episode',
    entry: {
      documentId: 'doc-potpourri-1',
      title: 'Alt-Rock-Café: oltre le urla',
      slug: 'alt-rock-cafe',
      publishedAt: '2026-12-10T10:00:00Z',
      schools: [{ slug: 'maffei', short_name: 'Liceo Maffei' }],
      podcast: {
        schools: [
          { slug: 'maffei', short_name: 'Liceo Maffei' },
          { slug: 'itt-marconi', short_name: 'ITT Marconi' },
        ],
      },
    },
  });

  assert.deepEqual(inlineResult.schoolSlugs, ['maffei']);
  assert.equal(inlineResult.title, 'Nuovo episodio · Liceo Maffei');

  let enrichedUrl = '';
  const enrichedResult = await resolveStrapiWebhookNotification(
    {
      event: 'entry.publish',
      model: 'episode',
      entry: {
        documentId: 'doc-potpourri-2',
        title: 'Alt-Rock-Café: oltre le urla',
        slug: 'alt-rock-cafe-2',
        publishedAt: '2026-12-10T10:05:00Z',
      },
    },
    {
      strapiPublicUrl: 'https://api.webe.radio',
      fetchImpl: async (url) => {
        enrichedUrl = url;
        return new Response(
          JSON.stringify({
            data: [
              {
                schools: [{ slug: 'maffei', short_name: 'Liceo Maffei' }],
                podcast: {
                  schools: [
                    { slug: 'maffei', short_name: 'Liceo Maffei' },
                    { slug: 'itt-marconi', short_name: 'ITT Marconi' },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      },
    },
  );

  assert.doesNotMatch(enrichedUrl, /podcast.*schools/);
  assert.deepEqual(enrichedResult.schoolSlugs, ['maffei']);
  assert.equal(enrichedResult.title, 'Nuovo episodio · Liceo Maffei');
});

test('resolveStrapiWebhookNotification maps live-alert publish events to topic live', async () => {
  const liveNotification = await resolveStrapiWebhookNotification({
    event: 'entry.publish',
    uid: 'api::live-alert.live-alert',
    model: 'live-alert',
    entry: {
      documentId: 'live-doc-1',
      title: 'Assemblea in diretta',
      message: 'Seguici ora!',
      publishedAt: '2026-12-14T08:00:00Z',
    },
  });

  assert.deepEqual(liveNotification, {
    eventKey: 'live-alert:live-doc-1',
    model: 'live-alert',
    topic: 'live',
    schoolSlugs: [],
    title: 'Assemblea in diretta',
    body: 'Seguici ora!',
    data: { type: 'live' },
  });

  const fallbackLive = await resolveStrapiWebhookNotification({
    event: 'entry.publish',
    model: 'live-alert',
    entry: {
      id: 42,
      title: '  ',
      message: '',
      publishedAt: '2026-12-14T08:00:00Z',
    },
  });
  assert.equal(fallbackLive.eventKey, 'live-alert:42');
  assert.equal(fallbackLive.topic, 'live');
  assert.equal(fallbackLive.title, 'Diretta speciale · WeBe Radio');
  assert.equal(fallbackLive.body, 'Siamo in diretta su WeBe Radio!');
  assert.deepEqual(fallbackLive.data, { type: 'live' });

  assert.equal(
    await resolveStrapiWebhookNotification({
      event: 'entry.create',
      model: 'live-alert',
      entry: { id: 43, title: 'Draft', message: 'Draft' },
    }),
    null,
  );
  assert.equal(
    await resolveStrapiWebhookNotification({
      event: 'entry.publish',
      model: 'live-alert',
      entry: { id: 44, title: 'Unpublished', message: 'Nope', publishedAt: null },
    }),
    null,
  );
});

test('HTTP server validates auth, registers devices, deduplicates webhooks, handles dry-run, and prunes dead tokens', async () => {
  const db = new PushDatabase(':memory:');
  const sentCalls = [];
  const fcm = {
    isConfigured: () => true,
    async send(token, payload) {
      sentCalls.push({ platform: 'android', token, payload });
      if (token === 'dead-android-token') {
        return { ok: false, invalidToken: true, error: 'UNREGISTERED' };
      }
      return { ok: true };
    },
  };
  const apns = {
    isConfigured: () => false,
    async send() {
      return { ok: false, invalidToken: false, error: 'APNs not configured' };
    },
  };

  const dispatcher = createDispatcher({ db, fcm, apns, logger: { warn() {} } });
  const server = createApp({
    db,
    dispatcher,
    fcm,
    apns,
    config: {
      strapiPublicUrl: 'https://api.webe.radio',
      webhookSecret: 'webhook-secret-xyz',
      adminToken: 'admin-token-abc',
    },
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Unauthorized webhook rejected
    const badWebhook = await fetch(`${baseUrl}/webhooks/strapi`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-webhook-secret': 'wrong' },
      body: JSON.stringify({}),
    });
    assert.equal(badWebhook.status, 401);

    // Register devices
    for (const token of ['good-android-token', 'dead-android-token']) {
      const reg = await fetch(`${baseUrl}/v1/devices`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          token,
          platform: 'android',
          topics: { episodes: true, news: true, live: true },
          schoolSlugs: [],
        }),
      });
      assert.equal(reg.status, 200);
    }

    const health = await (await fetch(`${baseUrl}/health`)).json();
    assert.equal(health.devices, 2);

    // Dry-run admin broadcast
    const dryRes = await (
      await fetch(`${baseUrl}/admin/broadcast`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer admin-token-abc',
        },
        body: JSON.stringify({
          title: 'Diretta Speciale',
          body: 'Siamo in onda!',
          topic: 'live',
          dryRun: true,
        }),
      })
    ).json();
    assert.equal(dryRes.targeted, 2);
    assert.equal(dryRes.sent, 0);
    assert.equal(sentCalls.length, 0);

    // Webhook publish sends once & prunes dead token
    const webhookRes = await (
      await fetch(`${baseUrl}/webhooks/strapi`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-webhook-secret': 'webhook-secret-xyz',
        },
        body: JSON.stringify({
          event: 'entry.publish',
          model: 'post',
          entry: {
            documentId: 'post-77',
            title: 'Nuovo articolo',
            slug: 'nuovo-articolo',
            publishedAt: '2026-12-10T12:00:00Z',
          },
        }),
      })
    ).json();
    assert.equal(webhookRes.sent, 1);
    assert.equal(webhookRes.pruned, 1);

    // Duplicate webhook is ignored
    const dupRes = await (
      await fetch(`${baseUrl}/webhooks/strapi`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-webhook-secret': 'webhook-secret-xyz',
        },
        body: JSON.stringify({
          event: 'entry.publish',
          model: 'post',
          entry: {
            documentId: 'post-77',
            title: 'Nuovo articolo',
            slug: 'nuovo-articolo',
            publishedAt: '2026-12-10T12:00:00Z',
          },
        }),
      })
    ).json();
    assert.equal(dupRes.duplicate, true);
    assert.equal(sentCalls.length, 2);

    const healthAfter = await (await fetch(`${baseUrl}/health`)).json();
    assert.equal(healthAfter.devices, 1);

    // Delete remaining token
    const delRes = await fetch(`${baseUrl}/v1/devices`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'good-android-token' }),
    });
    assert.equal(delRes.status, 200);
    assert.equal((await (await fetch(`${baseUrl}/health`)).json()).devices, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

test('Unconfigured FCM and APNs providers return graceful unconfigured errors without throwing', async () => {
  const fcm = createFcmProvider({ serviceAccountPath: '/nonexistent/sa.json' });
  const apns = createApnsProvider({ keyPath: '/nonexistent/key.p8' });
  assert.equal(fcm.isConfigured(), false);
  assert.equal(apns.isConfigured(), false);
  assert.equal((await fcm.send('tok', { title: 'a', body: 'b' })).unconfigured, true);
  assert.equal((await apns.send('tok', { title: 'a', body: 'b' })).unconfigured, true);
});

test('FCM and APNs providers exchange/sign tokens and map invalidToken on UNREGISTERED/410', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'weberadio-push-test-'));
  try {
    const rsa = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const saPath = join(dir, 'sa.json');
    writeFileSync(
      saPath,
      JSON.stringify({
        project_id: 'webe-radio-415421',
        client_email: 'push@webe-radio-415421.iam.gserviceaccount.com',
        private_key: rsa.privateKey,
      }),
    );

    let fcmCalls = 0;
    const fcm = createFcmProvider({
      serviceAccountPath: saPath,
      fetchImpl: async (url) => {
        if (url === 'https://oauth2.googleapis.com/token') {
          return new Response(
            JSON.stringify({ access_token: 'ya29.mock', expires_in: 3600 }),
            { status: 200 },
          );
        }
        fcmCalls += 1;
        if (fcmCalls === 1) {
          return new Response(JSON.stringify({ name: 'projects/webe/messages/1' }), { status: 200 });
        }
        return new Response(
          JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }),
          { status: 404 },
        );
      },
    });
    assert.equal(fcm.isConfigured(), true);
    assert.deepEqual(await fcm.send('tok1', { title: 'Hi', body: 'World', data: { slug: 'a' } }), { ok: true });
    const fcmDead = await fcm.send('tok2', { title: 'Hi', body: 'World' });
    assert.equal(fcmDead.ok, false);
    assert.equal(fcmDead.invalidToken, true);

    const ec = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const p8Path = join(dir, 'apns.p8');
    writeFileSync(p8Path, ec.privateKey);

    let apnsCall = 0;
    const sentBodies = [];
    const fakeHttp2 = {
      connect() {
        const session = new EventEmitter();
        session.closed = false;
        session.destroyed = false;
        session.close = () => {
          session.closed = true;
        };
        session.request = () => {
          apnsCall += 1;
          const callNum = apnsCall;
          const req = new EventEmitter();
          req.setTimeout = () => {};
          req.close = () => {};
          req.end = (rawBody) => {
            if (typeof rawBody === 'string' && callNum === 1) {
              sentBodies.push(JSON.parse(rawBody));
            }
            queueMicrotask(() => {
              if (callNum === 1) {
                req.emit('response', { ':status': 200 });
                req.emit('end');
              } else {
                req.emit('response', { ':status': 410 });
                req.emit('data', Buffer.from(JSON.stringify({ reason: 'Unregistered' })));
                req.emit('end');
              }
            });
          };
          return req;
        };
        return session;
      },
    };

    const apns = createApnsProvider({
      keyPath: p8Path,
      keyId: 'KEY1234567',
      teamId: 'T666R2XYBA',
      bundleId: 'radio.webe.app',
      http2Impl: fakeHttp2,
    });
    assert.equal(apns.isConfigured(), true);
    assert.deepEqual(await apns.send('ios1', { title: 'Hi', body: 'World', data: { type: 'live' } }), { ok: true });
    assert.equal(sentBodies.length, 1);
    assert.equal(sentBodies[0].aps.alert.title, 'Hi');
    assert.equal(sentBodies[0].type, 'live');
    assert.deepEqual(sentBodies[0].body, { type: 'live' });
    const apnsDead = await apns.send('ios2', { title: 'Hi', body: 'World' });
    assert.equal(apnsDead.ok, false);
    assert.equal(apnsDead.invalidToken, true);
    apns.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
