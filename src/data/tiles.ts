/** Scaricamento tile con coda, ritentativi e tolleranza ai buchi: una tile che manca non ferma il cantiere. */
const env = import.meta.env;
export const IMAGERY_URL: string = env.VITE_IMAGERY_URL
  || 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false';
export const IMAGERY_CREDIT: string = env.VITE_IMAGERY_CREDIT || 'Esri, Maxar, Earthstar Geographics, GIS User Community';
const TERRAIN_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

const MAX_PARALLEL = 24;
let running = 0;
const queue: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_PARALLEL) await new Promise<void>((r) => queue.push(r));
  running++;
  try { return await fn(); } finally { running--; queue.shift()?.(); }
}

export async function fetchRetry(url: string, signal?: AbortSignal, tries = 3): Promise<Response | null> {
  for (let i = 0; i < tries; i++) {
    if (signal?.aborted) return null;
    try {
      const t = AbortSignal.timeout(15000);
      const r = await fetch(url, { signal: signal ? AbortSignal.any([signal, t]) : t });
      if (r.ok) return r;
      if (r.status === 404 || r.status === 400) return null;
    } catch { /* si ritenta */ }
    await new Promise((r) => setTimeout(r, 300 * 2 ** i));
  }
  return null;
}

const fill = (u: string, z: number, x: number, y: number) =>
  u.replace('{z}', `${z}`).replace('{x}', `${((x % 2 ** z) + 2 ** z) % 2 ** z}`).replace('{y}', `${y}`);

function image(url: string, raw: boolean, signal?: AbortSignal): Promise<ImageBitmap | null> {
  return slot(async () => {
    const r = await fetchRetry(url, signal, 2);
    if (!r) return null;
    try {
      const b = await r.blob();
      return await createImageBitmap(b, raw ? { colorSpaceConversion: 'none', premultiplyAlpha: 'none' } : undefined);
    } catch { return null; }
  });
}
const inRange = (z: number, y: number) => y >= 0 && y < 2 ** z;
export const loadImagery = async (z: number, x: number, y: number, signal?: AbortSignal) =>
  inRange(z, y) ? image(fill(IMAGERY_URL, z, x, y), false, signal) : null;
export const loadTerrain = async (z: number, x: number, y: number, signal?: AbortSignal) =>
  inRange(z, y) ? image(fill(TERRAIN_URL, z, x, y), true, signal) : null;

let template: Promise<string | null> | null = null;
export function loadVector(z: number, x: number, y: number, signal?: AbortSignal): Promise<ArrayBuffer | null> {
  template ??= fetchRetry('https://tiles.openfreemap.org/planet')
    .then((r) => r?.json()).then((j) => j?.tiles?.[0] ?? null).catch(() => null)
    .then((t) => { if (!t) template = null; return t; });
  const tpl = template;
  return slot(async () => {
    const t = await tpl;
    if (!t || !inRange(z, y)) return null;
    const r = await fetchRetry(fill(t, z, x, y), signal);
    try { return r ? await r.arrayBuffer() : null; } catch { return null; }
  });
}
