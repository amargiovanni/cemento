import * as THREE from 'three';
import { rng } from '../geo';
import { inject, MASK, patch, type Shared } from './glsl';
import type { HeightField } from './heightfield';

function leafTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d')!, r = rng(7);
  for (let i = 0; i < 150; i++) {
    const a = r() * 6.283, d = Math.sqrt(r()) * 50, px = 64 + Math.cos(a) * d, py = 64 + Math.sin(a) * d, l = 120 + r() * 135;
    x.save(); x.translate(px, py); x.rotate(r() * 6.283); x.fillStyle = `rgb(${l},${l},${l})`;
    x.beginPath(); x.ellipse(0, 0, 9 + r() * 5, 3.6 + r() * 2, 0, 0, 6.283); x.fill(); x.restore();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
/** Chioma a ciuffi di foglie con normali sferiche + tronco. Altezza unitaria. */
function treeGeometry(seed: number, cards: number, conifer: boolean) {
  const r = rng(seed), pos: number[] = [], nor: number[] = [], uv: number[] = [], part: number[] = [], idx: number[] = [];
  const v = new THREE.Vector3(), X = new THREE.Vector3(), Y = new THREE.Vector3(), N = new THREE.Vector3(), c = new THREE.Vector3(0, conifer ? 0.5 : 0.64, 0);
  for (let i = 0; i < cards; i++) {
    const t = (i + 0.5) / cards, a = i * 2.39996 + r();
    let size: number;
    if (conifer) { const y = 0.16 + t * 0.78, rad = (1 - t) * 0.2 + 0.015; v.set(Math.cos(a) * rad, y, Math.sin(a) * rad); size = 0.13 + (1 - t) * 0.15; }
    else { const y = 1 - 2 * t, q = Math.sqrt(1 - y * y), k = 0.62 + r() * 0.38; v.set(Math.cos(a) * q * 0.31 * k, 0.64 + y * 0.26 * k, Math.sin(a) * q * 0.31 * k); size = 0.2 + r() * 0.08; }
    N.copy(v).sub(c).normalize(); N.y = N.y * 0.8 + 0.35; N.normalize();
    X.randomDirection().cross(N).normalize(); Y.crossVectors(N, X).applyAxisAngle(X, (r() - 0.5) * 1.4);
    const b = pos.length / 3;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const px = v.x + (X.x * sx + Y.x * sy) * size, py = v.y + (X.y * sx + Y.y * sy) * size, pz = v.z + (X.z * sx + Y.z * sy) * size;
      pos.push(px, py, pz); nor.push(N.x, N.y, N.z); uv.push((sx + 1) / 2, (sy + 1) / 2); part.push(Math.min(1, Math.max(0.35, (py - 0.3) / 0.55)));
    }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const b = pos.length / 3;
  for (let i = 0; i < 5; i++) { const a = (i / 5) * 6.283; for (const [y, w] of [[-0.12, 0.028], [0.6, 0.012]]) { pos.push(Math.cos(a) * w, y, Math.sin(a) * w); nor.push(Math.cos(a), 0, Math.sin(a)); uv.push(0.5, 0.5); part.push(-1); } }
  for (let i = 0; i < 5; i++) { const p = b + i * 2, q = b + ((i + 1) % 5) * 2; idx.push(p, p + 1, q, q, p + 1, q + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1)); g.setIndex(idx);
  return g;
}

export type TreeSpot = { x: number; z: number; r: number; g: number; b: number };

export class Trees {
  readonly group = new THREE.Group();
  readonly x: Float32Array; readonly z: Float32Array; readonly dead: Uint8Array;
  constructor(readonly spots: TreeSpot[], hf: HeightField, shared: Shared, half: number, small: boolean) {
    const n = spots.length; this.x = new Float32Array(n); this.z = new Float32Array(n); this.dead = new Uint8Array(n);
    const map = leafTexture(), r = rng(99);
    const vertex = (s: { vertexShader: string }, vis: boolean) => {
      s.vertexShader = inject(s.vertexShader, '#include <common>', `#include <common>\nattribute float aPart;varying float vPart;${MASK}`);
      s.vertexShader = inject(s.vertexShader, '#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
        ${vis ? '' : ''}vPart=aPart;vec3 o=instanceMatrix[3].xyz;Pour p=pourAt(o.xz,vec2(0.));
        float sw=sin(uTime*1.3+o.x*.13+o.z*.17)*.012*max(position.y,0.);transformed.x+=sw;transformed.z+=sw*.6;
        if(p.cov>.5){float a=clamp(p.age*2.6,0.,1.);float k=a<.35?1.+a*1.0:max(0.,1.35*(1.-(a-.35)/.65));transformed*=k;}`);
    };
    const mat = patch(new THREE.MeshStandardMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.92 }), 'alberi', shared, (s) => {
      vertex(s, true);
      s.fragmentShader = inject(s.fragmentShader, '#include <common>', '#include <common>\nvarying float vPart;');
      s.fragmentShader = inject(s.fragmentShader, '#include <map_fragment>', 'if(vPart>=0.){vec4 t=texture2D(map,vMapUv);diffuseColor.a*=t.a;diffuseColor.rgb*=t.rgb*vPart*1.5;}');
      s.fragmentShader = inject(s.fragmentShader, '#include <color_fragment>', '#include <color_fragment>\nif(vPart<0.)diffuseColor.rgb=vec3(.07,.05,.035);');
      // foglie retroilluminate: la normale resta quella della chioma
      s.fragmentShader = inject(s.fragmentShader, '#include <normal_fragment_begin>', 'vec3 normal=normalize(vNormal);vec3 nonPerturbedNormal=normal;');
    });
    const depth = patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.42, side: THREE.DoubleSide }), 'alberi-ombra', shared, (s) => vertex(s, false));
    const kinds = [treeGeometry(1, small ? 14 : 24, false), treeGeometry(2, small ? 12 : 20, false), treeGeometry(3, small ? 14 : 22, true)];
    const parts = 4, buckets = new Map<string, number[]>();
    spots.forEach((s, i) => {
      this.x[i] = s.x; this.z[i] = s.z;
      const cx = Math.min(parts - 1, Math.floor(((s.x + half) / (2 * half)) * parts)), cz = Math.min(parts - 1, Math.floor(((s.z + half) / (2 * half)) * parts));
      const q = r(), k = `${q < 0.42 ? 0 : q < 0.86 ? 1 : 2}:${cx}:${cz}`; (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(i);
    });
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), C = new THREE.Color();
    for (const [k, ids] of buckets) {
      const im = new THREE.InstancedMesh(kinds[+k[0]], mat, ids.length);
      ids.forEach((i, j) => {
        const s = spots[i], h = 5.5 + r() * 6.5, w = h * (0.9 + r() * 0.5);
        M.compose(P.set(s.x, hf.at(s.x, s.z), s.z), Q.setFromAxisAngle(up, r() * 6.283), S.set(w, h, w)); im.setMatrixAt(j, M);
        // la chioma eredita il verde visto dal satellite
        C.setRGB(s.r / 255, s.g / 255, s.b / 255, THREE.SRGBColorSpace); C.lerp(new THREE.Color(0.06, 0.1, 0.03), 0.35).multiplyScalar(1.7 + r() * 0.8); im.setColorAt(j, C);
      });
      im.customDepthMaterial = depth; im.castShadow = im.receiveShadow = true; im.computeBoundingSphere(); this.group.add(im);
    }
  }
  /** Segna gli alberi appena coperti e ne restituisce qualcuno per gli effetti. */
  sweep(covered: (x: number, z: number) => boolean): { count: number; some: number[] } {
    let count = 0; const some: number[] = [];
    for (let i = 0; i < this.dead.length; i++) if (!this.dead[i] && covered(this.x[i], this.z[i])) { this.dead[i] = 1; count++; if (some.length < 24) some.push(i); }
    return { count, some };
  }
}
