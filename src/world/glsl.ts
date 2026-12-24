import * as THREE from 'three';

/** Uniform condivisi da tutti i materiali del cantiere. */
export type Shared = {
  uMask: { value: THREE.Texture | null }; uClock: { value: number }; uShow: { value: number }; uHalf: { value: number };
  uTime: { value: number }; uNight: { value: number };
  /** foto satellitare: intera, e più nitida al centro */
  uSat: { value: THREE.Texture | null }; uSatHi: { value: THREE.Texture | null }; uHi: { value: THREE.Vector2 };
};
export const makeShared = (): Shared => ({
  uMask: { value: null }, uClock: { value: 60 }, uShow: { value: 1 }, uHalf: { value: 1800 },
  uTime: { value: 0 }, uNight: { value: 0 },
  uSat: { value: null }, uSatHi: { value: null }, uHi: { value: new THREE.Vector2(1, 0) },
});

export const NOISE = /* glsl */ `
float hash1(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float vn(vec2 x){vec2 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
return mix(mix(hash1(i),hash1(i+vec2(1,0)),f.x),mix(hash1(i+vec2(0,1)),hash1(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=mat2(1.6,1.2,-1.2,1.6)*p+7.3;a*=.5;}return s;}
`;

/** Lettura della maschera: vedi PourMask per il formato dei byte. */
export const MASK = /* glsl */ `
uniform sampler2D uMask;uniform float uClock,uShow,uHalf,uTime,uNight;
struct Pour{float cov;float age;int mat;bool park;bool razed;};
Pour pourAt(vec2 xz,vec2 jit){
  vec2 uv=xz/(2.*uHalf)+.5;Pour o;o.cov=0.;o.age=-1.;o.mat=1;o.park=false;o.razed=false;
  if(uShow<.5||uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.)return o;
  ivec2 sz=textureSize(uMask,0);
  ivec2 q=clamp(ivec2((uv+jit/(2.*uHalf))*vec2(sz)),ivec2(0),sz-1);
  vec4 t=texelFetch(uMask,q,0);
  // la copertura è binaria: qualche campione attorno arrotonda i gradini dei texel
  vec2 e=1./vec2(sz);
  o.cov=texture(uMask,uv).r*.2+(texture(uMask,uv+e*vec2(1.1,.45)).r+texture(uMask,uv+e*vec2(-.45,1.1)).r+texture(uMask,uv+e*vec2(-1.1,-.45)).r+texture(uMask,uv+e*vec2(.45,-1.1)).r)*.2;
  o.age=uClock-(floor(t.b*255.+.5)*256.+floor(t.a*255.+.5))/16.;
  int b=int(t.g*255.+.5);
  o.razed=(b&128)!=0;
  int prev=(b>>4)&7;
  if(o.age<0.&&prev>0){o.mat=prev;o.age=99.;}else{o.mat=max(b&7,1);o.park=(b&8)!=0;}
  if(o.age<0.)o.cov=0.;
  return o;
}`;

export const SATELLITE = /* glsl */ `
uniform sampler2D uSat,uSatHi;uniform vec2 uHi;
vec3 satAt(vec2 xz){
  vec3 a=texture2D(uSat,xz/(2.*uHalf)+.5).rgb;
  float k=uHi.y*(1.-smoothstep(.94,1.,max(abs(xz.x),abs(xz.y))/uHi.x));
  return k>0.?mix(a,texture2D(uSatHi,xz/(2.*uHi.x)+.5).rgb,k):a;
}`;

