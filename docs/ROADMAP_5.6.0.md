# Roadmap v5.6.0

Prossima versione per App Store e Google Play. Contiene solo ciò che non si può distribuire via OTA. Bozza del 25/12/2026, da approvare.

Punto di partenza: App Store 5.5.0 (build 2.7.0), Android 5.5.1 (versionCode 45).

## 1. Volume collegato al telefono

Oggi il cursore regola solo il volume interno dell'app, che si somma a quello del telefono.

- **Android:** `modules/webe-audio-bridge` legge e imposta `STREAM_MUSIC` e avvisa JS quando cambia (tasti laterali compresi). Il cursore resta quello attuale.
- **iOS:** Apple non permette alle app di impostare il volume di sistema. Si usa il suo cursore, `MPVolumeView`, come vista nativa colorata con il tema. Non funziona nel simulatore: va provato sull'iPad.
- Il volume interno resta fisso a 1, salvo `LIVE_GAIN` sulla diretta.
- Se il modulo nativo manca (web, Expo Go) resta il cursore di oggi.

## 2. Diretta in auto allo stesso livello dei podcast

Stesso −10 dB già usato nell'app (`LIVE_GAIN`), solo sulla diretta.

- **CarPlay:** `player.volume` in `playLive` / `playEpisode` (`WeBeCarPlayPlayer.swift`).
- **Android Auto:** `exoPlayer.volume` al cambio di elemento (`WeBeAutoMediaService.kt`).

## 3. Filtri di CarPlay

Già scritti (commit `465ca31`, `d80071a`): nascondono podcast, scuole ed episodi senza audio. Basta la nuova build iOS.

## 4. Manutenzione

- Aggiornare i pacchetti Expo segnalati da `npx expo install --check` (`expo-router` passa a 58.1).

## 5. Proposte, da confermare

- **Icona delle notifiche Android:** `expo-notifications` non ha `icon`, quindi Android ricava la sagoma dal logo, che è quasi tutto opaco: probabile quadrato pieno. Verificare e usare un'icona bianca su trasparente.
- **Schermata di avvio scura:** oggi è sempre bianca, anche con tema scuro o di Natale. Aggiungere la variante `dark` di `expo-splash-screen` (segue il telefono, non il tema scelto nell'app).

## Rilascio

1. Codice, test automatici, `tsc`, prebuild pulito.
2. Versione `5.6.0`, iOS `buildNumber` 2.8.0; il `versionCode` Android lo aumenta EAS da solo (45 → 46).
3. Build di prova: TestFlight sull'iPad, test interno di Google Play sul Pixel.
4. Prove: volume con tasti e cursore, Bluetooth, blocco schermo, passaggio podcast → diretta, notifiche, CarPlay e Android Auto.
5. Pubblicazione negli store, solo dopo l'ok.

Dopo l'uscita, gli OTA da `main` arrivano solo a chi ha la 5.6.0. Finché molti restano sulla 5.5.x, le correzioni importanti vanno pubblicate anche per quelle versioni.
