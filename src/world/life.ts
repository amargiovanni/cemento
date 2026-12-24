import * as THREE from 'three';
import { rng } from '../geo';
import type { Road } from '../data/vector';
import type { HeightField } from './heightfield';

type Path = { p: Float32Array; d: Float32Array; len: number; speed: number; loop: boolean };

function carGeometry() {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = [];
  const add = (g: THREE.BufferGeometry, y: number, z: number, c: number) => {
    g.translate(0, y, z); const b = pos.length / 3; pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array);
    for (let i = 0; i < g.attributes.position.count; i++) col.push(c, c, c);
    for (const i of g.index!.array) idx.push(b + i);
  };
  add(new THREE.BoxGeometry(1.8, 0.7, 4.3), 0.68, 0, 1);
  const cab = new THREE.BoxGeometry(1.6, 0.62, 2.3), a = cab.attributes.position;
  for (let i = 0; i < a.count; i++) if (a.getY(i) > 0) { a.setZ(i, a.getZ(i) * 0.68); a.setX(i, a.getX(i) * 0.86); }
  add(cab, 1.32, -0.2, 0.06);
  add(new THREE.BoxGeometry(1.3, 0.05, 1.45), 1.65, -0.2, 1);
  for (const z of [-1.35, 1.35]) add(new THREE.BoxGeometry(1.86, 0.62, 0.64), 0.31, z, 0.03);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  return g;
}
const PAINT = ['#d9dadb', '#f1f1ee', '#17181a', '#7d8286', '#7a1512', '#1d3557', '#a8a9a4', '#c7c2b4', '#2f3a34', '#b98a1a'].map((c) => new THREE.Color(c));

/** Auto in movimento sulle strade vere e auto parcheggiate negli stalli. */
export class Traffic {
  readonly group = new THREE.Group();
  readonly moving: THREE.InstancedMesh; readonly parked: THREE.InstancedMesh;
  private base: Path[] = []; private extra: Path[] = [];
  private cars: { path: Path; s: number; v: number }[] = [];
  private M = new THREE.Matrix4(); private Q = new THREE.Quaternion(); private E = new THREE.Euler(0, 0, 0, 'YXZ'); private P = new THREE.Vector3(); private S = new THREE.Vector3(1, 1, 1);
  private r = rng(5);
  constructor(roads: Road[], readonly hf: HeightField, half: number, readonly max: number) {
    const g = carGeometry(), m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.25 });
    this.moving = new THREE.InstancedMesh(g, m, max + 90); this.parked = new THREE.InstancedMesh(g, m, 5200); this.parked.count = 0;
    for (const im of [this.moving, this.parked]) { im.frustumCulled = false; im.castShadow = true; for (let i = 0; i < im.instanceMatrix.count; i++) im.setColorAt(i, PAINT[Math.floor(this.r() * PAINT.length)]); this.group.add(im); }
    const speeds: Record<string, number> = { motorway: 30, trunk: 24, primary: 16, secondary: 14, tertiary: 12, minor: 9 };
    for (const rd of roads) {
      if (rd.p.some(([x, z]) => Math.abs(x) > half || Math.abs(z) > half)) continue;
      const p = this.path(rd.p.map(([x, z]) => [x, hf.at(x, z) + 0.05, z]), speeds[rd.cls] ?? 10, 2);
      if (p.len > 60) this.base.push(p);
    }
    this.fill();
  }
  private path(pts: number[][], speed: number, lane: number): Path {
    const n = pts.length, p = new Float32Array(n * 3), d = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
      p[i * 3] = pts[i][0] - ((b[2] - a[2]) / l) * lane; p[i * 3 + 1] = pts[i][1]; p[i * 3 + 2] = pts[i][2] + ((b[0] - a[0]) / l) * lane;
      if (i) d[i] = d[i - 1] + Math.hypot(p[i * 3] - p[i * 3 - 3], p[i * 3 + 2] - p[i * 3 - 1]);
    }
    return { p, d, len: d[n - 1], speed, loop: false };
  }
  addPath(pts: [number, number, number][], n: number) {
    const p = this.path(pts, 15, pts.length > 45 ? 3 : 0); this.extra.push(p);
    for (let i = 0; i < n && this.cars.length < this.moving.instanceMatrix.count; i++) this.cars.push({ path: p, s: (i / n) * p.len, v: 0.8 + this.r() * 0.4 });
  }
  clearExtra() { this.extra = []; this.fill(); this.parked.count = 0; }
  private fill() {
    this.cars = [];
    const tot = this.base.reduce((a, b) => a + b.len, 0);
    if (!tot) return;
    const n = Math.min(this.max, Math.round(tot / 220));
    for (let i = 0; i < n; i++) { let t = this.r() * tot; const path = this.base.find((b) => (t -= b.len) < 0) ?? this.base[0]; this.cars.push({ path, s: this.r() * path.len, v: 0.7 + this.r() * 0.6 }); }
  }
  /** Riempie gli stalli appena tracciati (stesso passo del disegno nello shader). */
  park(x0: number, z0: number, x1: number, z1: number, ok: (x: number, z: number) => boolean) {
    const im = this.parked, c = this.parked.instanceMatrix.count;
    for (let k = Math.floor(z0 / 16); k <= Math.ceil(z1 / 16); k++) for (const [o, ry] of [[2.5, 0], [13.5, Math.PI]]) {
      const z = k * 16 + o; if (z < z0 || z > z1) continue;
      for (let i = Math.floor(x0 / 2.5); i <= Math.ceil(x1 / 2.5); i++) {
        const x = i * 2.5 + 1.25;
        if (x < x0 || x > x1 || im.count >= c || this.r() > 0.6 || !ok(x, z)) continue;
        this.M.compose(this.P.set(x, this.hf.at(x, z) + 0.02, z), this.Q.setFromEuler(this.E.set(0, ry + (this.r() - 0.5) * 0.08, 0)), this.S); im.setMatrixAt(im.count++, this.M);
      }
    }
    im.instanceMatrix.needsUpdate = true;
  }
  update(dt: number) {
    let n = 0;
    for (const c of this.cars) {
      c.s += dt * c.path.speed * c.v;
      if (c.s >= c.path.len) {
        const same = this.extra.includes(c.path) || !this.base.length;
        if (!same) c.path = this.base[Math.floor(this.r() * this.base.length)];
        c.s = 0;
      }
      const { p, d } = c.path; let lo = 0, hi = d.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (d[m] <= c.s) lo = m; else hi = m; }
      const t = (c.s - d[lo]) / (d[hi] - d[lo] || 1), a = lo * 3, b = hi * 3, dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], dz = p[b + 2] - p[a + 2];
      this.E.set(-Math.atan2(dy, Math.hypot(dx, dz)), Math.atan2(dx, dz), 0);
      this.M.compose(this.P.set(p[a] + dx * t, p[a + 1] + dy * t, p[a + 2] + dz * t), this.Q.setFromEuler(this.E), this.S); this.moving.setMatrixAt(n++, this.M);
    }
    this.moving.count = n; this.moving.instanceMatrix.needsUpdate = true;
  }
}

