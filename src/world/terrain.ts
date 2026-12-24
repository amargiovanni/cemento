import * as THREE from 'three';
import { LocalFrame, smooth } from '../geo';
import { loadImagery } from '../data/tiles';
import type { Poly } from '../data/vector';
import { BUMP, inject, MASK, NOISE, patch, SATELLITE, SURFACE, type Shared } from './glsl';
import type { HeightField } from './heightfield';

/** Immagine satellitare allineata al quadrato [-half, half], componibile per livelli sempre più fini. */
export function imageryCanvas(f: LocalFrame, half: number, px: number) {
  const cv = document.createElement('canvas'); cv.width = cv.height = px;
  const ctx = cv.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#6f7466'; ctx.fillRect(0, 0, px, px);
  ctx.imageSmoothingQuality = 'high';
  const draw = async (zz: number, signal?: AbortSignal, tick: (done: number, all: number) => void = () => {}) => {
    const n = 2 ** zz, [ax, ay] = f.localToMerc(-half, -half), [bx, by] = f.localToMerc(half, half);
    const k = px / ((bx - ax) * n), jobs = [];
    let got = 0, all = 0, seen = 0;
    for (let y = Math.floor(ay * n); y <= Math.floor(by * n); y++) for (let x = Math.floor(ax * n); x <= Math.floor(bx * n); x++) {
      all++;
      jobs.push(loadImagery(zz, x, y, signal).then((img) => {
        if (img) got++;
        if (!img || signal?.aborted) { tick(++seen, all); return; }
        const u0 = Math.round((x - ax * n) * k), v0 = Math.round((y - ay * n) * k);
        ctx.drawImage(img, u0, v0, Math.round((x + 1 - ax * n) * k) - u0, Math.round((y + 1 - ay * n) * k) - v0);
        img.close(); tick(++seen, all);
      }));
    }
    await Promise.all(jobs);
    return got / all;
  };
  return { cv, ctx, draw };
}

/** R = acqua, G = ombra di contatto attorno agli edifici. */
export function rasterize(half: number, px: number, water: Poly[], footprints: [number, number][][]) {
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = px; return c.getContext('2d', { willReadFrequently: true })!; };
  const k = px / (2 * half);
  const path = (c: CanvasRenderingContext2D, rings: [number, number][][]) => {
    c.beginPath();
    for (const r of rings) { r.forEach(([x, z], i) => (i ? c.lineTo((x + half) * k, (z + half) * k) : c.moveTo((x + half) * k, (z + half) * k))); c.closePath(); }
  };
  const w = mk(); w.fillStyle = '#000'; w.fillRect(0, 0, px, px); w.fillStyle = '#fff';
  for (const p of water) { path(w, p); w.fill('evenodd'); }
  const b = mk(); b.fillStyle = '#fff';
  for (const o of footprints) { path(b, [o]); b.fill(); }
  // sfocatura per riduzione: funziona anche dove ctx.filter non esiste
  const s = document.createElement('canvas'); s.width = s.height = px / 4; const sc = s.getContext('2d')!;
  sc.drawImage(b.canvas, 0, 0, px / 4, px / 4);
  const out = mk(); out.imageSmoothingQuality = 'high'; out.fillStyle = '#000'; out.fillRect(0, 0, px, px); out.drawImage(s, 0, 0, px, px);
  const W = w.getImageData(0, 0, px, px).data, B = out.getImageData(0, 0, px, px).data;
  const data = new Uint8Array(px * px * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = W[i]; data[i + 1] = B[i]; data[i + 3] = 255; }
  const t = new THREE.DataTexture(data, px, px); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return { tex: t, data };
}

export type TerrainUniforms = { uFar?: { value: THREE.Texture }; uInfo: { value: THREE.Texture }; uExt: { value: number }; uCursor: { value: THREE.Vector4 } };