/** Superfici: albedo lineare, ruvidità, rilievo. p in metri, fw = metri per pixel. */
export const SURFACE = /* glsl */ `
float lineAA(float x,float w,float fw){return (1.-smoothstep(w-fw*.5,w+fw*.5,abs(x)))*clamp(w*2./max(fw,1e-4),0.,1.);}
void surface(int m,bool park,vec2 p,float age,float fw,out vec3 c,out float r,out float h){
  float near1=1.-smoothstep(.15,.6,fw),near2=1.-smoothstep(.6,2.5,fw),far=1.-smoothstep(3.,14.,fw);
  float stain=fbm(p*.045),mid=mix(.5,fbm(p*.5+11.),near2),grain=mix(.5,vn(p*9.),near1);
  h=(grain-.5)*.012+(mid-.5)*.03;
  if(m==1){
    vec2 s=p/5.,id=floor(s),f=(fract(s)-.5)*5.;
    float j=max(lineAA(2.5-abs(f.x),.035,fw),lineAA(2.5-abs(f.y),.035,fw));
    c=vec3(.375,.36,.335)*(.74+.5*stain)*(.86+.28*mid)*(.93+.14*grain)*mix(1.,.9+.2*hash1(id),far);
    float crack=lineAA(vn(p*.35+3.)-.5,.006,fw*.3)*near2;
    c*=1.-.55*j-.35*crack;h-=j*.05;r=.82;
  }else if(m==2){
    vec2 s=p/vec2(2.4,4.8),id=floor(s),f=(fract(s)-.5)*vec2(2.4,4.8);
    float pl=p.x/.2,pid=floor(pl);
    float wood=mix(.5,vn(vec2(p.x*26.,p.y*1.3)),near1);
    float edge=lineAA((fract(pl)-.5)*.2-.1,.012,fw)*near1;
    float j=max(lineAA(1.2-abs(f.x),.03,fw),lineAA(2.4-abs(f.y),.03,fw));
    vec2 hq=abs(f)-vec2(.7,1.5);float hole=(1.-smoothstep(.05,.05+fw,length(hq)))*near2;
    c=vec3(.27,.262,.25)*(.66+.62*stain)*(.86+.28*mix(.5,hash1(vec2(pid,id.y)),near2))*(.88+.24*wood)*mix(1.,.82+.36*hash1(id+3.),far);
    c*=1.-.6*j-.3*edge-.75*hole;h+=wood*.02-j*.06-hole*.08;r=.9;
  }else if(m==3){
    float sp=mix(.5,vn(p*22.),near1);
    float patchy=step(.71,vn(floor(p/7.)+.5))*far;
    c=vec3(.052,.053,.058)*(.7+.6*stain)*(.7+.6*sp)*(1.-.28*patchy);
    float crack=lineAA(vn(p*.6)-.5,.008,fw*.4)*near2;c*=1.-.5*crack;h+=(sp-.5)*.02;r=.9;
  }else if(m==4){
    vec2 q=p/vec2(1.,.5);q.x+=.5*mod(floor(q.y),2.);vec2 id=floor(q),f=(fract(q)-.5)*vec2(1.,.5);
    float j=max(lineAA(.5-abs(f.x),.022,fw),lineAA(.25-abs(f.y),.022,fw));
    float k=mix(.5,hash1(id),1.-smoothstep(.3,1.,fw));
    vec2 b=floor(p/8.);bool alt=mod(b.x+b.y,2.)<1.;
    vec3 a1=vec3(.3,.115,.08),a2=vec3(.25,.24,.225);
    c=mix(alt?a1:a2,(a1+a2)*.5,smoothstep(3.,9.,fw))*(.68+.64*k)*(.8+.4*stain);c*=1.-.6*j;h-=j*.05;r=.86;
  }else{
    vec2 s=p/12.,id=floor(s),f=(fract(s)-.5)*12.;
    float j=max(lineAA(6.-abs(f.x),.02,fw),lineAA(6.-abs(f.y),.02,fw));
    float vein=fbm(p*.22+fbm(p*.13)*4.);
    c=vec3(.31,.315,.325)*(.72+.56*vein)*mix(1.,.94+.12*hash1(id),far);
    c*=1.-.5*j;h=(mid-.5)*.004-j*.02;r=.09+.1*stain;
  }
  if(park){
    float z=mod(p.y,16.),x=mod(p.x+1.25,2.5)-1.25;
    float inS=step(z,5.)+step(11.,z);
    float l=lineAA(x,.06,fw)*inS;
    l=max(l,lineAA(z-5.,.06,fw)*0.);l=max(l,max(lineAA(z,.07,fw),lineAA(z-16.,.07,fw)));
    float oil=smoothstep(.62,.8,vn(p*.8+5.))*inS*near2;
    c*=1.-.4*oil;c=mix(c,vec3(.72,.71,.67),l*(.72+.28*mid));
  }
  // getto fresco: scuro e lucido, poi asciuga a chiazze
  float dry=smoothstep(3.,26.,age+stain*9.-4.);
  float fresh=m==3?.6:m==4?.8:.5;
  c*=mix(fresh,1.,dry);r=mix(.16,r,dry);
}`;

