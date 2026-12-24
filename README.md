# Cemento

La natura ha avuto la sua occasione. Scegli un luogo vero sul mappamondo, scendi a terra e cementificalo.

## Avvio

```bash
npm install
npm run dev        # sviluppo
npm test           # test della logica
npm run build      # produce dist/
npm run deploy     # build e pubblicazione su Cloudflare (chiede l'accesso la prima volta)
```

È un sito statico: nessun backend, nessuna chiave. Su Cloudflare si può anche collegare il repository, con comando di build `npm run build` e comando di deploy `npx wrangler deploy`.

## Comandi

| | Computer | Telefono |
|---|---|---|
| Usa lo strumento | tasto sinistro | un dito |
| Ruota e zoom | tasto destro, rotella | due dita |
| Sposta la vista | `WASD`, frecce o tasto centrale | strumento Esplora |
| Gira la vista | `Q` `E` | due dita |
| Strumenti | `1` `2` `3` `4` | pulsanti |
| Getto più largo o stretto | `+` `-` | cursore |
| Ruota la prossima opera | `R` | |
| Annulla | `Ctrl+Z` | pulsante |

## Fonti dei dati

| Dato | Fonte |
|---|---|
| Foto satellitari | Esri World Imagery |
| Edifici, strade, acqua | OpenStreetMap tramite OpenFreeMap |
| Rilievo | Terrain Tiles (Mapzen) su AWS |
| Ricerca dei luoghi | Nominatim |
| Texture della Terra | NASA GIBS (Blue Marble, Black Marble); nuvole, rilievo e acque dal pacchetto three-globe |

**Foto satellitari:** il sommario delle condizioni Esri richiede un abbonamento ArcGIS Online o software Esri. Prima di una diffusione ampia conviene usare un account ArcGIS o un altro fornitore. La fonte si cambia senza toccare il codice, alla build:

```bash
VITE_IMAGERY_URL="https://esempio.it/{z}/{x}/{y}.jpg" VITE_IMAGERY_CREDIT="Nome fornitore" npm run build
```

Va aggiunto anche il nuovo dominio a `connect-src` in `public/_headers`. Una chiave messa qui è visibile a tutti: va limitata al dominio del gioco.

## Com'è fatto

- `src/globe` mappamondo e discesa
- `src/world` terreno, edifici, alberi, opere, cielo. `mask.ts` è l'unica fonte di verità su dove c'è cemento: la leggono tutti gli shader
- `src/game` materiali, opere, gradi, notizie, salvataggi
- `src/ui` interfaccia, certificato, installazione come app

La partita è un elenco di operazioni: annullare significa rigiocarla senza l'ultima.