/** Polvere di cantiere: sbuffi morbidi riciclati in un unico buffer. */
export class Dust {
  readonly points: THREE.Points; private n = 900; private i = 0; private pos: Float32Array; private vel: Float32Array; private life: Float32Array; private mat: THREE.ShaderMaterial;
  constructor() {
    this.pos = new Float32Array(this.n * 3).fill(-9999); this.vel = new Float32Array(this.n * 3); this.life = new Float32Array(this.n * 2);
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('aL', new THREE.BufferAttribute(this.life, 2));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uPx: { value: 800 }, uCol: { value: new THREE.Color(0.6, 0.57, 0.52) } },
      vertexShader: 'attribute vec2 aL;varying float vA;varying float vR;uniform float uPx;void main(){float t=1.-aL.x;vA=aL.x>0.?smoothstep(0.,.12,t)*aL.x*aL.x:0.;vR=float(gl_VertexID)*1.7;vec4 m=modelViewMatrix*vec4(position,1.);gl_PointSize=min(420.,aL.y*(.5+1.7*sqrt(t))*uPx/-m.z);gl_Position=projectionMatrix*m;}',
      fragmentShader: 'varying float vA;varying float vR;uniform vec3 uCol;void main(){vec2 p=gl_PointCoord-.5;float a=atan(p.y,p.x),d=length(p)*(1.+.14*sin(a*3.+vR)+.09*sin(a*7.-vR*2.));float k=smoothstep(.46,.0,d);gl_FragColor=vec4(uCol*(1.-p.y*.5),k*k*vA*.42);}',
    });
    this.points = new THREE.Points(g, this.mat); this.points.frustumCulled = false; this.points.renderOrder = 20;
  }
  puff(x: number, y: number, z: number, size: number, count: number, spread: number) {
    for (let k = 0; k < count; k++) {
      const i = this.i = (this.i + 1) % this.n, a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * spread;
      this.pos.set([x + Math.cos(a) * r, y + Math.random() * size * 0.3, z + Math.sin(a) * r], i * 3);
      this.vel.set([Math.cos(a) * size * 0.35, size * (0.12 + Math.random() * 0.25), Math.sin(a) * size * 0.35], i * 3);
      this.life[i * 2] = 0.8 + Math.random() * 0.2; this.life[i * 2 + 1] = size * (0.7 + Math.random() * 0.8);
    }
  }
  update(dt: number, px: number, col: THREE.Color) {
    this.mat.uniforms.uPx.value = px; this.mat.uniforms.uCol.value.copy(col);
    const damp = Math.exp(-dt * 1.1);
    for (let i = 0; i < this.n; i++) if (this.life[i * 2] > 0) {
      this.life[i * 2] -= dt * 0.33;
      for (let c = 0; c < 3; c++) { this.vel[i * 3 + c] *= damp; this.pos[i * 3 + c] += this.vel[i * 3 + c] * dt; }
    }
    this.points.geometry.attributes.position.needsUpdate = true; this.points.geometry.attributes.aL.needsUpdate = true;
  }
}

