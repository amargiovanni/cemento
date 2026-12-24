import { clamp, type Pt } from '../geo';

/**
 * Maschera di colata: unica fonte di verità su dove c'è cemento.
 * Un texel RGBA8 = [copertura, materiali, istante alto, istante basso].
 * Byte materiali: bit 0-2 materiale, bit 3 parcheggio, bit 4-6 materiale precedente, bit 7 demolito.
 */
export const MASK_SIZE = 2048;
const TICKS = 16; // istanti al secondo
const MAX_T = 65535;
const NATURE_SHIFT = 2; // la griglia "natura" è 4 volte più rada

export type PourOpts = { mat: number; parking?: boolean; now: number; speed?: number; instant?: boolean };
export type PourResult = { m2: number; nature: number; water: number };
export type Dirty = { x0: number; y0: number; x1: number; y1: number };

export class PourMask {
  readonly data: Uint8Array;
  readonly natureSize: number;
  /** 0 = già costruito, 1 = natura, 2 = acqua */
  readonly land: Uint8Array;
  readonly texel: number;
  dirty: Dirty | null = null;
  covered = 0;
  natureCovered = 0;
  waterCovered = 0;
  natureTotal = 0;
  waterTotal = 0;

  constructor(readonly half: number, readonly size = MASK_SIZE) {
    this.data = new Uint8Array(size * size * 4);
    this.natureSize = size >> NATURE_SHIFT;
    this.land = new Uint8Array(this.natureSize ** 2);
    this.texel = (half * 2) / size;
  }

  setLand(land: Uint8Array) {
    this.land.set(land);
    this.natureTotal = this.waterTotal = 0;
    const k = 1 << (NATURE_SHIFT * 2);
    for (const v of land) { if (v === 1) this.natureTotal += k; else if (v === 2) this.waterTotal += k; }
  }

  get landTexels() { return this.size ** 2 - this.waterTotal; }
  get coveredM2() { return this.covered * this.texel ** 2; }
  /** Frazione di natura originaria ancora viva. Dove non ce n'era, il lavoro è già finito: 0. */
  get natureLeft() { return this.natureTotal ? 1 - this.natureCovered / this.natureTotal : 0; }
  get landCovered() { const l = this.landTexels; return l > 0 ? (this.covered - this.waterCovered) / l : 1; }

  toTexel(v: number) { return (v + this.half) / this.texel; }
  toWorld(i: number) { return (i + 0.5) * this.texel - this.half; }

  isCovered(x: number, z: number) {
    const i = Math.floor(this.toTexel(x)), j = Math.floor(this.toTexel(z));
    if (i < 0 || j < 0 || i >= this.size || j >= this.size) return false;
    return this.data[(j * this.size + i) * 4] > 127;
  }
  landAt(x: number, z: number) {
    const i = Math.floor(this.toTexel(x)) >> NATURE_SHIFT, j = Math.floor(this.toTexel(z)) >> NATURE_SHIFT;
    if (i < 0 || j < 0 || i >= this.natureSize || j >= this.natureSize) return 0;
    return this.land[j * this.natureSize + i];
  }

  /** Quota d'acqua interpolata: la riva viene curva, non a gradini. */
  private wet(x: number, z: number) {
    const n = this.natureSize, u = clamp(this.toTexel(x) / (1 << NATURE_SHIFT) - 0.5, 0, n - 1.001), v = clamp(this.toTexel(z) / (1 << NATURE_SHIFT) - 0.5, 0, n - 1.001);
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, w = (p: number, q: number) => (this.land[q * n + p] === 2 ? 1 : 0);
    return (w(i, j) * (1 - a) + w(i + 1, j) * a) * (1 - b) + (w(i, j + 1) * (1 - a) + w(i + 1, j + 1) * a) * b;
  }

  reset() {
    this.data.fill(0);
    this.covered = this.natureCovered = this.waterCovered = 0;
    this.touch(0, 0, this.size - 1, this.size - 1);
  }

  disc(x: number, z: number, r: number, o: PourOpts): PourResult {
    const r2 = r * r;
    return this.fill(x - r, z - r, x + r, z + r, x, z, o, (px, pz) => (px - x) ** 2 + (pz - z) ** 2 <= r2);
  }

