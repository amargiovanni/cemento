import * as THREE from 'three';
import { NOISE } from './glsl';

export type Hour = 'giorno' | 'tramonto' | 'notte';
const V = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
export const HOURS: Record<Hour, { sun: [number, number]; light: THREE.Color; power: number; amb: number; zen: THREE.Color; hor: THREE.Color; fog: THREE.Color; night: number; cloud: THREE.Color; exposure: number }> = {
  giorno: { sun: [215, 47], light: V(1, 0.93, 0.82), power: 5.0, amb: 0.5, zen: V(0.05, 0.19, 0.62), hor: V(0.36, 0.6, 0.95), fog: V(0.46, 0.62, 0.82), night: 0, cloud: V(1.25, 1.22, 1.2), exposure: 0.92 },
  tramonto: { sun: [262, 13], light: V(1, 0.58, 0.28), power: 4.2, amb: 0.75, zen: V(0.09, 0.14, 0.34), hor: V(0.95, 0.5, 0.25), fog: V(0.66, 0.44, 0.36), night: 0.35, cloud: V(1.3, 0.72, 0.5), exposure: 0.9 },
  notte: { sun: [140, 42], light: V(0.45, 0.6, 1), power: 0.42, amb: 0.34, zen: V(0.006, 0.01, 0.028), hor: V(0.045, 0.05, 0.085), fog: V(0.028, 0.034, 0.058), night: 1, cloud: V(0.05, 0.055, 0.08), exposure: 1.25 },
};

export class SkyDome {
  readonly mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  readonly dir = new THREE.Vector3();
  constructor() {
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
      uniforms: { uSun: { value: this.dir }, uZen: { value: V(0, 0, 0) }, uHor: { value: V(0, 0, 0) }, uFog: { value: V(0, 0, 0) }, uCloud: { value: V(1, 1, 1) }, uLight: { value: V(1, 1, 1) }, uNight: { value: 0 }, uTime: { value: 0 }, uGrey: { value: 0 } },
      vertexShader: 'varying vec3 vD;void main(){vD=position;gl_Position=projectionMatrix*viewMatrix*vec4(position*1000.+cameraPosition,1.);}',
      fragmentShader: NOISE + /* glsl */ `
      varying vec3 vD;uniform vec3 uSun,uZen,uHor,uFog,uCloud,uLight;uniform float uNight,uTime,uGrey;
      void main(){
        vec3 d=normalize(vD);float y=max(d.y,0.),s=max(dot(d,uSun),0.);
        vec3 c=mix(uHor,uZen,pow(smoothstep(0.,.75,y),.55));
        c+=uLight*(pow(s,8.)*.16+pow(s,90.)*.5)*(1.-.8*uNight);
        c+=uLight*smoothstep(.99965,.9999,dot(d,uSun))*mix(26.,3.,uNight);
        if(d.y>.02){
          vec2 q=d.xz/(d.y+.12)*1.5+uTime*.006;
          float n=fbm(q)+.35*fbm(q*3.1)-.2,cv=smoothstep(.36,.78,n)*smoothstep(.02,.2,d.y);
          float th=smoothstep(.36,1.,fbm(q+uSun.xz*.25)+.35*fbm(q*3.1)-.2);
          vec3 cc=uCloud*(1.15-.55*th)+uLight*pow(s,6.)*.5*(1.-uNight);
          c=mix(c,cc,cv*.82);
          float st=step(.9985,hash1(floor(d.xz/(d.y+.4)*420.)))*uNight*(1.-cv);c+=st*.7;
        }
        c=mix(c,vec3(dot(c,vec3(.3,.6,.1)))*vec3(1.,.99,.97),uGrey*.5);
        c=mix(uFog,c,smoothstep(-.02,.1,d.y));
        gl_FragColor=vec4(c,1.);
      }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = -10;
  }
  set(h: Hour) {
    const c = HOURS[h], u = this.mesh.material.uniforms, az = (c.sun[0] * Math.PI) / 180, el = (c.sun[1] * Math.PI) / 180;
    this.dir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
    u.uZen.value = c.zen; u.uHor.value = c.hor; u.uFog.value = c.fog; u.uCloud.value = c.cloud; u.uLight.value = c.light; u.uNight.value = c.night;
  }
}
