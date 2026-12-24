import { describe, expect, it } from 'vitest';
import { LocalFrame, lonLatToMerc, mercToLonLat, polygonArea, polygonPerimeter, type Pt } from '../src/geo';
import { PourMask } from '../src/world/mask';
import { grade } from '../src/game/catalog';
import { cellsFor, listSaves, parseSave, writeSave, type Op } from '../src/game/ops';
import { Newsroom } from '../src/game/news';
import { detect } from '../src/ui/install';

const now = { mat: 1, now: 10 };
const store = (over: Partial<Storage> = {}) => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k),
    key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; }, clear: () => m.clear(), ...over } as Storage;
};

describe('geo', () => {
  it('va e torna da Mercatore e dal frame locale', () => {
    const [lon, lat] = mercToLonLat(...lonLatToMerc(14.21, 42.46));
    expect(lon).toBeCloseTo(14.21, 8); expect(lat).toBeCloseTo(42.46, 8);
    const f = new LocalFrame(14.21, 42.46);
    const [x, z] = f.mercToLocal(...f.localToMerc(120, -340));
    expect(x).toBeCloseTo(120, 3); expect(z).toBeCloseTo(-340, 3);
  });
  it('mette il nord verso z negativo e in metri veri', () => {
    const f = new LocalFrame(14, 42);
    const [, z] = f.mercToLocal(...lonLatToMerc(14, 42.01));
    expect(z).toBeLessThan(-1100); expect(z).toBeGreaterThan(-1125);
  });
  it('misura area e perimetro', () => {
    const q: Pt[] = [[0, 0], [10, 0], [10, 20], [0, 20]];
    expect(polygonArea(q)).toBe(200); expect(polygonPerimeter(q)).toBe(60);
  });
});

describe('maschera di colata', () => {
  it('conta i m² di un disco e non li conta due volte', () => {
    const m = new PourMask(256, 512);
    expect(m.disc(0, 0, 50, now).m2 / (Math.PI * 2500)).toBeCloseTo(1, 1);
    const before = m.coveredM2;
    expect(m.disc(0, 0, 50, now).m2).toBe(0);
    expect(m.disc(0, 0, 50, { mat: 3, now: 20 }).m2).toBe(0);
    expect(m.coveredM2).toBe(before);
    expect(m.isCovered(0, 0)).toBe(true); expect(m.isCovered(60, 0)).toBe(false);
  });
  it('ricorda il materiale precedente', () => {
    const m = new PourMask(8, 16);
    m.disc(0, 0, 4, now); m.disc(0, 0, 4, { mat: 3, parking: true, now: 20 });
    const b = m.data[(8 * 16 + 8) * 4 + 1];
    expect(b & 7).toBe(3); expect(b & 8).toBe(8); expect((b >> 4) & 7).toBe(1);
  });
  it('riempie il poligono giusto', () => {
    const m = new PourMask(256, 512);
    expect(m.polygon([[-50, -50], [50, -50], [50, 50], [-50, 50]], now).m2).toBeCloseTo(10000, -3);
  });
  it('ignora poligoni degeneri e regge quelli incrociati', () => {
    const m = new PourMask(256, 512);
    expect(m.polygon([[0, 0], [10, 10]], now).m2).toBe(0);
    expect(m.polygon([[0, 0], [10, 0], [20, 0]], now).m2).toBeLessThan(25);
    const bow = m.polygon([[-50, -50], [50, 50], [50, -50], [-50, 50]], now).m2;
    expect(bow).toBeGreaterThan(4000); expect(bow).toBeLessThan(6000);
  });
  it('non esce dal cantiere', () => {
    const m = new PourMask(256, 512);
    expect(m.disc(1000, 1000, 50, now).m2).toBe(0);
    expect(m.disc(-1000, 0, 50, now).m2).toBe(0);
    expect(() => m.raze(9999, 0, 1)).not.toThrow();
  });
  it('scala la natura e distingue l’acqua', () => {
    const m = new PourMask(256, 512);
    const land = new Uint8Array(128 * 128).fill(1);
    for (let i = 0; i < 64 * 128; i++) land[i] = 2;
    m.setLand(land);
    expect(m.natureLeft).toBe(1);
    m.all(0, 0, 'land', now);
    expect(m.natureLeft).toBe(0); expect(m.landCovered).toBe(1); expect(m.waterCovered).toBe(0);
    expect(m.all(0, 0, 'water', now).water).toBeGreaterThan(0);
  });
  it('senza natura né terra non divide per zero', () => {
    const m = new PourMask(8, 16);
    expect(m.natureLeft).toBe(0);
    m.setLand(new Uint8Array(16).fill(2));
    expect(m.landCovered).toBe(1); // nessuna terra: niente da coprire
  });
  it('sposta indietro gli istanti senza andare sotto zero', () => {
    const m = new PourMask(8, 16);
    m.disc(0, 0, 4, { mat: 1, now: 100, speed: 1e9 }); m.rebase(40);
    const k = (8 * 16 + 8) * 4;
    expect((m.data[k + 2] * 256 + m.data[k + 3]) / 16).toBeCloseTo(60, 1);
    m.rebase(1000); expect(m.data[k + 2] + m.data[k + 3]).toBe(0);
  });
});

