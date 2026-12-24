type Attrs = Record<string, string | number | boolean | EventListener | undefined>;
/** Mini-costruttore DOM: il testo passa sempre da textContent, mai da innerHTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: (Node | string | null)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (typeof v === 'function') e.addEventListener(k.slice(2), v); else if (v === true) e.setAttribute(k, ''); else e.setAttribute(k, String(v));
  }
  for (const c of kids) if (c !== null) e.append(c);
  return e;
}
export const int = (n: number) => Math.round(n).toLocaleString('it-IT', { useGrouping: 'always' } as Intl.NumberFormatOptions);
export const area = (m2: number) => (m2 >= 1e6 ? `${(m2 / 1e6).toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km²` : `${int(m2)} m²`);
export const pct = (v: number) => `${(v * 100).toLocaleString('it-IT', { maximumFractionDigits: v > 0 && v < 0.1 ? 1 : 0 })}%`;

/** Grana di cemento per lo sfondo dei pannelli e del titolo. */
export function concreteTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d')!, im = x.createImageData(256, 256);
  const g = new Float32Array(17 * 17).map(() => Math.random());
  for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
    const u = i / 16, v = j / 16, a = Math.floor(u) % 16, b = Math.floor(v) % 16, s = u % 1, t = v % 1, w = (p: number, q: number) => g[(q % 16) * 17 + (p % 16)];
    const n = (w(a, b) * (1 - s) + w(a + 1, b) * s) * (1 - t) + (w(a, b + 1) * (1 - s) + w(a + 1, b + 1) * s) * t;
    let l = 196 + (n - 0.5) * 20 + (Math.random() - 0.5) * 15; if (Math.random() < 0.0016) l -= 55;
    im.data.set([l, l - 1.5, l - 6, 255], (j * 256 + i) * 4);
  }
  x.putImageData(im, 0, 0); document.documentElement.style.setProperty('--grana', `url(${c.toDataURL('image/jpeg', 0.85)})`);
}
