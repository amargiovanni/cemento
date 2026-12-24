import type { BuildId } from './catalog';

const GENERIC = [
  'I piccioni di {l} proclamano lo stato di agitazione: «Non sappiamo più dove non atterrare».',
  '{l}, ultimo filo d’erba avvistato in centro. Transennata la zona.',
  'Un lombrico di {l} chiede asilo politico al comune limitrofo.',
  'Betoniera eletta cittadina onoraria di {l} con voto unanime.',
  'Sondaggio a {l}: il 97% preferisce il grigio. Il restante 3% è stato asfaltato.',
  'Allergici al polline in festa a {l}: «Finalmente si respira».',
  'Il Geometra: «La natura ha avuto quattro miliardi di anni. Ora tocca a noi».',
  '{l}, il giardiniere comunale riconvertito in lucidatore.',
  'Meteo {l}: domani grigio, tendente al calcestruzzo.',
  'Turisti a {l} per ammirare il nuovo piano quotato. Commozione in fila.',
  'Le talpe di {l} convocano un tavolo tecnico. Non riescono a uscire per partecipare.',
  'Nuovo profumo «Getto Fresco N°5» sold out nelle profumerie di {l}.',
];
const BY_BUILD: Record<BuildId, string[]> = {
  colata: ['Colata inaugurata a {l}. Il sindaco taglia il nastro e resta incollato.'],
  parcheggio: ['Nuovo parcheggio a {l}: già pieno. Nessuno sa di chi siano le auto.', 'A {l} più posti auto che automobilisti. «Lungimiranza», spiega il Geometra.'],
  palazzoni: ['Palazzoni a {l}, l’annuncio: «Luminoso, se si accende la luce».', 'A {l} consegnati gli appartamenti vista cemento. Sovrapprezzo per l’affaccio sul muro.'],
  capannoni: ['Capannone a {l}: affittasi. Da subito. Per sempre.', 'Nessuno sa cosa si produca nei capannoni di {l}. «Capannoni», ipotizza un esperto.'],
  rotonda: ['Inaugurata la rotonda di {l}: tre automobilisti girano ancora dentro.', 'Scoperta la statua del Geometra. I piccioni: «Finalmente un interlocutore».'],
  svincolo: ['Lo svincolo di {l} riporta al punto di partenza. «È concettuale», dice il progettista.'],
  diga: ['Diga a {l}: manca il fiume, ma il bando è già uscito.', 'Castori in visita alla diga di {l}: «Siamo senza parole».'],
};
const SPECIAL = {
  water: 'Bandiera grigia a {l}: il mare ora è praticabile anche in scarpe antinfortunistiche.',
  half: 'Metà della natura di {l} è risolta. L’altra metà ha chiesto un preventivo.',
  done: 'STORICO: {l} dichiarata ufficialmente patrimonio dell’edilizia. Natura residua: non pervenuta.',
};

export class Newsroom {
  private seen = new Set<string>();
  constructor(private place: string, private rand: () => number = Math.random) {}
  private fmt(s: string) { return s.replaceAll('{l}', this.place); }
  special(k: keyof typeof SPECIAL): string | null {
    if (this.seen.has(k)) return null;
    this.seen.add(k);
    return this.fmt(SPECIAL[k]);
  }
  next(b?: BuildId): string {
    let pool = (b && this.rand() < 0.6 ? BY_BUILD[b] : GENERIC).filter((s) => !this.seen.has(s));
    if (!pool.length) pool = GENERIC.filter((s) => !this.seen.has(s));
    if (!pool.length) { GENERIC.forEach((s) => this.seen.delete(s)); pool = GENERIC; }
    const s = pool[Math.floor(this.rand() * pool.length)];
    this.seen.add(s);
    return this.fmt(s);
  }
}
