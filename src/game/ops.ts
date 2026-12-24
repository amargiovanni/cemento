import { clamp, pointInPolygon, type Pt } from '../geo';
import { build, MATERIALS, BUILDS, type BuildId } from './catalog';

/** Ogni gesto del giocatore è un'operazione: la partita è la loro sequenza. */
export type Op =
  | { k: 'brush'; b: BuildId; m: number; raze: boolean; r: number; p: Pt[] }
  | { k: 'poly'; b: BuildId; m: number; raze: boolean; p: Pt[] }
  | { k: 'all'; b: BuildId; m: number; raze: boolean; what: 'land' | 'water'; p: Pt[] }
  | { k: 'one'; b: BuildId; m: number; raze: boolean; a: number; p: Pt[] };

export type Cell = { x: number; z: number; key: string };

/** Punti di griglia in cui posare le opere ripetute dentro l'area dell'operazione. */
export function cellsFor(op: Op, half: number): Cell[] {
  const s = build(op.b).spacing;
  if (!s || op.k === 'one') return [];
  let x0 = -half, x1 = half, z0 = -half, z1 = half;
  let inside: (x: number, z: number) => boolean = () => true;
  if (op.k === 'poly') {
    if (op.p.length < 3) return [];
    x0 = Math.min(...op.p.map((q) => q[0])); x1 = Math.max(...op.p.map((q) => q[0]));
    z0 = Math.min(...op.p.map((q) => q[1])); z1 = Math.max(...op.p.map((q) => q[1]));
    inside = (x, z) => pointInPolygon(x, z, op.p);
  } else if (op.k === 'brush') {
    if (!op.p.length) return [];
    const r = op.r;
    x0 = Math.min(...op.p.map((q) => q[0])) - r; x1 = Math.max(...op.p.map((q) => q[0])) + r;
    z0 = Math.min(...op.p.map((q) => q[1])) - r; z1 = Math.max(...op.p.map((q) => q[1])) + r;
    // con pennelli stretti basta sfiorare la cella
    const rr = Math.max(r * 0.8, s * 0.5) ** 2;
    inside = (x, z) => op.p.some((q) => (q[0] - x) ** 2 + (q[1] - z) ** 2 <= rr);
  }
  const edge = half - build(op.b).radius;
  const out: Cell[] = [];
  for (let j = Math.floor(z0 / s); j <= Math.ceil(z1 / s); j++)
    for (let i = Math.floor(x0 / s); i <= Math.ceil(x1 / s); i++) {
      const x = (i + 0.5) * s, z = (j + 0.5) * s;
      if (Math.abs(x) < edge && Math.abs(z) < edge && inside(x, z)) out.push({ x, z, key: `${op.b}:${i}:${j}` });
    }
  return out;
}

export type Save = { v: 1; name: string; lon: number; lat: number; ops: Op[]; at: number };
const PREFIX = 'cemento:';
const keyOf = (lon: number, lat: number) => `${PREFIX}${lat.toFixed(3)},${lon.toFixed(3)}`;

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
function validOp(o: any): o is Op {
  return !!o && ['brush', 'poly', 'all', 'one'].includes(o.k) && BUILDS.some((b) => b.id === o.b)
    && MATERIALS.some((m) => m.id === o.m) && Array.isArray(o.p) && o.p.length > 0
    && o.p.every((q: any) => Array.isArray(q) && num(q[0]) && num(q[1]))
    && (o.k !== 'brush' || num(o.r)) && (o.k !== 'one' || num(o.a)) && (o.k !== 'all' || o.what === 'land' || o.what === 'water');
}
export function parseSave(raw: string | null): Save | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw);
    if (s?.v !== 1 || !num(s.lon) || !num(s.lat) || !Array.isArray(s.ops)) return null;
    return { v: 1, name: String(s.name ?? ''), lon: s.lon, lat: clamp(s.lat, -85, 85), ops: s.ops.filter(validOp), at: num(s.at) ? s.at : 0 };
  } catch { return null; }
}
export function loadSave(lon: number, lat: number, store: Storage = localStorage) {
  try { return parseSave(store.getItem(keyOf(lon, lat))); } catch { return null; }
}
export function writeSave(s: Save, store: Storage = localStorage): boolean {
  const k = keyOf(s.lon, s.lat);
  try {
    if (!s.ops.length) store.removeItem(k);
    else store.setItem(k, JSON.stringify(s, (_, v) => (typeof v === 'number' ? Math.round(v * 1e5) / 1e5 : v)));
    return true;
  } catch { return false; }
}
export function listSaves(store: Storage = localStorage): Save[] {
  const out: Save[] = [];
  try {
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k?.startsWith(PREFIX)) { const s = parseSave(store.getItem(k)); if (s?.ops.length) out.push(s); }
    }
  } catch { /* archiviazione bloccata: si gioca senza salvataggi */ }
  return out.sort((a, b) => b.at - a.at);
}
