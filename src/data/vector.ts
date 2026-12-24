import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { LocalFrame, type Pt } from '../geo';
import { loadVector } from './tiles';

export type Building = { outer: Pt[]; holes: Pt[][]; h: number; base: number; x: number; z: number; r: number };
export type Road = { p: Pt[]; cls: string; bridge: boolean };
export type Poly = Pt[][];
export type CityData = { buildings: Building[]; roads: Road[]; water: Poly[]; green: Poly[]; ok: boolean };

const ringArea = (p: Pt[]) => {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1];
  return a / 2;
};

export async function loadCity(f: LocalFrame, half: number, z: number, detail: boolean, signal?: AbortSignal): Promise<CityData> {
  const n = 2 ** z, [ax, ay] = f.localToMerc(-half, -half), [bx, by] = f.localToMerc(half, half);
  const out: CityData = { buildings: [], roads: [], water: [], green: [], ok: false };
  const jobs: Promise<void>[] = [];
  const seen = new Set<string>();
  for (let y = Math.floor(ay * n); y <= Math.floor(by * n); y++)
    for (let x = Math.floor(ax * n); x <= Math.floor(bx * n); x++)
      jobs.push(loadVector(z, x, y, signal).then((buf) => {
        if (!buf) return;
        try { decode(buf, x, y); out.ok = true; } catch (e) { console.warn('tile vettoriale illeggibile', z, x, y, e); }
      }));
  await Promise.all(jobs);
  return out;

  function decode(buf: ArrayBuffer, tx: number, ty: number) {
    const tile = new VectorTile(new PbfReader(new Uint8Array(buf)));
    const each = (name: string, fn: (rings: Pt[][], props: any, type: number) => void) => {
      const layer = tile.layers[name];
      if (!layer) return;
      for (let i = 0; i < layer.length; i++) {
        const ft = layer.feature(i);
        const rings = ft.loadGeometry().map((r) => r.map((p) =>
          f.mercToLocal((tx + p.x / layer.extent) / n, (ty + p.y / layer.extent) / n)));
        fn(rings, ft.properties, ft.type);
      }
    };
    each('water', (r, _p, t) => { if (t === 3) out.water.push(r); });
    if (!detail) return;
    each('landcover', (r, p, t) => { if (t === 3 && ['wood', 'grass', 'farmland', 'wetland'].includes(p.class)) out.green.push(r); });
    each('transportation', (r, p, t) => {
      if (t !== 2 || !['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor'].includes(p.class) || p.brunnel === 'tunnel') return;
      for (const l of r) if (l.length > 1) out.roads.push({ p: l, cls: p.class, bridge: p.brunnel === 'bridge' });
    });
    each('building', (rings, p, t) => {
      if (t !== 3 || p.hide_3d) return;
      const groups: Pt[][][] = [];
      for (const r of rings) {
        r.pop(); // anello chiuso
        if (r.length < 3) continue;
        if (ringArea(r) > 0 || !groups.length) groups.push([r]); else groups[groups.length - 1].push(r);
      }
      for (const [outer, ...holes] of groups) {
        let x = 0, zc = 0;
        for (const q of outer) { x += q[0] / outer.length; zc += q[1] / outer.length; }
        if (Math.abs(x) > half - 4 || Math.abs(zc) > half - 4) continue;
        const area = Math.abs(ringArea(outer));
        if (area < 12) continue;
        const key = `${Math.round(x)}:${Math.round(zc)}:${Math.round(area / 10)}`;
        if (seen.has(key)) continue; // i bordi delle tile si sovrappongono
        seen.add(key);
        const r = Math.max(...outer.map((q) => Math.hypot(q[0] - x, q[1] - zc)));
        let h = Number(p.render_height) || 5;
        // altezza non rilevata: OSM propone sempre 5 m, qui la si varia in base alla pianta
        if (h === 5) h = area < 60 ? 3.5 : 6 + ((Math.abs(Math.round(x * 7 + zc * 13)) % 4) * 3.1);
        out.buildings.push({ outer, holes, h, base: Number(p.render_min_height) || 0, x, z: zc, r });
      }
    });
  }
}