function groundMaterial(shared: Shared, u: TerrainUniforms, inner: boolean) {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  return patch(m, inner ? 'suolo' : 'orizzonte', shared, (s) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = inject(s.vertexShader, '#include <common>', '#include <common>\nvarying vec3 vW;');
    s.vertexShader = inject(s.vertexShader, '#include <begin_vertex>', '#include <begin_vertex>\nvW=position;');
    let f = s.fragmentShader;
    f = inject(f, '#include <common>', `#include <common>
      varying vec3 vW;uniform sampler2D uInfo${inner ? '' : ',uFar'};uniform float uExt;uniform vec4 uCursor;
      ${NOISE}${MASK}${SATELLITE}${SURFACE}${BUMP}
      float gR,gH;vec3 gEm;`);
    f = inject(f, '#include <map_fragment>', /* glsl */ `
      ${inner ? '' : 'if(max(abs(vW.x),abs(vW.z))<uHalf-1.)discard;'}
      vec2 P=vW.xz,uvG=P/(2.*uExt)+.5;gEm=vec3(0.);
      float fw=max(length(dFdx(P)),length(dFdy(P)));
      vec3 sat=${inner ? 'satAt(P)' : 'texture2D(uFar,uvG).rgb'};vec2 info=texture2D(uInfo,uvG).rg;
      float det=1.-smoothstep(.1,.9,fw);
      float g1=mix(.5,vn(P*7.)*.6+vn(P*19.)*.4,det),g2=mix(.5,fbm(P*.9),1.-smoothstep(.4,2.,fw));
      vec3 c=pow(sat,vec3(1.12))*1.2*(.9+.2*g1)*(.93+.14*g2);
      gR=.96;gH=(g1-.5)*.1;
      float w=smoothstep(.35,.65,info.r);
      if(w>0.){
        float a=1.-smoothstep(2.,30.,fw),t=uTime;
        float wv=vn(P*.11+vec2(t*.35,t*.2))+.5*vn(P*.31-vec2(t*.5,-t*.3))+.25*mix(.5,vn(P*1.1+t*.9),1.-smoothstep(.3,1.5,fw));
        vec3 wc=mix(sat*.62,vec3(.012,.05,.07),.45);
        c=mix(c,wc,w);gR=mix(gR,.1+.16*smoothstep(1.,30.,fw),w);gH=mix(gH,wv*.55*a,w);
      }
      float ao=smoothstep(.02,.9,info.g);c*=1.-.45*ao*(1.-w);
      ${inner ? /* glsl */ `
      vec2 jit=(vec2(vn(P*.8),vn(P*.8+40.))-.5)*2.4;
      Pour p=pourAt(P,jit);
      if(p.cov>.01){
        float n=(vn(P*1.6)-.5)*.22;
        float front=smoothstep(0.,.9,p.age-n*2.);
        float k=smoothstep(.46,.54+fw*.02,p.cov+n*(1.-smoothstep(.5,3.,fw))*.6)*front;
        vec3 sc;float sr,sh;surface(p.mat,p.park,P,p.age,fw,sc,sr,sh);
        // cordolo: bordo chiaro e ombra ai piedi del getto
        float rim=smoothstep(.5,.62,p.cov)*(1.-smoothstep(.62,.95,p.cov));
        sc*=1.+.35*rim;c*=1.-.45*smoothstep(.1,.5,p.cov)*front*(1.-k);
        float lip=exp(-pow((p.age-.5)*2.4,2.));
        sc*=1.-.45*ao;
        c=mix(c,sc,k);gR=mix(gR,sr,k);gH=mix(gH,sh+lip*.5*(.6+.8*vn(P*.9+uTime)),k);
      }
      if(uCursor.w>0.){
        float d=distance(P,uCursor.xy),r=uCursor.z,th=max(.35,fw*1.8);
        float ring=1.-smoothstep(th*.6,th,abs(d-r));
        float an=atan(P.y-uCursor.y,P.x-uCursor.x)*r;
        float dash=step(.5,fract(an/max(3.,fw*22.)-uTime*.5));
        vec3 hz=mix(vec3(.02),vec3(1.,.56,.0),dash);
        gEm+=hz*ring*1.1+vec3(1.,.6,.05)*.07*step(d,r);c=mix(c,vec3(0.),ring);
      }` : ''}
      diffuseColor.rgb=c;`);
    f = inject(f, '#include <roughnessmap_fragment>', 'float roughnessFactor=gR;');
    f = inject(f, '#include <normal_fragment_maps>', 'normal=bumpN(-vViewPosition,normal,gH);');
    f = inject(f, '#include <emissivemap_fragment>', 'totalEmissiveRadiance+=gEm;');
    s.fragmentShader = f;
  });
}

function gridMesh(half: number, seg: number, h: (x: number, z: number) => number, skirt: number) {
  const n = seg + 1, pos = new Float32Array((n * n + n * 4) * 3), nor = new Float32Array(pos.length), idx: number[] = [];
  const st = (2 * half) / seg;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = i * st - half, z = j * st - half, k = (j * n + i) * 3;
    pos[k] = x; pos[k + 1] = h(x, z); pos[k + 2] = z;
    const e = st, dx = h(x + e, z) - h(x - e, z), dz = h(x, z + e) - h(x, z - e), l = Math.hypot(dx, 2 * e, dz);
    nor[k] = -dx / l; nor[k + 1] = (2 * e) / l; nor[k + 2] = -dz / l;
  }
  for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) { const a = j * n + i; idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); }
  let v = n * n;
  const side = (get: (i: number) => number, flip: boolean) => {
    const s = v;
    for (let i = 0; i < n; i++, v++) { const a = get(i) * 3; for (let c = 0; c < 3; c++) { pos[v * 3 + c] = pos[a + c] - (c === 1 ? skirt : 0); nor[v * 3 + c] = nor[a + c]; } }
    for (let i = 0; i < seg; i++) { const a = get(i), b = get(i + 1), c = s + i, d = s + i + 1; if (flip) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d); }
  };
  side((i) => i, true); side((i) => (n - 1) * n + i, false); side((i) => i * n, false); side((i) => i * n + n - 1, true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setIndex(idx);
  return g;
}

export class Terrain {
  readonly group = new THREE.Group();
  readonly inner: THREE.Mesh; readonly outer: THREE.Mesh;
  readonly cursor = { value: new THREE.Vector4(0, 0, 10, 0) };
  constructor(shared: Shared, readonly hf: HeightField, half: number, farHalf: number, farSat: THREE.Texture,
    info: THREE.Texture, farInfo: THREE.Texture, small: boolean) {
    this.inner = new THREE.Mesh(gridMesh(half, small ? 180 : 300, (x, z) => hf.at(x, z), 60),
      groundMaterial(shared, { uInfo: { value: info }, uExt: { value: half }, uCursor: this.cursor }, true));
    this.inner.receiveShadow = true; this.inner.castShadow = true;
    // l'orizzonte passa sotto il cantiere e riaffiora al bordo
    const under = (x: number, z: number) => { const e = Math.max(Math.abs(x), Math.abs(z)) / half; return hf.at(x, z) - 40 * smooth((0.99 - e) / 0.05); };
    this.outer = new THREE.Mesh(gridMesh(farHalf, small ? 160 : 260, under, 200),
      groundMaterial(shared, { uFar: { value: farSat }, uInfo: { value: farInfo }, uExt: { value: farHalf }, uCursor: this.cursor }, false));
    this.outer.receiveShadow = true;
    this.group.add(this.inner, this.outer);
  }
}