/** Facciate procedurali. uv in metri (lungo il muro, dal suolo). win = quanto è finestrata la parete. */
export const FACADE = /* glsl */ `
void facade(vec2 uv,float seed,float win,float height,vec3 wall,float fw,out vec3 c,out float r,out vec3 em){
  em=vec3(0.);r=.88;
  float fl=floor(uv.y/3.1),fy=fract(uv.y/3.1);
  float bay=2.7+hash1(vec2(seed,1.7))*1.1,bx=floor(uv.x/bay),fx=(fract(uv.x/bay)-.5)*bay;
  float dirt=fbm(uv*vec2(.35,.1)+seed*31.);
  c=wall*(.8+.36*dirt)*(.95+.1*vn(uv*3.));
  c*=mix(.66,1.,smoothstep(0.,2.6,uv.y));
  float vis=1.-smoothstep(.7,2.6,fw);
  float hw=.5+.25*hash1(vec2(seed,4.)),y=(fy-.52)*3.1;
  float ok=step(.08,hash1(vec2(bx,fl)+seed*57.))*step(uv.y,height-1.);
  float gl=(1.-smoothstep(hw-.02,hw+.02+fw*.4,abs(fx)))*(1.-smoothstep(.76,.8+fw*.4,abs(y)))*ok*win;
  float fr=(1.-smoothstep(hw+.1,hw+.12+fw*.4,abs(fx)))*(1.-smoothstep(.88,.9+fw*.4,abs(y)))*ok*win;
  float avg=win*.24;
  float id=hash1(vec2(bx,fl)*1.7+seed*91.);
  c=mix(c,c*1.18+.03,(fr-gl)*vis);
  if(id>.55){float sh=(1.-smoothstep(.02,.05,abs(abs(fx)-hw-.27)-.22))*(1.-smoothstep(.78,.82,abs(y)))*ok*win;
    vec3 sc=mix(vec3(.05,.1,.06),vec3(.14,.07,.04),step(.5,hash1(vec2(seed,8.))));c=mix(c,sc*(.8+.4*step(.5,fract(y*9.))),sh*vis);}
  vec3 glass=vec3(.025,.032,.04)*(.6+id);if(id<.3)glass=vec3(.17,.16,.14);
  c=mix(c,glass,mix(avg,gl,vis));r=mix(r,.12,gl*vis*step(.3,id));
  float slab=lineAA(fy*3.1,.09,fw)*vis;c*=1.-.14*slab*win;
  float lit=step(.6,hash1(vec2(bx,fl)*3.1+seed*17.));
  em=mix(vec3(1.,.62,.28),vec3(.8,.9,1.),step(.86,id))*mix(avg*.4,gl*lit,vis)*uNight*1.5;
}`;

type Hook = (s: THREE.WebGLProgramParametersWithUniforms) => void;
/** Innesta codice GLSL in un materiale standard, con cache distinta per ciascun innesto. */
export function patch<M extends THREE.Material>(m: M, key: string, shared: Shared, hook: Hook): M {
  m.onBeforeCompile = (s) => { Object.assign(s.uniforms, shared); hook(s); };
  m.customProgramCacheKey = () => key;
  return m;
}
export const inject = (src: string, at: string, code: string) => {
  if (!src.includes(at)) throw new Error(`innesto GLSL mancante: ${at}`);
  return src.replace(at, code);
};

/** Rilievo da un'altezza procedurale tramite derivate di schermo. */
export const BUMP = /* glsl */ `
vec3 bumpN(vec3 pos,vec3 n,float h){
  vec3 sx=dFdx(pos),sy=dFdy(pos),r1=cross(sy,n),r2=cross(n,sx);float d=dot(sx,r1);
  vec2 g=vec2(dFdx(h),dFdy(h));vec3 q=sign(d)*(g.x*r1+g.y*r2);
  return normalize(abs(d)*n-clamp(q,-abs(d),abs(d)));
}`;
