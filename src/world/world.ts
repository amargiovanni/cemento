import * as THREE from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { clamp, lerp, LocalFrame, rng, smooth, type Pt } from '../geo';
import { loadCity, type Poly } from '../data/vector';
import { build, material, type BuildId } from '../game/catalog';
import { cellsFor, type Op } from '../game/ops';
import { FOV, HANDOFF } from '../globe/globe';
import { Buildings } from './buildings';
import { makeShared } from './glsl';
import { HeightField } from './heightfield';
import { Cranes, Dust, Traffic } from './life';
import { PourMask, type PourOpts, type PourResult } from './mask';
import { HOURS, SkyDome, type Hour } from './sky';
import { seat, Structures, svincoloPaths } from './structures';
import { imageryCanvas, rasterize, Terrain } from './terrain';
import { Trees, type TreeSpot } from './trees';

export type Stats = { m2: number; m3: number; trees: number; razed: number; works: number; nature: number; land: number; water: number };
export type Fx = { kind: 'pour' | 'pop' | 'crash' | 'build'; size: number };
const VOLUME: Record<BuildId, number> = { colata: 0, parcheggio: 0, palazzoni: 3800, capannoni: 1600, rotonda: 2900, svincolo: 21000, diga: 168000 };

export class World {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 1, 40000);
  readonly shared = makeShared();
  readonly mask: PourMask;
  controls!: MapControls;
  onFx: (f: Fx) => void = () => {};
  hour: Hour = 'giorno';
  private terrain!: Terrain; private buildings!: Buildings; private trees!: Trees; private works = new Structures(this.shared);
  private traffic!: Traffic; private dust = new Dust(); private cranes = new Cranes(); private sky = new SkyDome();
  private sun = new THREE.DirectionalLight(0xffffff, 3); private maskTex: THREE.DataTexture;
  private occupied = new Set<string>(); private m3 = 0; private razed = 0; private treesDown = 0;
  private intro: { t: number; to: THREE.Vector3; done: () => void } | null = null;
  private later: { at: number; fn: () => void }[] = [];
  private poly = new THREE.Group(); private pmrem: THREE.PMREMGenerator; private env: THREE.WebGLRenderTarget | null = null;
  readonly keys = new Set<string>();

  private constructor(readonly frame: LocalFrame, readonly half: number, readonly farHalf: number, readonly hf: HeightField, private renderer: THREE.WebGLRenderer, readonly small: boolean) {
    this.mask = new PourMask(half);
    this.maskTex = new THREE.DataTexture(this.mask.data as Uint8Array<ArrayBuffer>, this.mask.size, this.mask.size);
    this.maskTex.magFilter = this.maskTex.minFilter = THREE.LinearFilter; this.maskTex.needsUpdate = true;
    this.shared.uMask.value = this.maskTex; this.shared.uHalf.value = half;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.fog = new THREE.Fog(0xffffff, 1000, 12000);
    this.sun.castShadow = true; this.sun.shadow.mapSize.setScalar(small ? 2048 : 4096); this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.6;
    this.scene.add(this.sky.mesh, this.sun, this.sun.target, this.works.group, this.dust.points, this.cranes.group, this.poly);
  }

  static async create(lon: number, lat: number, renderer: THREE.WebGLRenderer, small: boolean, signal: AbortSignal, progress: (p: number, label: string) => void): Promise<World> {
    const f = new LocalFrame(lon, lat), half = (8 * f.scale) / 2 ** 17, farHalf = half * 6;
    const hf = new HeightField(f, half, farHalf);
    // oltre questo tempo si costruisce con quel che è arrivato
    const lim = AbortSignal.any([signal, AbortSignal.timeout(28000)]);
    let done = 0; const total = 220, tick = () => progress(Math.min(0.9, (++done / total) * 0.9), 'Rilievo fotogrammetrico');
    progress(0, 'Rilievo fotogrammetrico');
    const sat = imageryCanvas(f, half, small ? 2048 : 4096), far = imageryCanvas(f, farHalf, small ? 2048 : 3072);
    const [city, farCity] = await Promise.all([
      loadCity(f, half, 14, true, lim), loadCity(f, farHalf, 11, false, lim), hf.load(lim), sat.draw(15, lim, tick), far.draw(12, lim, tick).then(() => far.draw(14, lim, tick)),
    ]);
    if (signal.aborted) throw new DOMException('annullato', 'AbortError');
    const pause = () => new Promise((r) => setTimeout(r, 0));
    progress(0.92, 'Accatastamento degli edifici'); await pause();
    const w = new World(f, half, farHalf, hf, renderer, small);
    const tex = (c: HTMLCanvasElement) => { const t = new THREE.CanvasTexture(c); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy(); return t; };
    const satT = tex(sat.cv), farT = tex(far.cv);
    const info = rasterize(half, 1024, city.water, city.buildings.map((b) => b.outer)), farInfo = rasterize(farHalf, 1024, farCity.water, []);
    w.shared.uSat.value = satT;
    w.terrain = new Terrain(w.shared, hf, half, farHalf, farT, info.tex, farInfo.tex, small);
    w.buildings = new Buildings(city.buildings, hf, w.shared, half);
    progress(0.96, 'Censimento degli alberi (provvisorio)'); await pause();
    const spots = w.survey(sat.ctx, sat.cv.width, info.data, city.green, city.roads.map((r) => r.p));
    w.trees = new Trees(spots, hf, w.shared, half, small);
    w.traffic = new Traffic(city.roads, hf, half, small ? 60 : 170);
    w.scene.add(w.terrain.group, w.buildings.group, w.trees.group, w.traffic.group);
    w.own(satT, farT, info.tex, farInfo.tex);
    w.setHour('giorno'); w.refine(sat, satT);
    progress(1, 'Betoniera in posizione');
    return w;
  }

  private live = new AbortController(); private hiReady = false;
  /** A cantiere aperto la foto si affina: prima tutto il quadrato, poi il centro ancora più nitido. */
  private async refine(sat: ReturnType<typeof imageryCanvas>, tex: THREE.Texture) {
    const sg = this.live.signal; let step = 1;
    await sat.draw(this.small ? 16 : 17, sg, (d, all) => { if (d / all >= step / 3) { step++; if (!sg.aborted) tex.needsUpdate = true; } });
    if (this.small || sg.aborted) return;
    const h = this.half / 2, hi = imageryCanvas(this.frame, h, 4096); hi.ctx.drawImage(sat.cv, 1024, 1024, 2048, 2048, 0, 0, 4096, 4096);
    const got = await hi.draw(18, sg); if (sg.aborted || got < 0.5) return;
    const t = new THREE.CanvasTexture(hi.cv); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = tex.anisotropy; this.own(t);
    this.shared.uSatHi.value = t; this.shared.uHi.value.set(h, 0); this.hiReady = true;
  }

  /** Classifica il suolo (costruito / natura / acqua) e decide dove piantare gli alberi. */
  private survey(ctx: CanvasRenderingContext2D, px: number, info: Uint8Array, green: Poly[], roads: Pt[][]): TreeSpot[] {
    const n = 1024, k = n / (2 * this.half), mk = () => { const c = document.createElement('canvas'); c.width = c.height = n; return c.getContext('2d', { willReadFrequently: true })!; };
    const g = mk(); g.fillStyle = '#fff';
    for (const p of green) { g.beginPath(); for (const r of p) { r.forEach(([x, z], i) => (i ? g.lineTo((x + this.half) * k, (z + this.half) * k) : g.moveTo((x + this.half) * k, (z + this.half) * k))); g.closePath(); } g.fill('evenodd'); }
    const b = mk(); b.strokeStyle = '#fff'; b.lineWidth = 9 * k; b.lineJoin = 'round';
    for (const p of roads) { b.beginPath(); p.forEach(([x, z], i) => (i ? b.lineTo((x + this.half) * k, (z + this.half) * k) : b.moveTo((x + this.half) * k, (z + this.half) * k))); b.stroke(); }
    const s = mk(); s.imageSmoothingQuality = 'high'; s.drawImage(ctx.canvas, 0, 0, px, px, 0, 0, n, n);
    const G = g.getImageData(0, 0, n, n).data, R = b.getImageData(0, 0, n, n).data, S = s.getImageData(0, 0, n, n).data;
    const m = this.mask.natureSize, q = n / m, land = new Uint8Array(m * m);
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
      const o = (j * q * n + i * q) * 4, r = S[o], gr = S[o + 1], bl = S[o + 2];
      if (info[o] > 127) land[j * m + i] = 2;
      else if (R[o + 3] > 127 || info[o + 1] > 150) land[j * m + i] = 0;
      else if (G[o + 3] > 127 || (gr > r * 0.97 && gr > bl * 1.07)) land[j * m + i] = 1;
    }
    this.mask.setLand(land);
    const rand = rng(Math.round((this.frame.lon + 200) * 1e4) ^ Math.round((this.frame.lat + 100) * 1e4)), step = 6.5, spots: TreeSpot[] = [], edge = this.half - 6;
    for (let z = -edge; z < edge; z += step) for (let x = -edge; x < edge; x += step) {
      const px2 = x + (rand() - 0.5) * step, pz = z + (rand() - 0.5) * step, o = (clamp(Math.floor((pz + this.half) * k), 0, n - 1) * n + clamp(Math.floor((px2 + this.half) * k), 0, n - 1)) * 4;
      if (info[o] > 60 || info[o + 1] > 90 || R[o + 3] > 60) continue;
      const r = S[o], gr = S[o + 1], bl = S[o + 2], lum = (r + gr * 2 + bl) / 4;
      const leafy = gr > r * 1.0 && gr > bl * 1.06 && lum < 92, chance = leafy ? (G[o + 3] > 127 ? 0.75 : 0.6) : G[o + 3] > 127 && gr > bl * 1.05 && lum < 110 ? 0.12 : 0;
      if (rand() < chance) spots.push({ x: px2, z: pz, r, g: gr, b: bl });
    }
    const max = this.small ? 4500 : 17000;
    for (let i = spots.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [spots[i], spots[j]] = [spots[j], spots[i]]; }
    return spots.slice(0, max);
  }

  setHour(h: Hour) {
    this.hour = h; const c = HOURS[h]; this.sky.set(h); this.shared.uNight.value = c.night;
    this.sun.color.copy(c.light); this.sun.intensity = c.power; this.renderer.toneMappingExposure = c.exposure;
    (this.scene.fog as THREE.Fog).color.copy(c.fog);
    const tmp = new THREE.Scene(), dome = new SkyDome(); dome.set(h); tmp.add(dome.mesh);
    // il suolo riflette un po' di luce verso l'alto
    const ground = new THREE.Mesh(new THREE.CircleGeometry(900, 24), new THREE.MeshBasicMaterial({ color: c.fog.clone().multiplyScalar(0.42), fog: false })); ground.rotation.x = -Math.PI / 2; ground.position.y = -30; tmp.add(ground);
    const old = this.env; this.env = this.pmrem.fromScene(tmp, 0, 0.1, 2000); this.scene.environment = this.env.texture; this.scene.environmentIntensity = c.amb; old?.dispose();
    dome.mesh.geometry.dispose(); dome.mesh.material.dispose(); ground.geometry.dispose(); ground.material.dispose();
  }

  // ————— camera —————
  /** Raccoglie il testimone dal mappamondo e plana sul cantiere. */
  enter(dom: HTMLElement): Promise<void> {
    const c = this.controls = new MapControls(this.camera, dom); const y = this.hf.at(0, 0);
    c.enableDamping = true; c.dampingFactor = 0.08; c.maxPolarAngle = 1.45; c.minDistance = 30; c.maxDistance = 5200; c.zoomToCursor = true; c.screenSpacePanning = false; c.keyPanSpeed = 0; c.enabled = false;
    c.target.set(0, y, 0); this.camera.position.set(0, y + HANDOFF, 0.1); this.camera.up.set(0, 1, 0); this.camera.lookAt(0, y, 0);
    const D = this.half * 0.62; // si arriva guardando verso nord
    return new Promise((done) => { this.intro = { t: 0, to: new THREE.Vector3(-D * 0.38, y + D * 0.52, D * 0.85), done }; });
  }
  /** true: il dito o il tasto sinistro usa lo strumento, non muove la camera. */
  setToolMode(on: boolean) {
    this.controls.mouseButtons = { LEFT: (on ? -1 : THREE.MOUSE.PAN) as THREE.MOUSE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.touches = { ONE: (on ? -1 : THREE.TOUCH.PAN) as THREE.TOUCH, TWO: THREE.TOUCH.DOLLY_ROTATE };
  }
  pick(nx: number, ny: number): Pt | null {
    const r = new THREE.Raycaster(); r.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const { origin: o, direction: d } = r.ray; if (d.y > -0.005) return null;
    let t = Math.max(0, (o.y - 3000) / -d.y), prev = t;
    for (let i = 0; i < 400; i++) {
      const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t, gap = y - this.hf.at(x, z);
      if (gap < 0.15) { let a = prev, b = t; for (let k = 0; k < 14; k++) { const m = (a + b) / 2; if (o.y + d.y * m > this.hf.at(o.x + d.x * m, o.z + d.z * m)) a = m; else b = m; } const px = o.x + d.x * b, pz = o.z + d.z * b; return Math.max(Math.abs(px), Math.abs(pz)) <= this.half ? [px, pz] : null; }
      prev = t; t += Math.max(0.3, gap * 0.55); if (t > 30000) return null;
    }
    return null;
  }
  screen(x: number, z: number, w: number, h: number): Pt | null {
    const v = new THREE.Vector3(x, this.hf.at(x, z) + 1, z).project(this.camera);
    return v.z > 1 ? null : [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * h];
  }
  setCursor(p: Pt | null, r = 0) { this.terrain.cursor.value.set(p?.[0] ?? 0, p?.[1] ?? 0, r, p ? 1 : 0); }

  // ————— poligono da geometra —————
  drawPolygon(pts: Pt[], hover: Pt | null) {
    this.poly.traverse((o) => { if (o instanceof THREE.Mesh || o instanceof THREE.Line) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } }); this.poly.clear();
    if (!pts.length) return;
    const all = hover ? [...pts, hover] : pts, v: number[] = [];
    const seg = (a: Pt, b: Pt) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / 12)); for (let i = 0; i < n; i++) for (const t of [i / n, (i + 1) / n]) { const x = lerp(a[0], b[0], t), z = lerp(a[1], b[1], t); v.push(x, this.hf.at(x, z) + 1.5, z); } };
    for (let i = 1; i < all.length; i++) seg(all[i - 1], all[i]);
    if (all.length > 2) seg(all[all.length - 1], all[0]);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    const line = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: new THREE.Color(3, 1.7, 0), depthTest: false, transparent: true, fog: false })); line.renderOrder = 50; this.poly.add(line);
    for (const [x, z] of pts) { // paline bianche e rosse
      const y = this.hf.at(x, z), k = Math.max(1, this.camera.position.distanceTo(new THREE.Vector3(x, y, z)) / 260);
      for (let i = 0; i < 4; i++) { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.35 * k, 0.35 * k, 2 * k, 8), new THREE.MeshBasicMaterial({ color: i % 2 ? 0xffffff : 0xe02a12, depthTest: false, transparent: true, fog: false })); m.position.set(x, y + (i * 2 + 1) * k, z); m.renderOrder = 51; this.poly.add(m); }
    }
  }

  // ————— cemento —————
  get clock() { return this.shared.uClock.value; }
  /** Applica un'operazione (intera, o solo i nuovi punti di una pennellata). */
  apply(op: Op, instant = false): PourResult {
    const now = this.clock, bd = build(op.b), res: PourResult = { m2: 0, nature: 0, water: 0 };
    const o: PourOpts = { mat: op.m, parking: op.b === 'parcheggio', now, instant };
    const sum = (r: PourResult) => { res.m2 += r.m2; res.nature += r.nature; res.water += r.water; };
    let bx: [number, number, number, number] = [-this.half, -this.half, this.half, this.half], cx = 0, cz = 0, speed = 60;
    if (op.k === 'brush') {
      const r = op.r; let prev: Pt | null = null; bx = [Infinity, Infinity, -Infinity, -Infinity];
      for (const p of op.p) {
        const n = prev ? Math.max(1, Math.ceil(Math.hypot(p[0] - prev[0], p[1] - prev[1]) / (r * 0.4))) : 1;
        for (let i = 1; i <= n; i++) { const t = i / n, x = prev ? lerp(prev[0], p[0], t) : p[0], z = prev ? lerp(prev[1], p[1], t) : p[1]; sum(this.mask.disc(x, z, r, { ...o, speed: speed = Math.max(40, r * 2.2) })); }
        bx = [Math.min(bx[0], p[0] - r), Math.min(bx[1], p[1] - r), Math.max(bx[2], p[0] + r), Math.max(bx[3], p[1] + r)]; prev = p;
      }
      [cx, cz] = op.p[op.p.length - 1];
    } else if (op.k === 'poly') {
      const xs = op.p.map((p) => p[0]), zs = op.p.map((p) => p[1]); bx = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
      cx = xs.reduce((a, b) => a + b, 0) / xs.length; cz = zs.reduce((a, b) => a + b, 0) / zs.length;
      speed = clamp(Math.hypot(bx[2] - bx[0], bx[3] - bx[1]) / 7, 25, 400); sum(this.mask.polygon(op.p, { ...o, speed }));
    } else if (op.k === 'all') {
      [cx, cz] = op.p[0]; speed = 300; sum(this.mask.all(cx, cz, op.what, { ...o, speed }));
    } else {
      [cx, cz] = op.p[0]; speed = 70; sum(this.mask.disc(cx, cz, op.b === 'svincolo' ? 128 : bd.radius, { ...o, speed }));
      this.place(op.b, cx, cz, op.a, now + 0.5, op.m, true, instant);
    }
    const delay = (x: number, z: number) => (instant ? 0 : Math.hypot(x - cx, z - cz) / speed);
    if (op.raze && op.b !== 'palazzoni' && op.b !== 'capannoni') {
      const r = Math.hypot(bx[2] - bx[0], bx[3] - bx[1]) / 2;
      let n = 0;
      for (const i of this.buildings.near((bx[0] + bx[2]) / 2, (bx[1] + bx[3]) / 2, r)) { const b = this.buildings.list[i]; if (this.mask.isCovered(b.x, b.z)) { this.knock(i, now + delay(b.x, b.z) + 0.3, instant, n++ < 14); } }
    }
    const cells = op.k === 'brush' ? op.p.flatMap((p) => cellsFor({ ...op, p: [p] }, this.half)) : cellsFor(op, this.half).filter((c) => op.k !== 'all' || (this.mask.landAt(c.x, c.z) === 2) === (op.what === 'water'));
    cells.sort((a, b) => delay(a.x, a.z) - delay(b.x, b.z));
    let shown = 0;
    for (const c of cells) {
      if (this.occupied.has(c.key) || !this.works.free(c.x, c.z, bd.radius)) continue;
      if (!op.raze && this.buildings.near(c.x, c.z, bd.radius * 0.8).length) continue;
      if (this.place(op.b, c.x, c.z, 0, now + delay(c.x, c.z) + 0.4, op.m, shown < 5, instant)) { this.occupied.add(c.key); shown++; }
    }
    if (op.b === 'parcheggio') this.traffic.park(...bx, (x, z) => this.mask.isCovered(x, z) && this.works.free(x, z, 2) && !this.buildings.near(x, z, 2).length && this.fresh(x, z));
    if (res.m2 > 0) {
      const t = this.trees.sweep((x, z) => this.mask.isCovered(x, z)); this.treesDown += t.count;
      if (!instant) {
        if (t.count) this.onFx({ kind: 'pop', size: t.count });
        t.some.forEach((i) => { const x = this.trees.x[i], z = this.trees.z[i]; this.after(delay(x, z) + 0.2, () => this.dust.puff(x, this.hf.at(x, z) + 4, z, 3, 2, 1.5)); });
        this.onFx({ kind: 'pour', size: res.m2 });
      }
    }
    this.m3 += res.m2 * material(op.m).thickness;
    return res;
  }
  private parkedCells = new Set<number>();
  private fresh(x: number, z: number) { const k = Math.round(x * 2) * 20000 + Math.round(z * 2); if (this.parkedCells.has(k)) return false; this.parkedCells.add(k); return true; }
  private place(b: BuildId, x: number, z: number, a: number, birth: number, m: number, show: boolean, instant: boolean): boolean {
    const r = build(b).radius, y = seat(this.hf, b, x, z, r);
    if (!this.works.add(b, x, y, z, b === 'svincolo' ? 110 : r, a, instant ? 0 : birth, m)) return false;
    const reach = b === 'svincolo' ? 95 : b === 'diga' ? 100 : r; let n = 0;
    for (const i of this.buildings.near(x, z, reach * 0.85)) this.knock(i, birth - 0.4, instant, n++ < 4 && show);
    this.m3 += VOLUME[b];
    if (b === 'svincolo') svincoloPaths().forEach((p, i) => this.traffic.addPath(p.map(([px, py, pz]) => [x + px * Math.cos(a) + pz * Math.sin(a), y + py + 0.05, z - px * Math.sin(a) + pz * Math.cos(a)]), i < 2 ? 7 : 2));
    if (show && !instant) this.after(birth - this.clock, () => { const h = this.works.height(b); this.cranes.raise(x + r * 0.75, y, z + r * 0.6, h); this.dust.puff(x, y + 1, z, Math.min(16, 5 + r * 0.25), 14, r * 0.8); this.onFx({ kind: 'build', size: r }); });
    return true;
  }
  private knock(i: number, at: number, instant: boolean, show: boolean) {
    if (this.buildings.razed[i]) return;
    const b = this.buildings.list[i]; this.buildings.razed[i] = 1; this.razed++;
    // il crollo parte dall'istante scritto nella maschera sotto il centro dell'edificio
    this.mask.raze(b.x, b.z, instant ? 0 : at);
    if (show && !instant) this.after(at - this.clock + 0.3, () => { const y = this.hf.at(b.x, b.z); this.dust.puff(b.x, y + 2, b.z, clamp(b.r * 0.7, 5, 16), 12, b.r); this.onFx({ kind: 'crash', size: b.h }); });
  }
  private after(s: number, fn: () => void) { this.later.push({ at: this.clock + Math.max(0, s), fn }); }

  /** Riparte dal verde e rigioca le operazioni: così funziona anche "annulla". */
  replay(ops: Op[]) {
    this.mask.reset(); this.works.clear(); this.cranes.clear(); this.traffic.clearExtra(); this.occupied.clear(); this.parkedCells.clear(); this.later = [];
    this.buildings.razed.fill(0); this.trees.dead.fill(0); this.m3 = this.razed = this.treesDown = 0;
    for (const op of ops) this.apply(op, true);
  }
  get stats(): Stats {
    const m = this.mask;
    return { m2: m.coveredM2, m3: this.m3, trees: this.treesDown, razed: this.razed, works: this.works.placed.length, nature: m.natureLeft, land: m.landCovered, water: m.waterCovered * m.texel ** 2 };
  }
  get treeTotal() { return this.trees.dead.length; }
  get buildingTotal() { return this.buildings.list.length; }
  /** Mostra il luogo com'era. */
  setBefore(on: boolean) { this.shared.uShow.value = on ? 0 : 1; this.works.group.visible = !on; this.cranes.group.visible = !on; this.traffic.parked.visible = !on; this.dust.points.visible = !on; }

  update(dt: number, aspect: number, pxHeight: number) {
    const s = this.shared; if (this.hiReady && s.uHi.value.y < 1) s.uHi.value.y = Math.min(1, s.uHi.value.y + dt); s.uTime.value += dt; s.uClock.value += dt;
    if (s.uClock.value > 3900) { this.mask.rebase(3800); this.works.rebase(3800); this.later.forEach((l) => (l.at -= 3800)); s.uClock.value -= 3800; }
    if (this.later.length) { const now = this.clock, due = this.later.filter((l) => l.at <= now); if (due.length) { this.later = this.later.filter((l) => l.at > now); due.forEach((l) => l.fn()); } }
    this.traffic.update(dt); this.cranes.update(dt);
    const cam = this.camera, c = this.controls; cam.aspect = aspect;
    if (this.intro) {
      const i = this.intro; i.t += dt / 5.2; const t = clamp(i.t, 0, 1), e = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2, y = c.target.y;
      // spirale discendente in coordinate sferiche attorno al bersaglio
      const to = i.to.clone().sub(c.target), d1 = to.length(), pol1 = Math.acos(to.y / d1), az1 = Math.atan2(to.x, to.z);
      const dist = Math.exp(lerp(Math.log(HANDOFF), Math.log(d1), e)), pol = Math.max(1e-4, pol1 * smooth(e)), az = az1 * e;
      cam.position.set(Math.sin(pol) * Math.sin(az) * dist, y + Math.cos(pol) * dist, Math.sin(pol) * Math.cos(az) * dist); cam.lookAt(c.target);
      if (t >= 1) { this.intro = null; c.enabled = true; i.done(); }
    } else {
      this.fly(dt); c.update();
      const g = this.hf.at(cam.position.x, cam.position.z) + 6; if (cam.position.y < g) cam.position.y = g;
    }
    const dist = cam.position.distanceTo(c.target), alt = Math.max(5, cam.position.y - this.hf.at(cam.position.x, cam.position.z));
    cam.near = clamp(alt * 0.08, 0.8, 200); cam.updateProjectionMatrix();
    const fog = this.scene.fog as THREE.Fog; fog.near = 900 + alt * 1.3; fog.far = this.farHalf * 0.98 + alt * 1.6;
    // ombre: la finestra segue lo sguardo e si aggancia ai texel per non tremolare
    const ext = clamp(dist * 0.95, 110, this.half * 1.35), sc = this.sun.shadow.camera, st = (2 * ext) / this.sun.shadow.mapSize.x;
    const tg = this.sun.target.position.copy(c.target); tg.x = Math.round(tg.x / st) * st; tg.z = Math.round(tg.z / st) * st; tg.y = this.hf.at(tg.x, tg.z);
    this.sun.position.copy(tg).addScaledVector(this.sky.dir, 3500);
    if (Math.abs(sc.right - ext) > ext * 0.04) { sc.left = sc.bottom = -ext; sc.right = sc.top = ext; sc.near = 200; sc.far = 7000; sc.updateProjectionMatrix(); this.sun.shadow.normalBias = 0.12 + st * 1.2; }
    this.dust.update(dt, pxHeight / (2 * Math.tan((FOV * Math.PI) / 360)), HOURS[this.hour].fog);
    const u = this.sky.mesh.material.uniforms; u.uTime.value = s.uTime.value; u.uGrey.value = this.mask.natureTotal ? 1 - this.mask.natureLeft : 0;
    this.flush();
  }
  private fly(dt: number) {
    if (!this.keys.size) return;
    const c = this.controls, cam = this.camera, d = cam.position.distanceTo(c.target), v = new THREE.Vector3(), f = new THREE.Vector3().subVectors(c.target, cam.position).setY(0);
    if (f.lengthSq() < 1e-6) f.set(0, 0, -1).applyQuaternion(cam.quaternion).setY(0);
    f.normalize(); const r = new THREE.Vector3(-f.z, 0, f.x), k = this.keys, has = (...a: string[]) => a.some((q) => k.has(q));
    if (has('w', 'arrowup')) v.add(f); if (has('s', 'arrowdown')) v.sub(f); if (has('d', 'arrowright')) v.add(r); if (has('a', 'arrowleft')) v.sub(r);
    if (v.lengthSq()) { v.normalize().multiplyScalar(dt * Math.max(60, d * 0.75)); c.target.add(v); cam.position.add(v); }
    const turn = (has('e') ? 1 : 0) - (has('q') ? 1 : 0);
    if (turn) { const o = cam.position.clone().sub(c.target).applyAxisAngle(new THREE.Vector3(0, 1, 0), turn * dt * 1.1); cam.position.copy(c.target).add(o); }
    const L = this.half * 1.05; for (const a of ['x', 'z'] as const) { const q = clamp(c.target[a], -L, L); cam.position[a] += q - c.target[a]; c.target[a] = q; }
  }
  /** Carica sulla GPU solo le righe di maschera toccate. */
  private flush() {
    const d = this.mask.dirty; if (!d) return; this.mask.dirty = null;
    const n = this.mask.size, w = d.x1 - d.x0 + 1;
    if (w * (d.y1 - d.y0 + 1) < n * n * 0.25) for (let y = d.y0; y <= d.y1; y++) this.maskTex.addUpdateRange((y * n + d.x0) * 4, w * 4); else this.maskTex.clearUpdateRanges();
    this.maskTex.needsUpdate = true;
  }
  get azimuth() { return Math.atan2(this.camera.position.x - this.controls.target.x, this.camera.position.z - this.controls.target.z); }

  dispose() {
    this.live.abort();
    this.controls?.dispose();
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh || o instanceof THREE.Points)) return;
      o.geometry.dispose(); for (const m of [o.material].flat() as THREE.Material[]) { const t = (m as THREE.MeshStandardMaterial).map; t?.dispose(); m.dispose(); }
      if (o instanceof THREE.InstancedMesh) o.dispose();
    });
    this.textures.forEach((t) => t.dispose()); this.maskTex.dispose(); this.env?.dispose(); this.pmrem.dispose(); this.sun.shadow.map?.dispose();
  }
  private textures: THREE.Texture[] = [];
  own(...t: THREE.Texture[]) { this.textures.push(...t); return this; }
}
