export function createDispatcher({
  db,
  fcm,
  apns,
  concurrency = 10,
  logger = console,
}) {
  return {
    async dispatch({ title, body, topic = 'all', schoolSlugs = [], data = {}, dryRun = false }) {
      const devices = db.getTargetDevices({ topic, schoolSlugs });
      const targeted = devices.length;

      if (dryRun) {
        return {
          targeted,
          sent: 0,
          failed: 0,
          pruned: 0,
          skippedUnconfigured: 0,
          dryRun: true,
        };
      }

      let sent = 0;
      let failed = 0;
      let pruned = 0;
      let skippedUnconfigured = 0;
      let warnedFcm = false;
      let warnedApns = false;

      let cursor = 0;
      const workerCount = Math.min(Math.max(1, concurrency), Math.max(1, targeted));

      const worker = async () => {
        while (cursor < devices.length) {
          const idx = cursor;
          cursor += 1;
          const device = devices[idx];
          const provider = device.platform === 'ios' ? apns : fcm;

          if (!provider || !provider.isConfigured()) {
            skippedUnconfigured += 1;
            if (device.platform === 'ios' && !warnedApns) {
              warnedApns = true;
              logger?.warn?.('Skipping iOS device delivery: APNs provider not configured');
            } else if (device.platform === 'android' && !warnedFcm) {
              warnedFcm = true;
              logger?.warn?.('Skipping Android device delivery: FCM provider not configured');
            }
            continue;
          }

          const result = await provider.send(device.token, { title, body, data });
          if (result.ok) {
            sent += 1;
          } else {
            failed += 1;
            if (result.invalidToken) {
              if (db.deleteDevice(device.token)) {
                pruned += 1;
              }
            }
          }
        }
      };

      if (targeted > 0) {
        await Promise.all(Array.from({ length: workerCount }, () => worker()));
      }

      return {
        targeted,
        sent,
        failed,
        pruned,
        skippedUnconfigured,
        dryRun: false,
      };
    },
  };
}