  /** Riempimento a scanline (regola pari-dispari): regge anche i poligoni incrociati. */
  polygon(p: Pt[], o: PourOpts): PourResult {
    if (p.length < 3) return { m2: 0, nature: 0, water: 0 };
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity, cx = 0, cz = 0;
    for (const [x, z] of p) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
      cx += x / p.length; cz += z / p.length;
    }
    let row = NaN, xs: number[] = [];
    return this.fill(x0, z0, x1, z1, cx, cz, o, (px, pz) => {
      if (pz !== row) {
        row = pz; xs = [];
        for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
          const [xi, zi] = p[i], [xj, zj] = p[j];
          if (zi > pz !== zj > pz) xs.push(((xj - xi) * (pz - zi)) / (zj - zi) + xi);
        }
        xs.sort((a, b) => a - b);
      }
      for (let k = 0; k + 1 < xs.length; k += 2) if (px >= xs[k] && px <= xs[k + 1]) return true;
      return false;
    });
  }

  /** Tutto il cantiere: la terraferma, oppure l'acqua. */
  all(x: number, z: number, what: 'land' | 'water', o: PourOpts): PourResult {
    const h = this.half;
    return this.fill(-h, -h, h, h, x, z, o, (px, pz) => this.wet(px, pz) >= 0.5 === (what === 'water'));
  }

  /** Segna come demolito il punto (centro di un edificio). */
  raze(x: number, z: number, now: number) {
    const i = Math.floor(this.toTexel(x)), j = Math.floor(this.toTexel(z));
    if (i < 1 || j < 1 || i >= this.size - 1 || j >= this.size - 1) return;
    const k = (j * this.size + i) * 4, d = this.data;
    this.stampTime(k, now);
    d[k + 1] |= 128;
    this.touch(i, j, i, j);
  }

  /** Sposta indietro tutti gli istanti, per partite più lunghe del contatore a 16 bit. */
  rebase(seconds: number) {
    const s = Math.round(seconds * TICKS), d = this.data;
    for (let k = 0; k < d.length; k += 4) {
      const t = Math.max(0, d[k + 2] * 256 + d[k + 3] - s);
      d[k + 2] = t >> 8; d[k + 3] = t & 255;
    }
    this.touch(0, 0, this.size - 1, this.size - 1);
  }

  private stampTime(k: number, t: number) {
    const v = clamp(Math.round(t * TICKS), 0, MAX_T);
    this.data[k + 2] = v >> 8; this.data[k + 3] = v & 255;
  }

  private touch(x0: number, y0: number, x1: number, y1: number) {
    const d = this.dirty;
    this.dirty = d
      ? { x0: Math.min(d.x0, x0), y0: Math.min(d.y0, y0), x1: Math.max(d.x1, x1), y1: Math.max(d.y1, y1) }
      : { x0, y0, x1, y1 };
  }

  private fill(ax: number, az: number, bx: number, bz: number, cx: number, cz: number, o: PourOpts,
    inside: (x: number, z: number) => boolean): PourResult {
    const n = this.size, pad = 2, d = this.data;
    const x0 = clamp(Math.floor(this.toTexel(ax)) - pad, 0, n), x1 = clamp(Math.ceil(this.toTexel(bx)) + pad, -1, n - 1);
    const y0 = clamp(Math.floor(this.toTexel(az)) - pad, 0, n), y1 = clamp(Math.ceil(this.toTexel(bz)) + pad, -1, n - 1);
    const res = { m2: 0, nature: 0, water: 0 };
    if (x1 < x0 || y1 < y0) return res;
    const byte = (o.mat & 7) | (o.parking ? 8 : 0), speed = o.speed ?? 60;
    for (let y = y0; y <= y1; y++) {
      const wz = this.toWorld(y);
      for (let x = x0; x <= x1; x++) {
        const wx = this.toWorld(x), k = (y * n + x) * 4;
        const t = o.instant ? 0 : o.now + Math.hypot(wx - cx, wz - cz) / speed;
        if (!inside(wx, wz)) {
          // bordo: solo l'istante, così l'interpolazione ai margini resta pulita
          if (!d[k] && !(d[k + 1] & 128)) { this.stampTime(k, t); d[k + 1] = byte; }
          continue;
        }
        const old = d[k + 1];
        if (d[k]) {
          if ((old & 15) === byte) continue;
          d[k + 1] = byte | ((old & 7) << 4) | (old & 128);
        } else {
          d[k] = 255;
          d[k + 1] = byte | (old & 128);
          this.covered++; res.m2++;
          const l = this.land[(y >> NATURE_SHIFT) * this.natureSize + (x >> NATURE_SHIFT)];
          if (l === 1) { this.natureCovered++; res.nature++; } else if (l === 2) { this.waterCovered++; res.water++; }
        }
        this.stampTime(k, t);
      }
    }
    this.touch(x0, y0, x1, y1);
    const a = this.texel ** 2;
    return { m2: res.m2 * a, nature: res.nature * a, water: res.water * a };
  }
}
