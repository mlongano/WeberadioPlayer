# WeBe Radio Push Service

Microservizio Docker self-hosted per le notifiche push opt-in di **WeBe Radio**:
- riceve la registrazione dei token nativi FCM (Android) e APNs (iOS) da `https://api.webe.radio/push/v1/devices`;
- salva token e preferenze utente in SQLite (`/data/push.db`) senza account né tracking esterni;
- riceve in locale i webhook `entry.publish` di Strapi (`episode`, `post` e `live-alert` / *Notifica Diretta*) su `http://127.0.0.1:4100/webhooks/strapi`;
- invia direttamente verso **FCM HTTP v1** e **APNs HTTP/2**, ripulendo automaticamente i token scaduti/disinstallati.

## Configurazione iniziale credenziali (una tantum)

1. **Android (FCM HTTP v1)** — Su Google Cloud / Firebase Console (progetto `webe-radio-415421`):
   - aggiungi Firebase al progetto esistente e registra l'app Android `radio.webe.app`;
   - scarica il file JSON delle credenziali Service Account (con ruolo *Firebase Cloud Messaging API Admin*) e copialo in `secrets/fcm-service-account.json` (permessi leggibili dal container).
2. **iOS (APNs HTTP/2)** — Su Apple Developer (`T666R2XYBA`):
   - in *Certificates, Identifiers & Profiles → Keys* crea una chiave con **Apple Push Notifications service (APNs)**;
   - copia il file `.p8` in `secrets/apns-key.p8` e imposta `APNS_KEY_ID` in `.env` (`APNS_TEAM_ID=T666R2XYBA`, `APNS_BUNDLE_ID=radio.webe.app`).
3. Riavvia il container per attivare le credenziali:
   ```bash
   docker compose restart
   curl -fsS http://127.0.0.1:4100/health
   ```

## Invio manuale di un avviso live

Le notifiche live (`topic: live`) possono essere inviate direttamente da **Strapi Admin** (*Content Manager → Notifica Diretta → Publish*) oppure manualmente da riga di comando:

```bash
./scripts/send-live-alert.sh --dry-run "WeBe Radio Live" "Speciale Assemblea d'Istituto in diretta!"
./scripts/send-live-alert.sh "WeBe Radio Live" "Speciale Assemblea d'Istituto in diretta!"
```
