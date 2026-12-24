import * as THREE from 'three';
import type { Building } from '../data/vector';
import { FACADE, inject, MASK, NOISE, patch, SATELLITE, SURFACE, type Shared } from './glsl';
import type { HeightField } from './heightfield';

const WALLS = ['#d9cdb4', '#d8b98a', '#c9a27a', '#e2dccb', '#c88f6d', '#d6c9a0', '#bfb8a8', '#e6d3b0', '#b9826a', '#cfd0c8', '#e9e2d2', '#caa98a'].map((c) => new THREE.Color(c));

/** Vertex condiviso tra materiale visibile e ombra: l'edificio demolito si affloscia. */
const COLLAPSE = /* glsl */ `
  Pour bp=pourAt(aInfo.xy,vec2(0.));
  float fall=bp.razed&&uShow>.5?smoothstep(0.,1.15,uClock-bpT(aInfo.xy)):0.;
  transformed.y=mix(transformed.y,aGeo.x-3.,fall*fall);
  transformed.xz+=fall*(1.-fall)*vec2(sin(uClock*41.+aGeo.z*9.),cos(uClock*37.+aGeo.z*5.))*.7;`;
const RAZE_T = /* glsl */ `float bpT(vec2 xz){ivec2 sz=textureSize(uMask,0);vec4 t=texelFetch(uMask,clamp(ivec2((xz/(2.*uHalf)+.5)*vec2(sz)),ivec2(0),sz-1),0);return (floor(t.b*255.+.5)*256.+floor(t.a*255.+.5))/16.;}`;

export class Buildings {
  readonly group = new THREE.Group();
  readonly razed: Uint8Array;
  private grid = new Map<string, number[]>();
  private readonly cell = 60;

  constructor(readonly list: Building[], hf: HeightField, shared: Shared, half: number) {
    this.razed = new Uint8Array(list.length);
    const mat = this.material(shared), depth = this.depth(shared);
    const chunks = new Map<string, number[]>(), cs = half / 3;
    list.forEach((b, i) => {
      const k = `${Math.floor(b.x / cs)}:${Math.floor(b.z / cs)}`; (chunks.get(k) ?? chunks.set(k, []).get(k)!).push(i);
      const g = `${Math.floor(b.x / this.cell)}:${Math.floor(b.z / this.cell)}`; (this.grid.get(g) ?? this.grid.set(g, []).get(g)!).push(i);
    });
    for (const ids of chunks.values()) {
      const m = new THREE.Mesh(this.geometry(ids.map((i) => list[i]), hf), mat);
      m.castShadow = m.receiveShadow = true; m.customDepthMaterial = depth; this.group.add(m);
    }
  }

  /** Edifici che toccano il cerchio e sono ancora in piedi. */
  near(x: number, z: number, r: number): number[] {
    const out: number[] = [], c = this.cell, R = r + 60;
    for (let j = Math.floor((z - R) / c); j <= Math.floor((z + R) / c); j++) for (let i = Math.floor((x - R) / c); i <= Math.floor((x + R) / c); i++)
      for (const k of this.grid.get(`${i}:${j}`) ?? []) {
        const b = this.list[k];
        if (!this.razed[k] && Math.hypot(b.x - x, b.z - z) < r + b.r * 0.8) out.push(k);
      }
    return out;
  }

