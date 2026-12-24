import * as THREE from 'three';
import { clamp, EARTH_CIRCUMFERENCE, EARTH_RADIUS, lerp, lonLatToMerc, mercToLonLat, smooth } from '../geo';
import { loadImagery } from '../data/tiles';

const D = Math.PI / 180;
export const FOV = 45;
/** quota (m) alla quale il mappamondo cede il posto al cantiere */
export const HANDOFF = 9000;

export function toVec(lon: number, lat: number, r = 1, out = new THREE.Vector3()) {
  const c = Math.cos(lat * D);
  return out.set(c * Math.cos(lon * D) * r, Math.sin(lat * D) * r, -c * Math.sin(lon * D) * r);
}

const NOISE = /* glsl */ `
float h3(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float n3(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}`;

type Patch = { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>; z: number; born: number };

export class Globe {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 100);
  lon = 12; lat = 30;
  /** quota in raggi terrestri */
  alt = 2.3;
  private vLon = 0; private vLat = 0; private targetAlt = 2.3;
  private spin = true;
  private sun = new THREE.Vector3();
  private sunTarget: THREE.Vector3 | null = null;
  private u: Record<string, THREE.IUniform>;
  private clouds: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private air: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  private pin: THREE.Group;
  private patches: Patch[] = [];
  private abort: AbortController | null = null;
  private dive: { t: number; dur: number; from: [number, number, number]; to: [number, number]; done: () => void } | null = null;
  private time = 0;
  private shift = 0.15;

  constructor(small: boolean) {
    const loader = new THREE.TextureLoader();
    const tex = (f: string, srgb = false) => {
      const t = loader.load(`textures/${f}`);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8; t.wrapS = THREE.RepeatWrapping;
      return t;
    };
    this.u = {
      uDay: { value: tex(small ? 'day-4k.jpg' : 'day.jpg', true) }, uNight: { value: tex('night.jpg', true) },
      uTopo: { value: tex('topo.jpg') }, uWater: { value: tex('water.jpg') }, uClouds: { value: tex('clouds.jpg') },
      uSun: { value: this.sun }, uCloudRot: { value: 0 }, uCloudAmt: { value: 1 }, uTime: { value: 0 },
    };
    const vert = /* glsl */ `varying vec2 vUv;varying vec3 vN;varying vec3 vP;
      void main(){vUv=uv;vN=normalize(position);vec4 w=modelMatrix*vec4(position,1.);vP=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`;
    const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 192, 128), new THREE.ShaderMaterial({
      uniforms: this.u, vertexShader: vert, fragmentShader: /* glsl */ `
      uniform sampler2D uDay,uNight,uTopo,uWater,uClouds;uniform vec3 uSun;uniform float uCloudRot,uCloudAmt;
      varying vec2 vUv;varying vec3 vN;varying vec3 vP;
      void main(){
        vec3 n=normalize(vN),v=normalize(cameraPosition-vP);
        vec2 px=vec2(1./2048.,1./1024.);
        float h=texture2D(uTopo,vUv).r,hx=texture2D(uTopo,vUv+vec2(px.x,0.)).r,hy=texture2D(uTopo,vUv+vec2(0.,px.y)).r;
        vec3 e=normalize(vec3(-n.z,0.,n.x)*-1.),no=cross(n,e);
        vec3 bn=normalize(n-(e*(hx-h)+no*(hy-h))*3.2);
        float water=smoothstep(.35,.65,texture2D(uWater,vUv).r);
        bn=mix(bn,n,water);
        float d=dot(n,uSun),lit=clamp(dot(bn,uSun),0.,1.),day=smoothstep(-.12,.18,d);
        vec3 col=texture2D(uDay,vUv).rgb;
        col=mix(col*1.25,col*vec3(.75,.95,1.1)+vec3(.0,.006,.016),water);
        float sh=texture2D(uClouds,vUv+vec2(uCloudRot+.0025,.0015)).r*uCloudAmt;
        vec3 c=col*lit*2.3*(1.-.55*sh)*mix(vec3(1.,.5,.28),vec3(1.),smoothstep(0.,.3,d));
        vec3 hv=normalize(uSun+v);
        float sp=pow(max(dot(n,hv),0.),220.)*1.6+pow(max(dot(n,hv),0.),28.)*.14;
        c+=water*sp*vec3(1.,.86,.66)*day*(1.-sh);
        vec3 nt=texture2D(uNight,vUv).rgb;
        float g=max(0.,nt.r-nt.b*.82-.004);
        c+=vec3(1.,.62,.27)*pow(g,.8)*5.5*(1.-day)*(1.-.7*sh);
        c+=col*.012*(1.-day);
        float f=pow(1.-max(dot(n,v),0.),3.);
        c+=vec3(.22,.5,1.)*f*day*.95;
        gl_FragColor=vec4(c,1.);
      }` }));
    this.clouds = new THREE.Mesh(new THREE.SphereGeometry(1.006, 160, 96), new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, vertexShader: vert, fragmentShader: NOISE + /* glsl */ `
      uniform sampler2D uClouds;uniform vec3 uSun;uniform float uCloudRot,uCloudAmt;
      varying vec2 vUv;varying vec3 vN;varying vec3 vP;
      void main(){
        vec2 q=vUv+vec2(uCloudRot,0.);float a=texture2D(uClouds,q).r;
        float a2=texture2D(uClouds,q+vec2(.0014,.0008)).r;
        float dt=n3(vN*160.)*.5+n3(vN*420.)*.3+n3(vN*900.)*.2;
        a=clamp(a*(.72+.6*dt),0.,1.);
        vec3 n=normalize(vN);float d=dot(n,uSun);
        vec3 c=mix(vec3(.012,.018,.035),vec3(1.9),smoothstep(-.1,.45,d))*(1.-.28*clamp(a2-a+.25,0.,1.));
        c*=mix(vec3(1.,.55,.36),vec3(1.),smoothstep(0.,.32,d));
        gl_FragColor=vec4(c,a*.94*uCloudAmt);
      }` }));
    this.clouds.renderOrder = 60;
    this.air = new THREE.Mesh(new THREE.SphereGeometry(1.17, 128, 64), new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending, vertexShader: vert,
      fragmentShader: /* glsl */ `uniform vec3 uSun;uniform float uCloudAmt;varying vec3 vP;varying vec2 vUv;varying vec3 vN;
      void main(){
        vec3 d=normalize(vP-cameraPosition);float b=dot(cameraPosition,d);
        vec3 cp=cameraPosition-d*b;float r=length(cp);
        float a=exp(-max(r-1.,0.)*26.)*smoothstep(1.16,1.05,r);
        float s=dot(normalize(cp),uSun);float day=smoothstep(-.28,.5,s);
        vec3 c=mix(vec3(1.,.36,.12),vec3(.2,.48,1.),smoothstep(-.12,.35,s));
        gl_FragColor=vec4(c*a*day*1.05*uCloudAmt,1.);
      }` }));
    this.scene.add(earth, this.clouds, this.air, this.stars());

    this.pin = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.7, 1, 48), new THREE.MeshBasicMaterial({ color: 0xffc21a, transparent: true, depthTest: false, side: THREE.DoubleSide }));
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.25, 24), ring.material);
    this.pin.add(ring, dot); this.pin.visible = false; this.pin.renderOrder = 80;
    this.pin.children.forEach((c) => (c.renderOrder = 80));
    this.scene.add(this.pin);
  }

  private stars() {
    const n = 7000, p = new Float32Array(n * 3), c = new Float32Array(n * 3), s = new Float32Array(n), v = new THREE.Vector3(), col = new THREE.Color();
    const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(1.05, 0.3, 0.4));
    for (let i = 0; i < n; i++) {
      const band = i < n * 0.55, a = Math.random() * 6.2832;
      if (band) v.set(Math.cos(a), (Math.random() + Math.random() + Math.random() - 1.5) * 0.28, Math.sin(a)).normalize().applyQuaternion(tilt);
      else v.randomDirection();
      v.multiplyScalar(60).toArray(p, i * 3);
      const m = Math.random() ** 7;
      col.setHSL(Math.random() < 0.5 ? 0.6 : 0.09, 0.45, 0.75).multiplyScalar(0.12 + m * 2.2).toArray(c, i * 3);
      s[i] = 1 + m * 2.4;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setAttribute('size', new THREE.BufferAttribute(s, 1));
    return new THREE.Points(g, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec3 color;attribute float size;varying vec3 vC;void main(){vC=color;gl_PointSize=size*1.6;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec3 vC;void main(){float d=length(gl_PointCoord-.5);gl_FragColor=vec4(vC*smoothstep(.5,.05,d),1.);}`,
    }));
  }

  drag(dx: number, dy: number) {
    if (this.dive) return;
    this.spin = false;
    const k = 0.13 * clamp(this.alt / 1.6, 0.02, 1.6);
    this.vLon = -dx * k; this.vLat = dy * k;
    this.lon += this.vLon; this.lat = clamp(this.lat + this.vLat, -80, 80);
  }
  zoom(f: number) { if (!this.dive) { this.spin = false; this.targetAlt = clamp(this.targetAlt * f, 0.12, 5); } }

  pick(ndcX: number, ndcY: number): [number, number] | null {
    const r = new THREE.Raycaster(); r.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const p = r.ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), 1), new THREE.Vector3());
    return p ? [Math.atan2(-p.z, p.x) / D, Math.asin(clamp(p.y, -1, 1)) / D] : null;
  }
  mark(lon: number, lat: number) {
    this.pin.visible = true; toVec(lon, lat, 1.002, this.pin.position); this.pin.lookAt(this.pin.position.clone().multiplyScalar(2));
  }

  /** Tuffo continuo dallo spazio fino a HANDOFF metri sopra il punto scelto. */
  diveTo(lon: number, lat: number, dur: number): Promise<void> {
    this.clearPatches();
    this.mark(lon, lat);
    this.abort = new AbortController();
    this.loadPatches(lon, lat, this.abort.signal);
    let from = ((this.lon % 360) + 540) % 360 - 180;
    if (from - lon > 180) from -= 360; else if (lon - from > 180) from += 360;
    this.lon = from;
    this.sunTarget = toVec(lon + 28, clamp(lat - 18, -60, 60)).normalize();
    return new Promise((done) => { this.dive = { t: 0, dur, from: [from, this.lat, this.alt], to: [lon, lat], done }; });
  }

  private loadPatches(lon: number, lat: number, signal: AbortSignal) {
    const [mx, my] = lonLatToMerc(lon, lat);
    for (let z = 4; z <= 14; z++) {
      const n = 2 ** z, x0 = Math.round(mx * n) - 2, y0 = Math.round(my * n) - 2;
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
        const x = x0 + i, y = y0 + j;
        if (y < 0 || y >= n) continue;
        loadImagery(z, x, y, signal).then((img) => {
          if (!img || signal.aborted) return;
          const t = new THREE.Texture(img); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = 4; t.needsUpdate = true;
          const seg = z < 7 ? 12 : 4, g = new THREE.BufferGeometry(), pos: number[] = [], uv: number[] = [], idx: number[] = [];
          const o = toVec(...mercToLonLat((x + 0.5) / n, (y + 0.5) / n)), v = new THREE.Vector3();
          for (let b = 0; b <= seg; b++) for (let a = 0; a <= seg; a++) {
            toVec(...mercToLonLat((x + a / seg) / n, (y + b / seg) / n), 1, v).sub(o);
            pos.push(v.x, v.y, v.z); uv.push(a / seg, b / seg);
          }
          for (let b = 0; b < seg; b++) for (let a = 0; a < seg; a++) {
            const k = b * (seg + 1) + a; idx.push(k, k + seg + 1, k + 1, k + 1, k + seg + 1, k + seg + 2);
          }
          g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
          const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
          mesh.position.copy(o); mesh.renderOrder = z; mesh.frustumCulled = false;
          this.scene.add(mesh); this.patches.push({ mesh, z, born: this.time });
        });
      }
    }
  }
  private clearPatches() {
    this.abort?.abort(); this.abort = null;
    for (const { mesh } of this.patches) {
      this.scene.remove(mesh); mesh.geometry.dispose();
      (mesh.material.map?.image as ImageBitmap)?.close?.(); mesh.material.map?.dispose(); mesh.material.dispose();
    }
    this.patches = [];
  }
  /** Ritorno nello spazio sopra l'ultimo cantiere. */
  reset() { this.clearPatches(); this.dive = null; this.sunTarget = null; this.pin.visible = false; this.alt = 0.3; this.targetAlt = 1.9; this.spin = false; }

  update(dt: number, aspect: number) {
    this.time += dt;
    const dv = this.dive;
    if (dv) {
      dv.t += dt / dv.dur;
      const t = clamp(dv.t, 0, 1), end = HANDOFF / EARTH_RADIUS;
      const m = smooth(clamp(t / 0.42, 0, 1));
      this.lon = lerp(dv.from[0], dv.to[0], m); this.lat = lerp(dv.from[1], dv.to[1], m);
      const e = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
      this.alt = Math.exp(lerp(Math.log(dv.from[2]), Math.log(end), e));
      if (t >= 1) { this.dive = null; dv.done(); }
    } else {
      if (this.spin) this.lon += dt * 1.6;
      else {
        const k = Math.exp(-dt * 4);
        this.lon += this.vLon * dt * 20 * k; this.lat = clamp(this.lat + this.vLat * dt * 20 * k, -80, 80); this.vLon *= k; this.vLat *= k;
      }
      if (this.targetAlt > 0.05 && this.alt > 0.05) this.alt = lerp(this.alt, this.targetAlt, 1 - Math.exp(-dt * 3.5));
    }
    const cam = this.camera;
    // su schermi verticali il globo deve comunque starci tutto
    const back = aspect < 1 && !dv && this.alt > 0.5 ? 1 + (1 / aspect - 1) * 0.55 : 1;
    toVec(this.lon, this.lat, 1 + this.alt * back, cam.position);
    cam.up.set(0, 1, 0); cam.lookAt(0, 0, 0);
    cam.aspect = aspect; cam.near = this.alt * 0.3; cam.far = this.alt * back + 70;
    // su schermi larghi il globo si fa da parte per il titolo, e torna al centro quando ci si avvicina
    this.shift = lerp(this.shift, aspect > 1.2 && !dv ? 0.15 * smooth((this.alt - 0.4) / 1.2) : 0, 1 - Math.exp(-dt * 3));
    // in verticale invece sale, sopra la scheda di ricerca
    const up = aspect < 1 && !dv ? 0.17 * smooth((this.alt - 0.4) / 1.2) : 0;
    if (this.shift > 0.001 || up > 0.001) cam.setViewOffset(1000 * aspect, 1000, -this.shift * 1000 * aspect, up * 1000, 1000 * aspect, 1000); else cam.clearViewOffset();
    cam.updateProjectionMatrix();

    const want = this.sunTarget ?? toVec(this.lon - 48, 16).normalize();
    this.sun.lerp(want, this.sun.lengthSq() ? 1 - Math.exp(-dt * (this.sunTarget ? 1.8 : 0.9)) : 1).normalize();
    this.u.uCloudRot.value = this.time * 0.00035;
    const cl = smooth((this.alt - 0.025) / 0.16);
    this.u.uCloudAmt.value = cl;
    this.clouds.visible = cl > 0; this.air.visible = cl > 0;
    const s = this.alt * 0.028 * (1 + 0.18 * Math.sin(this.time * 4));
    this.pin.scale.setScalar(s);
    const view = 2 * Math.tan((FOV / 2) * D) * this.alt * EARTH_RADIUS;
    for (const p of this.patches) {
      const w = (4 * EARTH_CIRCUMFERENCE * Math.cos(this.lat * D)) / 2 ** p.z;
      const o = smooth((4.4 - w / view) / 1.6) * smooth((this.time - p.born) / 0.45);
      p.mesh.material.opacity = o; p.mesh.visible = o > 0.004;
    }
  }
}