/** Gru a torre: spuntano accanto alle opere in costruzione e poi se ne vanno. */
export class Cranes {
  readonly group = new THREE.Group(); private list: { g: THREE.Group; jib: THREE.Group; t: number; dur: number; w: number }[] = [];
  constructor() {
    const steel = new THREE.MeshStandardMaterial({ color: 0xf0a400, roughness: 0.45, metalness: 0.3 }), dark = new THREE.MeshStandardMaterial({ color: 0x55534e, roughness: 0.9 });
    const lattice = (len: number, w: number) => {
      const pos: number[] = [], b = new THREE.BoxGeometry(1, 1, 1).toNonIndexed(), M = new THREE.Matrix4(), v = new THREE.Vector3(), q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0);
      const bar = (a: THREE.Vector3, c: THREE.Vector3, t: number) => { const d = c.clone().sub(a), L = d.length(); M.compose(a.clone().add(c).multiplyScalar(0.5), q.setFromUnitVectors(Y, d.normalize()), new THREE.Vector3(t, L, t)); const p = b.attributes.position; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(M); pos.push(v.x, v.y, v.z); } };
      const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => [(x * w) / 2, (z * w) / 2]), n = Math.round(len / (w * 1.3));
      c.forEach(([x, z]) => bar(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, len, z), 0.2));
      for (let i = 0; i < n; i++) for (let s = 0; s < 4; s++) { const a = c[(s + i) % 4], d = c[(s + i + 1) % 4]; bar(new THREE.Vector3(a[0], (i * len) / n, a[1]), new THREE.Vector3(d[0], ((i + 1) * len) / n, d[1]), 0.11); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g;
    };
    const tower = lattice(1 * 50, 1.8), jibG = lattice(40, 1.3).rotateZ(-Math.PI / 2), back = lattice(13, 1.3).rotateZ(Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const g = new THREE.Group(), jib = new THREE.Group(); jib.position.y = 50;
      jib.add(new THREE.Mesh(jibG, steel), new THREE.Mesh(back, steel));
      const cw = new THREE.Mesh(new THREE.BoxGeometry(3, 3.4, 2), dark); cw.position.set(-11.5, -1.6, 0);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(2, 2.2, 1.8), dark); cab.position.set(1.6, -1.4, 1.5);
      const rope = new THREE.Mesh(new THREE.BoxGeometry(0.1, 24, 0.1), dark); rope.position.set(28, -12, 0);
      const load = new THREE.Mesh(new THREE.BoxGeometry(4, 0.6, 2), dark); load.position.set(28, -24, 0);
      jib.add(cw, cab, rope, load); g.add(new THREE.Mesh(tower, steel), jib); g.traverse((o) => { o.castShadow = true; }); g.visible = false;
      this.group.add(g); this.list.push({ g, jib, t: 1e9, dur: 1, w: 1 });
    }
  }
  raise(x: number, y: number, z: number, h: number) {
    const c = this.list.reduce((a, b) => (b.t / b.dur > a.t / a.dur ? b : a));
    c.t = 0; c.dur = 13; c.w = (Math.random() < 0.5 ? -1 : 1) * (0.25 + Math.random() * 0.3); c.g.position.set(x, y - 2, z); c.g.userData.s = Math.max(0.5, (h + 16) / 50); c.jib.rotation.y = Math.random() * 6; c.g.visible = true;
  }
  clear() { this.list.forEach((c) => { c.t = 1e9; c.g.visible = false; }); }
  update(dt: number) {
    for (const c of this.list) if (c.g.visible) {
      c.t += dt; const k = Math.min(1, c.t / 1.1, Math.max(0, (c.dur - c.t) / 1.1)), e = 1 - (1 - k) ** 3, s = c.g.userData.s;
      c.g.scale.set(s, Math.max(0.001, s * e), s); c.jib.rotation.y += c.w * dt; if (c.t > c.dur) c.g.visible = false;
    }
  }
}
