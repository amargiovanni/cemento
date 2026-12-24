# Cemento — design

**Stato:** approvato in conversazione il 2026-12-24.

## Intento
Gioco-regalo per un geometra che scherza dicendo che il cemento è meglio della natura.
Deve far ridere nel primo minuto e sembrare vero. È un giocattolo, non una sfida: non si perde.

## Obiettivi
- **Mappamondo** realistico (atmosfera, nuvole, luci notturne, stelle). Ricerca di un luogo o clic, poi tuffo senza stacchi.
- **Cantiere** sul luogo vero: foto satellitare, rilievo, edifici, alberi, acqua, traffico.
- **Dove:** pennello, poligono (vertici, area, perimetro), tutto.
- **Con cosa:** calcestruzzo liscio, cemento armato a vista, asfalto, autobloccanti, Cemento Premium lucidato.
- **Come:** colata, parcheggio, palazzoni, capannoni, rotonda con monumento al geometra, svincolo, diga.
- **Spettacolo:** il cemento si espande fresco e asciuga, gli alberi fanno pop, i palazzi crescono, gru, polvere, suoni.
- **Umorismo:** statistiche, gradi da *Praticante* a *Sua Eminenza Grigia*, notizie finte.
- **Finale:** prima/dopo e Certificato di Avvenuta Cementificazione in PNG.

## Vincoli
- Sito statico, nessun backend, nessun account, nessuna chiave. Pubblicazione su Cloudflare (max 25 MiB per file).
- Salvataggi nel browser. Ottimizzato per computer, usabile da telefono.
- Nominatim: ricerca solo su invio, mai a ogni tasto, max 1 richiesta/s, attribuzione visibile.

## Non obiettivi
Multiplayer, 3D fotografico di Google, camminata a livello strada, economia di gioco.

## Approcci valutati
1. **Three.js con mondo proprio (scelto):** pieno controllo su materiali e animazioni; più codice.
2. MapLibre + layer 3D: mappa pronta, ma resa da mappa e shader difficili da innestare.
3. Google Photorealistic 3D Tiles/Cesium: più fotografico, ma chiave a pagamento e città non modificabile.

## Scelte del costruttore
- Area giocabile: 16×16 tile z17 (circa 3,6 km di lato in Italia), con paesaggio non giocabile attorno.
- Maschera di colata 2048² letta dagli shader: terreno, edifici e alberi reagiscono alla stessa sorgente.
- App installabile (richiesta in corso d’opera): istruzioni per dispositivo in primo piano alla prima apertura.
- Partita salvata come elenco di operazioni riproducibili: annulla = rigioca senza l'ultima.
