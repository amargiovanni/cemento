import * as THREE from 'three';
import { clamp, smooth } from '../geo';
import type { BuildId } from '../game/catalog';
import { FACADE, inject, MASK, NOISE, patch, SURFACE, type Shared } from './glsl';

type RGB = [number, number, number];
const GREY: RGB = [0.36, 0.355, 0.34], DARK: RGB = [0.16, 0.16, 0.165], YEL: RGB = [0.95, 0.52, 0.02], WHITE: RGB = [0.7, 0.69, 0.66];
/** Tipo di superficie: 0 calcestruzzo colorato, 1 facciata con finestre, 2 piano nel materiale scelto, 3 vernice/metallo */
type Kind = 0 | 1 | 2 | 3;

class Builder {
  private pos: number[] = []; private nor: number[] = []; private uv: number[] = []; private col: number[] = []; private kind: number[] = []; private idx: number[] = [];
  add(g: THREE.BufferGeometry, x: number, y: number, z: number, c: RGB, k: Kind = 0, rot?: [number, number, number]) {
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...(rot ?? [0, 0, 0]))).setPosition(x, y, z);
    g.applyMatrix4(m);
    const p = g.attributes.position, n = g.attributes.normal, b = this.pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i), py = p.getY(i), pz = p.getZ(i), nx = n.getX(i), ny = n.getY(i), nz = n.getZ(i);
      this.pos.push(px, py, pz); this.nor.push(nx, ny, nz); this.col.push(...c); this.kind.push(k);
      if (Math.abs(ny) > 0.6) this.uv.push(px, pz); else this.uv.push(Math.abs(nx) > Math.abs(nz) ? pz : px, py);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(b + g.index.getX(i)); else for (let i = 0; i < p.count; i++) this.idx.push(b + i);
    return this;
  }
  box(w: number, h: number, d: number, x: number, y: number, z: number, c: RGB, k: Kind = 0, rot?: [number, number, number]) { return this.add(new THREE.BoxGeometry(w, h, d), x, y + h / 2, z, c, k, rot); }
  cyl(r0: number, r1: number, h: number, x: number, y: number, z: number, c: RGB, k: Kind = 0, seg = 14) { return this.add(new THREE.CylinderGeometry(r1, r0, h, seg), x, y + h / 2, z, c, k); }
  sph(r: number, x: number, y: number, z: number, c: RGB, k: Kind = 0, sy = 1) { return this.add(new THREE.SphereGeometry(r, 18, 12).scale(1, sy, 1), x, y, z, c, k); }
  /** Arto: cilindro tra due punti. */
  limb(a: RGB, b: RGB, r: number, c: RGB, k: Kind = 0) {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A);
    const g = new THREE.CapsuleGeometry(r, d.length(), 4, 10).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
    return this.add(g, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, c, k);
  }
  /** Superficie rigata tra sezioni consecutive (ciascuna una spezzata chiusa di punti 3D). */
  loft(sections: THREE.Vector3[][], c: RGB, kinds: Kind[]) {
    const n = sections[0].length;
    for (let s = 0; s + 1 < sections.length; s++) for (let i = 0; i < n; i++) {
      const a = sections[s][i], b = sections[s][(i + 1) % n], d = sections[s + 1][i], e = sections[s + 1][(i + 1) % n];
      const N = b.clone().sub(a).cross(d.clone().sub(a)).normalize(), k = this.pos.length / 3;
      for (const v of [a, b, d, e]) { this.pos.push(v.x, v.y, v.z); this.nor.push(N.x, N.y, N.z); this.col.push(...c); this.kind.push(kinds[i]);
        if (Math.abs(N.y) > 0.6) this.uv.push(v.x, v.z); else this.uv.push(Math.abs(N.x) > Math.abs(N.z) ? v.z : v.x, v.y); }
      this.idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
    }
    return this;
  }
  /** Ingrandisce tutto ciò che è stato aggiunto dal vertice `from`, attorno all'asse e alla quota y0. */
  scale(from: number, k: number, y0: number) { for (let i = from * 3; i < this.pos.length; i += 3) { this.pos[i] *= k; this.pos[i + 1] = y0 + (this.pos[i + 1] - y0) * k; this.pos[i + 2] *= k; } return this; }
  get size() { return this.pos.length / 3; }
  build() {
    const g = new THREE.BufferGeometry(), f = (n: string, a: number[], k: number) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, k));
    f('position', this.pos, 3); f('normal', this.nor, 3); f('uv', this.uv, 2); f('aCol', this.col, 3); f('aKind', this.kind, 1); g.setIndex(this.idx);
    return g;
  }
}

