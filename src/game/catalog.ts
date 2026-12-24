export type MaterialId = 1 | 2 | 3 | 4 | 5;
export type Material = { id: MaterialId; name: string; note: string; swatch: string; thickness: number };

export const MATERIALS: Material[] = [
  { id: 1, name: 'Calcestruzzo', note: 'Il classico. Mai deluso nessuno.', swatch: 'liscio', thickness: 0.2 },
  { id: 2, name: 'Armato a vista', note: 'Casseri in legno, unica concessione al bosco.', swatch: 'armato', thickness: 0.4 },
  { id: 3, name: 'Asfalto', note: 'Per chi ama il profumo dell’estate.', swatch: 'asfalto', thickness: 0.1 },
  { id: 4, name: 'Autobloccanti', note: 'Tra uno e l’altro cresce un filo d’erba. Vergogna.', swatch: 'auto', thickness: 0.08 },
  { id: 5, name: 'Premium lucidato', note: 'Ci si specchia il progettista.', swatch: 'premium', thickness: 0.25 },
];
export const material = (id: number) => MATERIALS.find((m) => m.id === id) ?? MATERIALS[0];

export type BuildId = 'colata' | 'parcheggio' | 'palazzoni' | 'capannoni' | 'rotonda' | 'svincolo' | 'diga';
export type Build = {
  id: BuildId; name: string; note: string;
  /** true: opera singola, si posa con un clic */
  single: boolean;
  /** passo della griglia per le opere ripetute, in metri */
  spacing: number;
  /** raggio di ingombro in metri */
  radius: number;
};
export const BUILDS: Build[] = [
  { id: 'colata', name: 'Colata', note: 'Piana, pura, definitiva.', single: false, spacing: 0, radius: 0 },
  { id: 'parcheggio', name: 'Parcheggio', note: 'Sempre insufficiente.', single: false, spacing: 0, radius: 0 },
  { id: 'palazzoni', name: 'Palazzoni', note: 'Vista su altri palazzoni.', single: false, spacing: 62, radius: 17 },
  { id: 'capannoni', name: 'Capannoni', note: 'Affittasi dal 1987.', single: false, spacing: 88, radius: 34 },
  { id: 'rotonda', name: 'Rotonda', note: 'Con monumento al Geometra.', single: true, spacing: 0, radius: 42 },
  { id: 'svincolo', name: 'Svincolo', note: 'Collega sé stesso con sé stesso.', single: true, spacing: 0, radius: 150 },
  { id: 'diga', name: 'Diga', note: 'Il fiume si adeguerà.', single: true, spacing: 0, radius: 130 },
];
export const build = (id: string) => BUILDS.find((b) => b.id === id) ?? BUILDS[0];

export const GRADES: [number, string][] = [
  [0, 'Praticante'],
  [2_000, 'Addetto alla Carriola'],
  [15_000, 'Geometra Abilitato'],
  [60_000, 'Maestro del Massetto'],
  [200_000, 'Assessore ai Lavori Eterni'],
  [600_000, 'Barone del Betonaggio'],
  [1_500_000, 'Commissario Straordinario al Verde (Residuo)'],
  [4_000_000, 'Gran Visir della Vibrocompressione'],
  [8_000_000, 'Sua Eminenza Grigia'],
];
export function grade(m2: number) {
  let i = 0;
  while (i + 1 < GRADES.length && m2 >= GRADES[i + 1][0]) i++;
  const next = GRADES[i + 1] ?? null;
  return { index: i, name: GRADES[i][1], next, progress: next ? (m2 - GRADES[i][0]) / (next[0] - GRADES[i][0]) : 1 };
}
