# Roadmap v5.5.0

Pianificazione del prossimo rilascio nativo (**iOS e Android**) di **WeBe Radio App** (`radio.webe.app`).

> [!IMPORTANT]
> Entrambe le funzionalità principali della `v5.5.0` introducono modifiche ai livelli nativi Swift/Kotlin (`Info.plist`, entitlements, listener ExoPlayer / `AVPlayer`): **richiedono una nuova build nativa EAS** e non sono distribuibili tramite solo aggiornamento OTA JS.

---

## 1. Apple CarPlay Audio App (iOS)

L'entitlement **CarPlay Audio App (`com.apple.developer.carplay-audio`)** è già stato approvato e assegnato al Team `T666R2XYBA` (`radio.webe.app`, App ID `FZFF6KNM7L`).

### Attività tecniche
- Abilitare la managed capability **CarPlay Audio App** su Apple Developer Portal per `radio.webe.app` e rigenerare il provisioning profile App Store su EAS.
- Implementare il config plugin / modulo nativo Swift con `CPTemplateApplicationSceneDelegate` e configurazione `UIApplicationSceneManifest` per la scena CarPlay (`CPTemplateApplicationSceneSessionRoleApplication`).
- Realizzare i template principali integrate con `AudioManager`:
  - **`CPTabBarTemplate`**: tab **Live Radio** (avvio/stato diretta `https://stream.webe.radio/hls/live.m3u8` + `CPNowPlayingTemplate`) e tab **Podcast / Episodi** (sfoglio categorie e puntate Strapi).
  - Aggiornamento uniforme di copertina e metadati su Lock Screen / `MPNowPlayingInfoCenter` / plancia auto.
- Verifica end-to-end su **CarPlay Simulator** e veicolo reale prima dell'invio ad App Store Review (che richiede screenshot/note CarPlay).

---

## 2. Sincronizzazione nativa metadati ICY / timed metadata (iOS e Android)

### Problema attuale
Il polling di `https://stream.webe.radio/status-json.xsl` pubblica il cambio traccia immediatamente lato server, mentre lo stream audio in riproduzione arriva sul dispositivo con un buffer di circa **15–50 secondi**: titolo, artista e copertina risultano quindi anticipati rispetto all'audio ascoltato.

La API JS di `expo-audio` (v58) non espone ancora un listener/callback per i frame di metadati temporizzati in-band decodificati da ExoPlayer e `AVPlayer`, nonostante lo stream diretto `https://stream.webe.radio/live` invii già gli header ICY (`icy-metaint: 16000`).

### Architettura target per piattaforma

- **Android (`Media3` / `ExoPlayer`)**:
  - Modulo nativo Expo / hook su `Player.Listener` (`onMediaMetadataChanged` / `onMetadata`) collegato all'istanza player attiva.
  - Estrazione dei frame `IcyInfo` in-band dallo stream `https://stream.webe.radio/live` (`icy-metaint: 16000`), già sincronizzati dal player al timestamp esatto di riproduzione dell'audio decodificato.
  - Emissione degli eventi tipizzati verso il layer JS (`NativeEventEmitter` / Expo Module event).

- **iOS (`AVPlayer`)**:
  - Modulo nativo Expo con `AVPlayerItemMetadataOutput` (`metadataOutput(_:didOutputTimedMetadataGroups:from:)`) collegato all'item in riproduzione sullo stream HLS (`https://stream.webe.radio/hls/live.m3u8`) per leggere i tag timed ID3 al momento esatto di riproduzione.
  - Verifica preventiva della presenza dei tag timed ID3 sullo stream HLS `live.m3u8`; se assenti o incompleti lato encoder HLS, prevedere fallback tramite lettura/allineamento dello stream ICY rispetto al buffer temporale di `AVPlayerItem` (`loadedTimeRanges` / offset latenza) prima di emettere l'evento verso JS.

- **Integrazione JS (`AudioEngine` / `IcecastMetadataService` / `AudioManager`)**:
  - Mantenere `https://stream.webe.radio/status-json.xsl` per **bootstrap iniziale**, **conteggio ascoltatori (`listeners`)** e **fallback** in assenza di eventi in-band.
  - Dare **precedenza agli eventi nativi in-band (iOS e Android)** per aggiornare titolo, artista, copertina (via `MediaDataRepository`), UI Player, Lock Screen / notifica Android, **Android Auto** e **Apple CarPlay** al secondo esatto in cui il brano cambia in cuffia/auto.
  - Copertura con unit test su priorità eventi nativi vs fallback polling e gestione transizioni live/podcast.

---

## 3. Checklist rilascio nativo `v5.5.0`

- [ ] Aggiornare in `app.json` versione app (`"5.5.0"`), `ios.buildNumber` e `android.versionCode`.
- [ ] Verificare tipi, unit test e prebuild CNG pulito (`npx tsc --noEmit && npx jest` + check fingerprint iOS e Android).
- [ ] Eseguire build EAS `production` per **iOS** e **Android** con profilo credenziali aggiornato (includendo CarPlay capability per iOS).
- [ ] Verificare su dispositivi fisici iOS (TestFlight + CarPlay) e Android (Google Play + Android Auto) la sincronizzazione audio/metadati durante più cambi traccia consecutivi.
- [ ] Pubblicare su App Store Connect e Google Play Console.