function palazzone(v: number) {
  const b = new Builder(), floors = [9, 13, 7][v], h = floors * 3.1 + 1, w = [27, 18, 31][v], d = [12, 16, 11][v];
  const wall: RGB = ([[0.5, 0.46, 0.38], [0.42, 0.42, 0.41], [0.5, 0.4, 0.3]] as RGB[])[v], par: RGB = ([[0.4, 0.2, 0.1], [0.55, 0.53, 0.48], [0.22, 0.27, 0.24]] as RGB[])[v];
  b.box(w, h + 14, d, 0, -14, 0, wall, 1).box(w + 0.5, 0.9, d + 0.5, 0, h - 0.1, 0, GREY);
  for (let f = 1; f < floors; f++) for (const s of [-1, 1]) {
    if (v === 1 && s < 0) continue;
    const bw = v === 0 ? w * 0.42 : w * 0.86;
    for (const x of v === 0 ? [-w * 0.26, w * 0.26] : [0]) b.box(bw, 0.2, 1.5, x, f * 3.1, s * (d / 2 + 0.7), GREY).box(bw, 0.95, 0.12, x, f * 3.1 + 0.2, s * (d / 2 + 1.42), par, 3);
  }
  b.box(4.5, 3.2, 4, -w * 0.2, h + 0.7, 0, GREY).box(3, 2.4, 3, w * 0.24, h + 0.7, 1, GREY);
  b.cyl(0.05, 0.03, 5, w * 0.1, h + 0.7, -2, DARK, 3, 5).box(1.6, 0.05, 0.05, w * 0.1, h + 4.6, -2, DARK, 3);
  for (let i = 0; i < 4; i++) b.box(1.1, 0.8, 0.8, w * 0.05 + i * 1.7, h + 0.7, 3, WHITE, 3);
  return { g: b.build(), h: h + 6 };
}
function capannone() {
  const b = new Builder(), w = 44, d = 26, h = 9;
  b.box(w, h + 12, d, 0, -12, 0, [0.44, 0.43, 0.41]).box(w + 0.6, 0.8, d + 0.6, 0, h - 0.2, 0, [0.12, 0.2, 0.3], 3);
  for (let i = 0; i < 5; i++) { // coperture a shed
    const x = -w / 2 + (i + 0.5) * (w / 5), s = w / 5;
    b.loft([-1, 1].map((q) => [new THREE.Vector3(x - s / 2, h + 0.5, q * d * 0.48), new THREE.Vector3(x - s / 2, h + 3, q * d * 0.48), new THREE.Vector3(x + s / 2, h + 0.5, q * d * 0.48)]), [0.3, 0.31, 0.32], [3, 0, 0]);
    for (const q of [-1, 1]) b.add(tri(x - s / 2, h + 0.5, x - s / 2, h + 3, x + s / 2, h + 0.5, q * d * 0.48, q), 0, 0, 0, GREY);
  }
  for (let i = 0; i < 4; i++) b.box(5, 5.2, 0.3, -15 + i * 10, 0, d / 2, i === 1 ? [0.6, 0.09, 0.05] : [0.25, 0.27, 0.29], 3);
  for (let i = 1; i < 12; i++) for (const s of [-1, 1]) b.box(0.25, h, 0.2, -w / 2 + (i * w) / 12, 0, s * (d / 2 + 0.05), DARK);
  b.box(9, 2.2, 0.3, 14, h - 2.9, d / 2 + 0.25, YEL, 3);
  return { g: b.build(), h: h + 4 };
}
function tri(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, z: number, s: number) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(s < 0 ? [x0, y0, z, x1, y1, z, x2, y2, z] : [x0, y0, z, x2, y2, z, x1, y1, z], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, s, 0, 0, s, 0, 0, s], 3));
  return g;
}
function rotonda() {
  const b = new Builder();
  b.cyl(39, 38, 14.3, 0, -14, 0, GREY, 2, 72).cyl(18.6, 18.3, 0.9, 0, 0, 0, [0.62, 0.6, 0.56], 0, 56);
  for (let i = 0; i < 40; i++) { const a = (i / 40) * 6.2832; b.box(2.4, 0.08, 0.35, Math.cos(a) * 37.2, 0.3, Math.sin(a) * 37.2, i % 2 ? WHITE : YEL, 3, [0, -a + Math.PI / 2, 0]); }
  for (let i = 0; i < 28; i++) { const a = (i / 28) * 6.2832; b.box(3, 0.06, 0.25, Math.cos(a) * 26.5, 0.3, Math.sin(a) * 26.5, WHITE, 3, [0, -a + Math.PI / 2, 0]); }
  // piedistallo
  const from = b.size;
  b.cyl(8, 7.2, 1.2, 0, 0.9, 0, GREY, 0, 8).box(7.4, 4.6, 7.4, 0, 2.1, 0, [0.42, 0.41, 0.39]).box(8.2, 0.6, 8.2, 0, 6.7, 0, GREY);
  for (const s of [-1, 1]) b.box(4.6, 1.7, 0.16, 0, 3.6, s * 3.76, [0.5, 0.33, 0.1], 3);
  // il Geometra
  const S: RGB = [0.47, 0.46, 0.44], y = 7.3;
  b.limb([-0.9, y + 0.5, 0], [-0.7, y + 5, 0], 0.62, S).limb([1, y + 0.5, 0.5], [0.7, y + 5, 0], 0.62, S);
  b.box(1.4, 0.7, 2.3, -0.95, y, 0.4, S).box(1.4, 0.7, 2.3, 1.05, y, 0.9, S);
  b.add(new THREE.CapsuleGeometry(1.45, 2.6, 6, 16).scale(1.08, 1, 0.8), 0, y + 7.4, 0, S);
  b.sph(1.35, 0, y + 6.6, 0.55, S); // la pancia, simbolo di competenza
  b.limb([-1.5, y + 9.2, 0], [-2.7, y + 7.2, 0.9], 0.42, S).limb([-2.7, y + 7.2, 0.9], [-1.5, y + 6.6, 2], 0.38, S);
  b.limb([1.5, y + 9.2, 0], [3.5, y + 10.6, 1], 0.42, S).limb([3.5, y + 10.6, 1], [5.3, y + 12.4, 2], 0.36, S).limb([5.3, y + 12.4, 2], [6, y + 13.1, 2.4], 0.14, S);
  b.limb([-2.6, y + 6.9, 1.6], [0.8, y + 6.5, 2.3], 0.3, WHITE, 3); // rotolo dei disegni
  b.cyl(0.55, 0.5, 0.9, 0, y + 9.6, 0, S).sph(1.12, 0, y + 11.3, 0.05, S, 0, 1.12);
  b.sph(0.24, 0, y + 11.2, 1.18, S).box(1.25, 0.3, 0.4, 0, y + 10.62, 1, DARK); // naso e baffi
  b.box(0.62, 0.42, 0.1, -0.42, y + 11.35, 1.06, DARK, 3).box(0.62, 0.42, 0.1, 0.42, y + 11.35, 1.06, DARK, 3);
  b.add(new THREE.SphereGeometry(1.32, 20, 10, 0, 6.2832, 0, 1.62), 0, y + 11.75, 0, YEL, 3).cyl(1.68, 1.62, 0.14, 0, y + 11.68, 0.14, YEL, 3, 24).box(0.34, 0.3, 2.3, 0, y + 12.85, 0, YEL, 3);
  // teodolite
  for (let i = 0; i < 3; i++) { const a = i * 2.094; b.limb([-4.6 + Math.cos(a) * 1.5, 0.9 + 0.1, 5.6 + Math.sin(a) * 1.5], [-4.6, 5.4, 5.6], 0.12, YEL, 3); }
  b.box(0.9, 1.1, 0.7, -4.6, 5.4, 5.6, DARK, 3).limb([-4.6, 6, 5], [-4.6, 6, 6.6], 0.26, DARK, 3);
  b.scale(from, 1.85, 0.9);
  return { g: b.build(), h: 40 };
}
type P3 = [number, number, number];
/** Tracciati dello svincolo: servono sia alla geometria sia al traffico. */
export function svincoloPaths(): P3[][] {
  const out: P3[][] = [], prof = (t: number, H: number) => H * smooth((150 - Math.abs(t)) / 72);
  const A: P3[] = [], B: P3[] = [];
  for (let i = -30; i <= 30; i++) { const t = i * 5; A.push([t, prof(t, 7.5) + 0.3, 0]); B.push([0, prof(t, 15) + 0.3, t]); }
  out.push(A, B);
  for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const c = 44, r = 37, p: P3[] = [];
    for (let i = 0; i <= 40; i++) { const t = i / 40, a = Math.PI - t * Math.PI * 1.5; p.push([sx * (c + Math.cos(a) * r), 15.3 - 7.5 * smooth(t), sz * (c + Math.sin(a) * r)]); }
    out.push(p);
  }
  return out;
}
function svincolo() {
  const b = new Builder();
  svincoloPaths().forEach((p, n) => {
    const w = n < 2 ? 7 : 3.4, sec: THREE.Vector3[][] = [];
    p.forEach((q, i) => {
      const a = p[Math.max(0, i - 1)], c = p[Math.min(p.length - 1, i + 1)], l = Math.hypot(c[0] - a[0], c[2] - a[2]) || 1, nx = -(c[2] - a[2]) / l, nz = (c[0] - a[0]) / l;
      const v = (o: number, y: number) => new THREE.Vector3(q[0] + nx * o, q[1] + y, q[2] + nz * o);
      sec.push([v(-w, 0), v(-w, 0.95), v(-w - 0.35, 0.95), v(-w - 0.35, -0.9), v(-w * 0.45, -1.7), v(w * 0.45, -1.7), v(w + 0.35, -0.9), v(w + 0.35, 0.95), v(w, 0.95), v(w, 0)]);
      if (i % 6 === 3 && q[1] > 3) b.box(n < 2 ? 5.4 : 2.6, 1.1, 1.8, q[0], q[1] - 2.7, q[2], GREY, 0, [0, -Math.atan2(nz, nx), 0]).cyl(1.15, 1, q[1] + 12, q[0], -14, q[2], GREY, 0, 12);
    });
    b.loft(sec, GREY, [0, 0, 0, 0, 0, 0, 0, 0, 0, 2]);
    if (n < 2) for (let i = 1; i < p.length - 1; i += 2) for (const o of [-0.12, 0.12]) b.box(n ? 0.14 : 4, 0.05, n ? 4 : 0.14, p[i][0] + (n ? o : 0), p[i][1] + 0.02, p[i][2] + (n ? 0 : o), WHITE, 3);
  });
  return { g: b.build(), h: 18 };
}
function diga() {
  const b = new Builder(), H = 46, sec: THREE.Vector3[][] = [], cr = (x: number) => 34 * (1 - (x / 120) ** 2);
  for (let i = 0; i <= 32; i++) {
    const x = -120 + i * 7.5, z = cr(x), v = (o: number, y: number) => new THREE.Vector3(x * (1 - o * 0.002), y, z - o);
    sec.push([v(5, H), v(5, H - 4), v(5, -25), v(-24, -25), v(-20, 0), v(-9, H * 0.55), v(-5, H - 4), v(-5, H)].reverse());
  }
  b.loft(sec, GREY, [0, 0, 0, 0, 0, 0, 0, 2]);
  for (const e of [0, 32]) { const s = Math.sign(e - 16) * 120; b.box(12, H + 29, 36, s, -25, cr(120) + 7, GREY).box(14, 1.4, 38, s, H + 4, cr(120) + 7, DARK); }
  for (let i = 0; i <= 16; i++) { const x = -112 + i * 14; b.box(1.6, H * 0.86 + 20, 9, x, -20, cr(x) + 11, [0.4, 0.39, 0.37]); }
  for (let i = 0; i < 31; i++) { const x = -112.5 + i * 7.5, r = Math.atan(-(68 * x) / 14400); for (const o of [-4.8, 4.8]) b.box(7.8, 1.2, 0.35, x, H, cr(x) + o, WHITE, 0, [0, -r, 0]); }
  for (const x of [-22, 0, 22]) b.box(10, 1.2, 3.5, x, H + 5, cr(x), YEL, 3).box(1.4, 6, 3, x - 5, H, cr(x), GREY).box(1.4, 6, 3, x + 5, H, cr(x), GREY);
  return { g: b.build(), h: H + 8 };
}

