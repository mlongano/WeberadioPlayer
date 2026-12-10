import { createApp } from './app.mjs';
import { PushDatabase } from './db.mjs';
import { createDispatcher } from './dispatcher.mjs';
import { createApnsProvider } from './providers/apns.mjs';
import { createFcmProvider } from './providers/fcm.mjs';

const port = Number(process.env.PORT || 4100);
const dbPath = process.env.DB_PATH || '/data/push.db';

const db = new PushDatabase(dbPath);
const fcm = createFcmProvider({
  serviceAccountPath:
    process.env.FCM_SERVICE_ACCOUNT_PATH || '/secrets/fcm-service-account.json',
});
const apns = createApnsProvider({
  keyPath: process.env.APNS_KEY_PATH || '/secrets/apns-key.p8',
  keyId: process.env.APNS_KEY_ID || '',
  teamId: process.env.APNS_TEAM_ID || '',
  bundleId: process.env.APNS_BUNDLE_ID || 'radio.webe.app',
  env: process.env.APNS_ENV || 'production',
});

const dispatcher = createDispatcher({ db, fcm, apns });
const server = createApp({
  db,
  dispatcher,
  fcm,
  apns,
  config: {
    strapiPublicUrl: process.env.STRAPI_PUBLIC_URL || 'https://api.webe.radio',
    webhookSecret: process.env.PUSH_WEBHOOK_SECRET || '',
    adminToken: process.env.PUSH_ADMIN_TOKEN || '',
  },
});

server.listen(port, '0.0.0.0', () => {
  console.log(
    `WeBe Radio Push Service listening on 0.0.0.0:${port} (FCM=${fcm.isConfigured()}, APNs=${apns.isConfigured()})`,
  );
});

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down...`);
  apns.close();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
