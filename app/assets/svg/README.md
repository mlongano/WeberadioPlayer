# WeBe Radio: logo e icone

Le icone nuove servono all'app dalla versione 5.6.0. Il logo ufficiale resta `logo-originale.svg`, nato da un contest tra studenti: si usa sul sito, nei materiali e dentro l'app.

## Perché un'icona diversa dal logo

Il logo funziona in grande. Come icona sul telefono aveva quattro problemi:

- i telefoni Android con le icone tonde lo tagliavano ai lati;
- le linee sottili si perdevano alle dimensioni reali;
- ai lati l'azzurro delle cuffie era poco leggibile sul blu notte;
- l'arco largo e basso, dentro un cerchio, sembrava schiacciato.

Abbiamo scartato un simbolo nuovo, per esempio le barre audio: è generico, lo usano molte app e non è più il nostro logo. L'icona tiene quindi tutti gli elementi originali: cuffie, onde, "WeBe" e "RADIO".

## Cosa è cambiato

| Modifica | Motivo |
|---|---|
| Logo più piccolo nell'icona Android | Resta intero in qualunque forma di ritaglio, anche tonda |
| Archetto a semicerchio con i lati dritti | Riempie meglio il cerchio e somiglia a una cuffia vera. Stirare tutto il logo in altezza dava una campana |
| Linee di cuffie e "RADIO" più spesse | Si leggono in piccolo |
| "WeBe" più grande del 12%, ma non più spesso | Riempie lo spazio sotto l'arco. Ingrossate, le lettere si impastavano |
| Sfondo dal blu notte `#28334F` a un blu sfumato, `#28599E` → `#1A3462` | L'icona si riconosce tra le altre, con tema chiaro e scuro |
| Cuffie bianche al centro e azzurre ai lati, "RADIO" azzurro più chiaro | Riprende le sfumature originali e distingue le cuffie dalla scritta |

Forma e disposizione di "RADIO" e delle onde sono quelle del logo.

## Contrasto

Rapporto con lo sfondo nel punto peggiore, calcolato con la formula WCAG. Le soglie sono 4,5 per il testo e 3 per la grafica; i loghi sono esenti, ma le abbiamo usate come riferimento.

| | Logo originale | Icona |
|---|---|---|
| Cuffie | 2,5 | 4,7 |
| "RADIO" | 6,7 | 6,6 |
| "WeBe" | 12,4 | 8,5 |

## I file

| File | Uso |
|---|---|
| `logo-originale.svg` | Logo ufficiale, con gli angoli già smussati |
| `icona-android.svg` | Icona completa, in versione tonda |
| `icona-android-sfondo.svg` | Livello di sfondo: solo il blu, senza logo |
| `icona-android-primo-piano.svg` | Livello del logo, trasparente intorno |
| `icona-android-un-colore.svg` | Sagoma per la Home a un colore, che la ricolora |
| `icona-iphone-ipad.svg` | Icona per iPhone e iPad |
| `icona-iphone-ipad-scura.svg` | Home scura: senza sfondo, lo mette il sistema |
| `icona-iphone-ipad-colorata.svg` | Home colorata: in grigi, il colore lo mette il sistema |
| `icona-google-play.svg` | Pagina di Google Play, da esportare in PNG 512 × 512 |
| `icona-notifiche.svg` | Notifiche Android e Android Auto |

**Angoli vivi.** Le icone per iPhone, iPad e Google Play sono quadrate perché gli angoli li arrotondano Apple e Google. Smussandoli prima, le due curve non combacerebbero.

**Livelli Android.** Il telefono sovrappone sfondo e primo piano e li ritaglia nella sua forma. È visibile solo la parte centrale: per questo lì il logo sembra piccolo.

**Notifiche.** Android usa solo la sagoma, larga circa 24 punti. Le scritte non si leggerebbero, quindi restano le cuffie, con le onde ingrandite per distinguerle.

**File che sembrano vuoti.** `primo-piano` e `scura` hanno il logo chiaro su fondo trasparente: vanno aperti su uno sfondo scuro.

## Modificare le icone

Le scritte sono tracciati: non serve installare il font. Per l'app le icone si generano con due script, da eseguire in quest'ordine:

1. `python3 scripts/make-brand-assets.py` crea i PNG usati dall'app;
2. `uv run scripts/make-brand-svg.py` crea questi SVG, tranne `logo-originale.svg`.