export type Placed = { b: BuildId; x: number; z: number; y: number; r: number };
const CAP: Record<string, number> = { palazzoni: 1500, capannoni: 1800, rotonda: 60, svincolo: 14, diga: 14 };

class Batch {
  readonly mesh: THREE.InstancedMesh; private inst: THREE.InstancedBufferAttribute; count = 0;
  constructor(g: THREE.BufferGeometry, readonly h: number, cap: number, mat: THREE.Material, depth: THREE.Material) {
    this.inst = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); g.setAttribute('aInst', this.inst);
    this.mesh = new THREE.InstancedMesh(g, mat, cap); this.mesh.count = 0; this.mesh.visible = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true; this.mesh.customDepthMaterial = depth; this.mesh.frustumCulled = false;
  }
  get full() { return this.count >= this.inst.count; }
  add(m: THREE.Matrix4, birth: number, seed: number, mat: number) {
    const i = this.count++; this.mesh.setMatrixAt(i, m); this.inst.setXYZW(i, birth, this.h, seed, mat);
    this.mesh.count = this.count; this.mesh.visible = true; this.mesh.instanceMatrix.needsUpdate = true; this.inst.needsUpdate = true;
  }
  clear() { this.count = this.mesh.count = 0; this.mesh.visible = false; }
  rebase(s: number) { for (let i = 0; i < this.count; i++) this.inst.setX(i, this.inst.getX(i) - s); this.inst.needsUpdate = true; }
}