  private geometry(list: Building[], hf: HeightField) {
    const pos: number[] = [], nor: number[] = [], uv: number[] = [], info: number[] = [], geo: number[] = [], col: number[] = [], idx: number[] = [];
    const c = new THREE.Color();
    for (const b of list) {
      let lo = Infinity, hi = -Infinity;
      for (const [x, z] of b.outer) { const h = hf.at(x, z); lo = Math.min(lo, h); hi = Math.max(hi, h); }
      const y0 = b.base ? hi + b.base : lo - 1, y1 = hi + b.h, ground = b.base ? hi + b.base : lo;
      const seed = Math.abs(Math.sin(b.x * 12.9898 + b.z * 78.233) * 43758.5453) % 1;
      c.copy(WALLS[Math.floor(seed * WALLS.length)]).offsetHSL(0, 0, (((seed * 97) % 1) - 0.5) * 0.08);
      const put = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, roof: number) => {
        pos.push(x, y, z); nor.push(nx, ny, nz); uv.push(u, v); info.push(b.x, b.z); geo.push(ground, y1 - ground, seed, roof); col.push(c.r, c.g, c.b);
        return pos.length / 3 - 1;
      };
      const parapet = b.outer.length < 40 && b.h > 7 ? 0.7 : 0;
      let start = 0;
      for (const ring of [b.outer, ...b.holes]) {
        for (let i = 0; i < ring.length; i++) {
          const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length], L = Math.hypot(bx - ax, bz - az);
          if (L < 0.05) continue;
          // anello esterno orario visto dall'alto con z a sud: normale verso l'esterno
          const nx = (bz - az) / L, nz = -(bx - ax) / L;
          const a = put(ax, y0, az, nx, 0, nz, start, y0 - ground, 0), d = put(bx, y0, bz, nx, 0, nz, start + L, y0 - ground, 0);
          const e = put(ax, y1 + parapet, az, nx, 0, nz, start, y1 - ground + parapet, 0), g = put(bx, y1 + parapet, bz, nx, 0, nz, start + L, y1 - ground + parapet, 0);
          idx.push(a, e, d, d, e, g); start += L + 1.3;
        }
      }
      const shape = b.outer.map((p) => new THREE.Vector2(p[0], p[1])), holes = b.holes.map((r) => r.map((p) => new THREE.Vector2(p[0], p[1])));
      const tris = THREE.ShapeUtils.triangulateShape(shape, holes), all = [...shape, ...holes.flat()], s = pos.length / 3;
      for (const p of all) put(p.x, y1, p.y, 0, 1, 0, p.x, p.y, 1);
      for (const [p, q, r] of tris) {
        const A = all[p], B = all[q], C = all[r];
        if ((B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x) > 0) idx.push(s + p, s + r, s + q); else idx.push(s + p, s + q, s + r);
      }
    }
    const g = new THREE.BufferGeometry(), F = (n: string, a: number[], k: number) => g.setAttribute(n, new THREE.Float32BufferAttribute(a, k));
    F('position', pos, 3); F('normal', nor, 3); F('uv', uv, 2); F('aInfo', info, 2); F('aGeo', geo, 4); F('aCol', col, 3); g.setIndex(idx);
    return g;
  }

  private vertex(s: { vertexShader: string }, extra: boolean) {
    s.vertexShader = inject(s.vertexShader, '#include <common>', `#include <common>
      attribute vec2 aInfo;attribute vec4 aGeo;attribute vec3 aCol;${MASK}${RAZE_T}
      ${extra ? 'varying vec2 vU;varying vec2 vC;varying vec4 vG;varying vec3 vCol;varying vec3 vW;' : ''}`);
    s.vertexShader = inject(s.vertexShader, '#include <begin_vertex>', `#include <begin_vertex>
      ${extra ? 'vU=uv;vC=aInfo;vG=aGeo;vCol=aCol;vW=position;' : ''}${COLLAPSE}`);
  }
  private depth(shared: Shared) {
    return patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), 'edifici-ombra', shared, (s) => this.vertex(s, false));
  }
  private material(shared: Shared) {
    return patch(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), 'edifici', shared, (s) => {
      this.vertex(s, true);
      let f = s.fragmentShader;
      f = inject(f, '#include <common>', `#include <common>
        varying vec2 vU;varying vec2 vC;varying vec4 vG;varying vec3 vCol;varying vec3 vW;
        ${NOISE}${MASK}${SATELLITE}${SURFACE}${FACADE} float gR;vec3 gEm;`);
      f = inject(f, '#include <map_fragment>', /* glsl */ `
        vec3 c;gEm=vec3(0.);Pour p=pourAt(vC,vec2(0.));
        float fw=max(length(dFdx(vU)),length(dFdy(vU)));
        // il cemento risale la facciata e poi copre il tetto
        float hgt=vW.y-vG.x,k=p.cov>.5?smoothstep(0.,1.2,p.age*9.-hgt-vn(vU*.8)*2.5):0.;
        if(vG.w>.5){
          vec3 sat=satAt(vW.xz);
          c=pow(sat,vec3(1.1))*1.22*(.93+.14*vn(vW.xz*2.5));gR=.9;
          if(k>0.){vec3 sc;float sr,sh;surface(p.mat==4?1:p.mat,false,vW.xz,p.age,fw,sc,sr,sh);c=mix(c,sc,k);gR=mix(gR,sr,k);}
        }else{
          float lm=dot(vCol,vec3(.35,.5,.15));vec3 wall=mix(mix(vec3(lm),vCol,.62)*(.35+.65*vCol)*1.02,vec3(.3,.295,.285)*(p.mat==3?.3:p.mat==5?1.15:1.)*(.8+.4*fbm(vU*vec2(.5,.12))),k);
          facade(vU,vG.z,min(1.,vG.y/5.)*mix(1.,.62,k),vG.y,wall,fw,c,gR,gEm);
          if(k>0.){float j=max(lineAA(fract(vU.y/3.1)*3.1,.06,fw),lineAA(fract(vU.x/2.4)*2.4,.04,fw));c*=1.-.35*j*k;if(p.mat==5)gR=mix(gR,.12,k);}
        }
        diffuseColor.rgb=c;`);
      f = inject(f, '#include <roughnessmap_fragment>', 'float roughnessFactor=gR;');
      f = inject(f, '#include <emissivemap_fragment>', 'totalEmissiveRadiance+=gEm;');
      s.fragmentShader = f;
    });
  }
}
