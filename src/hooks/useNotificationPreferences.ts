import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  notificationService,
  NotificationTopicKey,
} from '../services/NotificationService';

export function useNotificationPreferences() {
  const snapshot = useSyncExternalStore(
    notificationService.subscribe,
    notificationService.getSnapshot,
    notificationService.getSnapshot,
  );

  const enable = useCallback(() => notificationService.enableNotifications(), []);
  const disable = useCallback(() => notificationService.disableNotifications(), []);

  const toggleEnabled = useCallback(async () => {
    if (notificationService.getSnapshot().preferences.enabled) {
      await notificationService.disableNotifications();
      return false;
    }
    return notificationService.enableNotifications();
  }, []);

  const toggleTopic = useCallback((topic: NotificationTopicKey) => {
    const current = notificationService.getSnapshot().preferences.topics;
    return notificationService.updatePreferences({
      topics: {
        ...current,
        [topic]: !current[topic],
      },
    });
  }, []);

  const toggleSchool = useCallback((slug: string) => {
    const normalized = slug.trim().toLowerCase();
    if (!normalized) return Promise.resolve(true);
    const current = notificationService.getSnapshot().preferences.schoolSlugs;
    const next = current.includes(normalized)
      ? current.filter((item) => item !== normalized)
      : [...current, normalized];
    return notificationService.updatePreferences({ schoolSlugs: next });
  }, []);

  const selectAllSchools = useCallback(() => {
    return notificationService.updatePreferences({ schoolSlugs: [] });
  }, []);

  return useMemo(
    () => ({
      ...snapshot,
      enable,
      disable,
      toggleEnabled,
      toggleTopic,
      toggleSchool,
      selectAllSchools,
    }),
    [
      snapshot,
      enable,
      disable,
      toggleEnabled,
      toggleTopic,
      toggleSchool,
      selectAllSchools,
    ],
  );
}