export class Structures {
  readonly group = new THREE.Group();
  readonly placed: Placed[] = [];
  private batches: Record<string, Batch[]>;
  constructor(shared: Shared) {
    const mat = this.material(shared), depth = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), 'opere-ombra', shared, (s) => this.vertex(s, false));
    const mk = (id: string, l: { g: THREE.BufferGeometry; h: number }[]) => l.map((q) => new Batch(q.g, q.h, CAP[id], mat, depth));
    this.batches = { palazzoni: mk('palazzoni', [0, 1, 2].map(palazzone)), capannoni: mk('capannoni', [capannone()]), rotonda: mk('rotonda', [rotonda()]), svincolo: mk('svincolo', [svincolo()]), diga: mk('diga', [diga()]) };
    for (const l of Object.values(this.batches)) for (const b of l) this.group.add(b.mesh);
  }
  free(x: number, z: number, r: number) { return !this.placed.some((p) => Math.hypot(p.x - x, p.z - z) < (p.r + r) * 0.92); }
  height(b: BuildId) { return this.batches[b][0].h; }
  add(b: BuildId, x: number, y: number, z: number, r: number, angle: number, birth: number, mat: number): boolean {
    const seed = Math.abs(Math.sin(x * 3.17 + z * 7.31) * 9173.13) % 1, l = this.batches[b], t = l[Math.floor(seed * l.length)];
    if (t.full) return false;
    const a = b === 'palazzoni' ? angle + Math.floor(seed * 40) % 2 * Math.PI / 2 : angle;
    t.add(new THREE.Matrix4().makeRotationY(a).setPosition(x, y, z), birth, seed, mat);
    this.placed.push({ b, x, z, y, r }); return true;
  }
  clear() { this.placed.length = 0; for (const l of Object.values(this.batches)) l.forEach((b) => b.clear()); }
  rebase(s: number) { for (const l of Object.values(this.batches)) l.forEach((b) => b.rebase(s)); }

  private vertex(s: { vertexShader: string }, vis: boolean) {
    s.vertexShader = inject(s.vertexShader, '#include <common>', `#include <common>
      attribute vec4 aInst;${vis ? 'attribute vec3 aCol;attribute float aKind;varying vec2 vU;varying vec3 vCol;varying float vK;varying vec4 vI;varying vec3 vW;varying float vL;' : ''}uniform float uClock;`);
    // l'opera sale come una stampa 3D: tutto ciò che supera la quota di getto viene schiacciato lì
    s.vertexShader = inject(s.vertexShader, '#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
      float g=clamp((uClock-aInst.x)/(2.2+aInst.y*.05),0.,1.);g=1.-pow(1.-g,2.2);
      float lim=mix(-14.,aInst.y,g);
      ${vis ? 'vU=uv;vCol=aCol;vK=aKind;vI=aInst;vW=(instanceMatrix*vec4(position,1.)).xyz;vL=g<1.?lim-min(position.y,lim):99.;' : ''}
      transformed.y=min(transformed.y,lim);if(g<=0.)transformed=vec3(0.,-9999.,0.);`);
  }
  private material(shared: Shared) {
    return patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), 'opere', shared, (s) => {
      this.vertex(s, true);
      let f = s.fragmentShader;
      f = inject(f, '#include <common>', `#include <common>
        varying vec2 vU;varying vec3 vCol;varying float vK;varying vec4 vI;varying vec3 vW;varying float vL;${NOISE}${MASK}${SURFACE}${FACADE}float gR,gM;vec3 gEm;`);
      f = inject(f, '#include <map_fragment>', /* glsl */ `
        vec3 c;gEm=vec3(0.);gM=0.;float fw=max(length(dFdx(vU)),length(dFdy(vU))),age=uClock-vI.x;int mt=int(vI.w+.5);
        if(vK<.5){
          float st=fbm(vU*vec2(.3,.09)+vI.z*20.);
          c=vCol*(.7+.5*st)*(.92+.16*vn(vU*5.));
          float j=max(lineAA(fract(vU.y/2.5)*2.5,.03,fw),lineAA(fract(vU.x/2.5)*2.5,.03,fw));c*=1.-.3*j;
          if(mt==5)c*=1.12;gR=mt==5?.25:.85;c*=mix(.62,1.,smoothstep(2.,20.,age));gR*=mix(.4,1.,smoothstep(2.,20.,age));
        }else if(vK<1.5){facade(vU,vI.z,1.,vI.y-6.,vCol*(.85+.3*hash1(vec2(vI.z,3.))),fw,c,gR,gEm);}
        else if(vK<2.5){float sh;surface(mt,false,vW.xz,age,fw,c,gR,sh);}
        else{c=vCol*(.86+.2*fbm(vU*.8));gR=.42;gM=.15;}
        if(vL<.5)c=mix(c,vec3(.2,.2,.19),.6);
        diffuseColor.rgb=c;`);
      f = inject(f, '#include <roughnessmap_fragment>', 'float roughnessFactor=gR;');
      f = inject(f, '#include <metalnessmap_fragment>', 'float metalnessFactor=gM;');
      f = inject(f, '#include <emissivemap_fragment>', 'totalEmissiveRadiance+=gEm;');
      s.fragmentShader = f;
    });
  }
}

/** Quota di posa: abbastanza alta da non affogare nel pendio, con fondazioni che scendono sotto. */
export function seat(hf: { at(x: number, z: number): number }, b: BuildId, x: number, z: number, r: number) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.2832, h = hf.at(x + Math.cos(a) * r * 0.7, z + Math.sin(a) * r * 0.7); lo = Math.min(lo, h); hi = Math.max(hi, h); }
  if (b === 'diga') return clamp(hf.at(x, z), lo, lo + 12);
  return b === 'palazzoni' || b === 'capannoni' ? Math.min(hi, lo + 9) : Math.min(hi, lo + 12) + 0.1;
}