describe('installazione', () => {
  it('riconosce il dispositivo', () => {
    const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Version/19.0 Mobile/15E148 Safari/604.1';
    expect(detect(ios, 5)).toBe('ios-safari');
    expect(detect(ios.replace('Version/19.0', 'CriOS/140.0'), 5)).toBe('ios-altro');
    const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/19.0 Safari/605.1.15';
    expect(detect(mac, 0)).toBe('mac-safari'); expect(detect(mac, 5)).toBe('ios-safari');
    expect(detect('Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36', 5)).toBe('android');
    expect(detect('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140 Safari/537.36')).toBe('computer');
  });
});

describe('gioco', () => {
  it('promuove', () => {
    expect(grade(0).name).toBe('Praticante');
    expect(grade(15_000).name).toBe('Geometra Abilitato');
    expect(grade(1e9)).toMatchObject({ name: 'Sua Eminenza Grigia', next: null, progress: 1 });
  });
  it('posa le opere su griglia, senza doppioni tra passate', () => {
    const op: Op = { k: 'poly', b: 'palazzoni', m: 1, raze: true, p: [[-200, -200], [200, -200], [200, 200], [-200, 200]] };
    const a = cellsFor(op, 1800);
    expect(a.length).toBeGreaterThan(30);
    const b = cellsFor({ k: 'brush', b: 'palazzoni', m: 1, raze: true, r: 100, p: [[0, 0]] }, 1800);
    expect(b.length).toBeGreaterThan(0);
    expect(b.every((c) => a.some((d) => d.key === c.key))).toBe(true);
  });
  it('un pennello stretto posa comunque qualcosa', () => {
    expect(cellsFor({ k: 'brush', b: 'palazzoni', m: 1, raze: true, r: 8, p: [[31, 31]] }, 1800).length).toBe(1);
  });
  it('salva, rilegge e scarta la spazzatura', () => {
    const s = store();
    const op: Op = { k: 'one', b: 'rotonda', m: 1, raze: true, a: 0, p: [[1, 2]] };
    expect(writeSave({ v: 1, name: 'Pescara', lon: 14.2, lat: 42.4, ops: [op], at: 1 }, s)).toBe(true);
    expect(listSaves(s)[0].ops).toEqual([op]);
    expect(parseSave('{rotto')).toBeNull(); expect(parseSave('{"v":9}')).toBeNull();
    expect(parseSave(JSON.stringify({ v: 1, lon: 1, lat: 1, ops: [{ k: 'boh' }, op, null] }))!.ops).toEqual([op]);
  });
  it('non esplode se il browser rifiuta il salvataggio', () => {
    const s = store({ setItem: () => { throw new Error('QuotaExceeded'); } });
    expect(writeSave({ v: 1, name: '', lon: 0, lat: 0, ops: [{ k: 'one', b: 'diga', m: 1, raze: true, a: 0, p: [[0, 0]] }], at: 0 }, s)).toBe(false);
  });
  it('le notizie citano il luogo e non si esauriscono', () => {
    const n = new Newsroom('Pescara');
    for (let i = 0; i < 60; i++) expect(n.next('diga')).not.toContain('{l}');
    expect(n.special('done')).toContain('Pescara'); expect(n.special('done')).toBeNull();
  });
});
