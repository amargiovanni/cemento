export type Place = { name: string; detail: string; lon: number; lat: number };

const BASE = 'https://nominatim.openstreetmap.org';
let last = 0;
/** Regole d'uso di Nominatim: al massimo una richiesta al secondo, mai mentre si digita. */
async function ask(path: string): Promise<any> {
  const wait = last + 1100 - Date.now();
  last = Math.max(Date.now(), last + 1100);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const r = await fetch(`${BASE}${path}&format=jsonv2&accept-language=it`, { signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(`Nominatim ${r.status}`);
  return r.json();
}
export async function searchPlaces(q: string): Promise<Place[]> {
  const list = await ask(`/search?q=${encodeURIComponent(q)}&limit=5`);
  return list.map((r: any) => {
    const [head, ...rest] = String(r.display_name).split(', ');
    return { name: r.name || head, detail: rest.filter((s: string) => !/^\d+$/.test(s)).slice(-3).join(', '), lon: +r.lon, lat: +r.lat };
  }).filter((p: Place) => Math.abs(p.lat) < 80);
}
export async function nameOf(lon: number, lat: number): Promise<string | null> {
  try {
    const r = await ask(`/reverse?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}&zoom=12`);
    const a = r.address ?? {};
    return a.city || a.town || a.village || a.municipality || a.county || a.state || r.name || null;
  } catch { return null; }
}
export const SUGGESTED: Place[] = [
  { name: 'Pescara', detail: 'Troppo mare', lon: 14.2139, lat: 42.4640 },
  { name: 'Scanno', detail: 'Lago a forma di problema', lon: 13.8800, lat: 41.9040 },
  { name: 'Venezia', detail: 'Umidità strutturale', lon: 12.3366, lat: 45.4345 },
  { name: 'Central Park', detail: 'Lotto inedificato', lon: -73.9668, lat: 40.7805 },
  { name: 'Versailles', detail: 'Giardini da razionalizzare', lon: 2.1130, lat: 48.8060 },
  { name: 'Portofino', detail: 'Manca un parcheggio', lon: 9.2090, lat: 44.3035 },
];
