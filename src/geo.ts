/** Proiezione Mercatore e frame locale in metri (x = est, z = sud, origine = centro del cantiere). */
export const EARTH_CIRCUMFERENCE = 40075016.686;
export const EARTH_RADIUS = 6371000;
export const MAX_LAT = 85;

export type Pt = [number, number];

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); };

export function lonLatToMerc(lon: number, lat: number): Pt {
  const s = Math.sin((clamp(lat, -MAX_LAT, MAX_LAT) * Math.PI) / 180);
  return [lon / 360 + 0.5, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
}

export function mercToLonLat(x: number, y: number): Pt {
  return [(x - 0.5) * 360, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI];
}

export class LocalFrame {
  readonly mx: number;
  readonly my: number;
  /** metri per unità Mercatore alla latitudine del centro */
  readonly scale: number;
  constructor(readonly lon: number, readonly lat: number) {
    [this.mx, this.my] = lonLatToMerc(lon, lat);
    this.scale = EARTH_CIRCUMFERENCE * Math.cos((clamp(lat, -MAX_LAT, MAX_LAT) * Math.PI) / 180);
  }
  mercToLocal(x: number, y: number): Pt {
    return [(x - this.mx) * this.scale, (y - this.my) * this.scale];
  }
  localToMerc(x: number, z: number): Pt {
    return [this.mx + x / this.scale, this.my + z / this.scale];
  }
  tileSize(z: number) { return this.scale / 2 ** z; }
}

export function polygonArea(p: Pt[]): number {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1];
  return Math.abs(a / 2);
}

export function polygonPerimeter(p: Pt[], closed = true): number {
  let d = 0;
  for (let i = 1; i < p.length; i++) d += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  if (closed && p.length > 2) d += Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]);
  return d;
}

export function pointInPolygon(x: number, z: number, p: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, zi] = p[i], [xj, zj] = p[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** PRNG deterministico: lo stesso luogo produce sempre lo stesso cantiere. */
export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
