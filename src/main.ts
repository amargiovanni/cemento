import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import './ui/style.css';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { Sound } from './audio';
import { nameOf, searchPlaces, SUGGESTED, type Place } from './data/places';
import { IMAGERY_CREDIT } from './data/tiles';
import { build, grade } from './game/catalog';
import { Newsroom } from './game/news';
import { listSaves, loadSave, writeSave, type Op } from './game/ops';
import { polygonArea, polygonPerimeter, type Pt } from './geo';
import { Globe } from './globe/globe';
import { drawCertificate } from './ui/certificate';
import { area, concreteTexture, h, int } from './ui/dom';
import { Hud } from './ui/hud';
import { installPanel } from './ui/install';
import { World } from './world/world';
import type { Hour } from './world/sky';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('gl'), fade = $<HTMLCanvasElement>('fade'), ui = $('ui');
const small = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 900;
concreteTexture();

function fatal(title: string, body: string, action?: [string, () => void]) {
  ui.append(h('div', { class: 'slab fatal', role: 'alert' }, h('h2', {}, title), h('p', {}, body), action ? h('button', { class: 'btn go', onclick: action[1] as EventListener }, action[0]) : null));
}

let renderer: THREE.WebGLRenderer;
try { renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); }
catch (e) { fatal('La betoniera non parte', 'Questo browser non riesce ad avviare la grafica 3D (WebGL 2). Prova con un altro browser o attiva l’accelerazione hardware.'); throw e; }
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping;

const sound = new Sound(), globe = new Globe(small);
const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: small ? 2 : 4 });
const composer = new EffectComposer(renderer, target), pass = new RenderPass(globe.scene, globe.camera);
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.22, 0.6, 1.0);
const film = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uT: { value: 0 } }, vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
  fragmentShader: 'uniform sampler2D tDiffuse;uniform float uT;varying vec2 vUv;void main(){vec3 c=texture2D(tDiffuse,vUv).rgb;vec2 p=vUv-.5;c*=1.-dot(p,p)*.42;float n=fract(sin(dot(gl_FragCoord.xy+uT,vec2(12.9898,78.233)))*43758.5453)-.5;gl_FragColor=vec4(c+n*.016,1.);}',
});
composer.addPass(pass); composer.addPass(bloom); composer.addPass(new OutputPass()); composer.addPass(film);

let quality = 1;
function resize() {
  const w = innerWidth, he = innerHeight, pr = Math.min(devicePixelRatio, small ? 1.6 : 2) * quality;
  renderer.setPixelRatio(pr); renderer.setSize(w, he, false); composer.setPixelRatio(pr); composer.setSize(w, he);
}
addEventListener('resize', resize); resize();

type Mode = 'globe' | 'dive' | 'site';
let mode: Mode = 'globe', world: World | null = null, hud: Hud | null = null;

// ————————————————— mappamondo —————————————————
let picked: Place | null = null;
const input = h('input', { type: 'search', placeholder: small ? 'Città o paesino' : 'Città o paesino da cementificare', 'aria-label': 'Città o paesino da cementificare', autocomplete: 'off', enterkeyhint: 'search', maxlength: 80 });
const results = h('div', { class: 'slab results', hidden: true, role: 'status' }), chips = h('div', { class: 'chips' }), pickCard = h('div', { class: 'slab pick', hidden: true });
const go = h('button', { class: 'btn go', type: 'submit' }, 'Trova');
const form = h('form', { class: 'slab search', role: 'search' }, input, go);
const home = h('main', { class: 'home' }, h('h1', {}, 'Cemento'), h('p', { class: 'sub' }, 'La natura ha avuto la sua occasione.'), form, results, chips);
const credits = h('div', { class: 'credits' }, 'Immagini ', IMAGERY_CREDIT, ' e NASA · Mappe ', h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener' }, '© OpenStreetMap'), ', OpenFreeMap · Rilievo Mapzen/AWS');
const install = installPanel(small);
home.append(install.link); ui.append(home, pickCard, credits, install.card);
const coords = (lon: number, lat: number) => `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(4)}° ${lon >= 0 ? 'E' : 'O'}`;

function fillChips() {
  const saves = listSaves().slice(0, 3);
  const mk = (p: Place) => h('button', { class: 'chip', onclick: (() => start(p)) as EventListener }, h('b', {}, p.name), h('span', {}, p.detail));
  chips.replaceChildren(...saves.map((s) => mk({ name: s.name, detail: 'Cantiere aperto', lon: s.lon, lat: s.lat })), ...SUGGESTED.filter((p) => !saves.some((s) => s.name === p.name)).slice(0, 6 - saves.length).map(mk));
}
fillChips();

form.addEventListener('submit', async (e) => {
  e.preventDefault(); const q = input.value.trim(); if (!q) { input.focus(); return; }
  sound.wake(); go.disabled = true; results.hidden = false; results.replaceChildren(h('p', { class: 'msg' }, 'Consulto il catasto…'));
  try {
    const l = await searchPlaces(q);
    results.replaceChildren(...(l.length ? l.map((p) => h('button', { class: 'row', type: 'button', onclick: (() => start(p)) as EventListener }, h('b', {}, p.name), h('span', {}, p.detail)))
      : [h('p', { class: 'msg' }, `«${q}» non risulta al catasto. Controlla il nome o clicca direttamente sul mappamondo.`)]));
  } catch { results.replaceChildren(h('p', { class: 'msg' }, 'Il catasto non risponde. Riprova tra poco o clicca un punto sul mappamondo.')); }
  go.disabled = false;
});
input.addEventListener('input', () => { if (!input.value) results.hidden = true; });

function showPick(p: Place, title: string) {
  picked = p; home.classList.add('picked'); globe.mark(p.lon, p.lat);
  const h2 = h('h2', {}, title);
  pickCard.replaceChildren(h2, h('p', {}, p.detail || coords(p.lon, p.lat)), h('div', { class: 'acts' }, h('button', { class: 'btn go', onclick: (() => start(p)) as EventListener }, 'Cala la betoniera'), h('button', { class: 'btn flat', onclick: (() => { pickCard.hidden = true; home.classList.remove('picked'); }) as EventListener }, 'Altrove')));
  pickCard.hidden = false; return h2;
}
async function pickOnGlobe(lon: number, lat: number) {
  install.yield();
  const p: Place = { name: 'Lotto senza nome', detail: '', lon, lat }, t = showPick(p, 'Leggo la targa…');
  const n = await nameOf(lon, lat); if (picked !== p) return;
  p.name = n ?? p.name; t.textContent = p.name;
}

// ————————————————— discesa —————————————————
let loading: AbortController | null = null;
async function start(p: Place) {
  if (mode !== 'globe') return;
  mode = 'dive'; sound.wake(); sound.whoosh(); (document.activeElement as HTMLElement)?.blur();
  home.hidden = pickCard.hidden = true; install.pause(true);
  const bar = h('i'), label = h('p', {}, 'Rilievo fotogrammetrico'), box = h('div', { class: 'slab load', role: 'status' }, h('b', {}, `Si scende su ${p.name}`), label, h('div', { class: 'bar' }, bar));
  ui.append(box);
  const ac = loading = new AbortController();
  try {
    const dive = globe.diveTo(p.lon, p.lat, 8);
    const [w] = await Promise.all([World.create(p.lon, p.lat, renderer, small, ac.signal, (v, l) => { bar.style.width = `${v * 100}%`; label.textContent = l; }), dive]);
    world = w; w.onFx = (f) => { if (f.kind === 'pop') sound.pop(f.size); else if (f.kind === 'crash') sound.crash(); else if (f.kind === 'build') sound.build(); else sound.pour(f.size); };
    const saved = loadSave(p.lon, p.lat); ops = saved?.ops ?? []; site = p; w.replay(ops);
    const intro = w.enter(canvas);
    w.update(0, innerWidth / innerHeight, innerHeight); await renderer.compileAsync(w.scene, w.camera);
    snapshot(); pass.scene = w.scene; pass.camera = w.camera; mode = 'site'; last = performance.now(); box.remove();
    fade.style.transition = 'none'; fade.style.opacity = '1'; requestAnimationFrame(() => requestAnimationFrame(() => { fade.style.transition = 'opacity 1.3s'; fade.style.opacity = '0'; }));
    history.replaceState(null, '', `#${p.lat.toFixed(5)},${p.lon.toFixed(5)},${encodeURIComponent(p.name)}`); document.title = `${p.name} · CEMENTO`;
    await intro; if (world === w) openSite(w, p);
  } catch (e) {
    console.error(e); box.remove(); leave();
    fatal('Cantiere sospeso', 'Qualcosa è andato storto durante la discesa. Riprova, oppure scegli un altro luogo.', ['Torna al mappamondo', () => ui.querySelector('.fatal')?.remove()]);
  }
}
/** Copia l'ultimo fotogramma sul velo che poi sfuma: è ciò che rende la discesa senza stacchi. */
function snapshot() { composer.render(0); fade.width = canvas.width; fade.height = canvas.height; fade.getContext('2d')!.drawImage(canvas, 0, 0); }

// ————————————————— cantiere —————————————————
let ops: Op[] = [], site: Place | null = null, press: Newsroom, newsAt = 0, lastGrade = 0, stroke: Extract<Op, { k: 'brush' }> | null = null, poly: Pt[] = [], hover: Pt | null = null, mouse: [number, number] | null = null, angle = 0, statsDirty = true, strokes = 0;
const isTouch = matchMedia('(pointer: coarse)').matches;

function openSite(w: World, p: Place) {
  press = new Newsroom(p.name); poly = []; stroke = null; angle = 0; strokes = 0;
  hud = new Hud(p.name, coords(p.lon, p.lat), {
    change() { if (hud!.state.tool !== 'poligono') clearPoly(); w.setToolMode(hud!.state.tool !== 'mano'); updateCursor(); },
    back: leave, undo, mute() { sound.toggle(); hud!.setMute(sound.muted); }, inspect, click() { sound.wake(); sound.click(); },
    hour() { const o: Hour[] = ['giorno', 'tramonto', 'notte']; w.setHour(o[(o.indexOf(w.hour) + 1) % 3]); hud!.setHour(w.hour); }, all: coverAll,
  });
  hud.polyBar.append(h('button', { class: 'btn go', onclick: closePoly as EventListener }, 'Chiudi il lotto e cola'), h('button', { class: 'btn', onclick: (() => { poly.pop(); drawPoly(); }) as EventListener }, 'Togli l’ultimo'));
  hud.setMute(sound.muted); w.setToolMode(true); ui.append(hud.root); credits.classList.add('site'); lastGrade = grade(w.stats.m2).index; refresh();
  const t = w.treeTotal;
  hud.news(ops.length ? `Bentornato a ${p.name}. Il cemento, naturalmente, è ancora qui.` : t > 50 ? `${p.name}: censiti ${int(t)} alberi. Per ora.` : `${p.name}: qui la natura si è già arresa. Si può comunque infierire.`, 8);
  newsAt = performance.now() + 26000;
}
function leave() {
  loading?.abort(); loading = null; stroke = null; poly = []; hover = null; sound.pouring(false);
  hud?.root.remove(); hud = null; credits.classList.remove('site'); ui.querySelector('dialog')?.remove();
  mode = 'globe'; pass.scene = globe.scene; pass.camera = globe.camera; renderer.toneMappingExposure = 1; globe.reset();
  world?.dispose(); world = null; site = null; home.hidden = false; install.pause(false); home.classList.remove('picked'); pickCard.hidden = true; results.hidden = true; fillChips();
  history.replaceState(null, '', location.pathname + location.search); document.title = 'CEMENTO — La natura ha avuto la sua occasione';
}
function refresh() {
  if (!world || !hud) return; const s = world.stats; hud.setStats(s, ops.length);
  const g = grade(s.m2); if (g.index > lastGrade) { sound.fanfare(); hud.news(`Promozione sul campo: da oggi sei ${g.name}.`); newsAt = performance.now() + 9000; } lastGrade = g.index;
  const special = s.nature <= 0.005 && s.trees > 0 ? 'done' : s.water > 20000 ? 'water' : s.nature < 0.5 && s.trees > 0 ? 'half' : null;
  if (special) { const t = press.special(special); if (t) { hud.news(t, 9); newsAt = performance.now() + 12000; } }
  hud.setAll(s.land < 0.995 ? 'land' : world.mask.waterTotal > world.mask.waterCovered * 1.002 + 50 ? 'water' : 'done');
}
function commit(op: Op) {
  ops.push(op); if (site) { const ok = writeSave({ v: 1, name: site.name, lon: site.lon, lat: site.lat, ops, at: Date.now() }); if (!ok && ops.length === 1) hud?.news('Il browser non permette di salvare: questo cantiere durerà quanto la scheda aperta.'); }
  refresh(); if (++strokes === 3) hud?.hideHint();
  if (performance.now() > newsAt - 14000 && !hud?.newsShowing) { hud?.news(press.next(op.b)); newsAt = performance.now() + 24000; }
}
const base = () => { const s = hud!.state; return { b: s.b, m: s.mat, raze: s.raze }; };
function coverAll() {
  if (!world || !hud) return; const w = world, s = w.stats;
  const what = s.land < 0.995 || build(hud.state.b).spacing || hud.state.b === 'parcheggio' ? 'land' : w.mask.waterTotal > w.mask.waterCovered * 1.002 + 50 ? 'water' : 'land';
  const L = w.half * 0.95, t = w.controls.target, op: Op = { k: 'all', ...base(), what, p: [[THREE.MathUtils.clamp(t.x, -L, L), THREE.MathUtils.clamp(t.z, -L, L)]] };
  w.apply(op); commit(op); hud.state.tool = 'pennello'; hud.sync(); w.setToolMode(true); updateCursor();
}
function undo() { if (!world || !ops.length || stroke) return; ops.pop(); world.replay(ops); if (site) writeSave({ v: 1, name: site.name, lon: site.lon, lat: site.lat, ops, at: Date.now() }); lastGrade = 0; lastGrade = grade(world.stats.m2).index; refresh(); hud?.news('Ripensamento registrato agli atti. Con delusione.', 4); }
function clearPoly() { poly = []; world?.drawPolygon([], null); if (hud) hud.polyBar.hidden = hud.measure.hidden = true; }
function drawPoly() {
  if (!world || !hud) return; const all = hover && !isTouch ? [...poly, hover] : poly; world.drawPolygon(poly, isTouch ? null : hover);
  hud.polyBar.hidden = poly.length < 3; hud.measure.hidden = !poly.length;
  if (poly.length) {
    hud.measure.textContent = all.length > 2 ? `${area(polygonArea(all))} · perimetro ${int(polygonPerimeter(all))} m · ${poly.length} picchetti` : `${polygonPerimeter(all, false).toLocaleString('it-IT', { maximumFractionDigits: 1 })} m`;
    const q = all[all.length - 1], s = world.screen(q[0], q[1], innerWidth, innerHeight); if (s) hud.measure.style.transform = `translate(${Math.min(s[0] + 16, innerWidth - 300)}px,${Math.max(8, s[1] - 38)}px)`;
  }
}
function closePoly() { if (!world || poly.length < 3) return; const op: Op = { k: 'poly', ...base(), p: poly }; clearPoly(); world.apply(op); commit(op); }

function ndc(x: number, y: number): [number, number] { return [(x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2]; }
function updateCursor() {
  if (!world || !hud) return; const s = hud.state, b = build(s.b);
  hover = mouse ? world.pick(...ndc(...mouse)) : null;
  if (s.tool === 'mano' || s.tool === 'tutto' || (isTouch && !stroke)) world.setCursor(null);
  else if (s.tool === 'poligono') { world.setCursor(hover, 1.5); if (poly.length) drawPoly(); }
  else world.setCursor(hover, b.single ? (s.b === 'svincolo' ? 128 : b.radius) : s.size / 2);
  canvas.style.cursor = s.tool === 'mano' ? 'grab' : hover ? 'none' : 'default';
}

const pointers = new Map<number, [number, number]>(); let down: { x: number; y: number; t: number; moved: number; multi: boolean } | null = null, pinch = 0;
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('pointerdown', (e) => {
  sound.wake(); canvas.focus({ preventScroll: true }); pointers.set(e.pointerId, [e.clientX, e.clientY]); if (mode === 'globe') canvas.setPointerCapture(e.pointerId);
  if (pointers.size === 1) down = { x: e.clientX, y: e.clientY, t: performance.now(), moved: 0, multi: false }; else { if (down) down.multi = true; pinch = 0; cancelStroke(); return; }
  if (mode !== 'site' || !hud || !world || e.button !== 0) return;
  mouse = [e.clientX, e.clientY]; const s = hud.state;
  if (s.tool === 'pennello' && !build(s.b).single && !isTouch) beginStroke();
  updateCursor();
});
function beginStroke() { if (!world || !hud || !mouse) return; const p = world.pick(...ndc(...mouse)); if (!p) return; stroke = { k: 'brush', ...base(), r: hud.state.size / 2, p: [] }; sound.pouring(true); extend(p); }
function extend(p: Pt) {
  if (!stroke || !world) return; const l = stroke.p[stroke.p.length - 1]; if (l && Math.hypot(p[0] - l[0], p[1] - l[1]) < stroke.r * 0.3) return;
  stroke.p.push(p); world.apply({ ...stroke, p: l ? [l, p] : [p] }); statsDirty = true;
}
function endStroke() { if (!stroke) return; const s = stroke; stroke = null; sound.pouring(false); if (s.p.length) commit(s); }
/** Secondo dito: era un gesto per la camera. Se la pennellata era appena nata si butta via. */
function cancelStroke() { if (!stroke) return; if (stroke.p.length <= 2) { stroke = null; sound.pouring(false); world?.replay(ops); refresh(); } else endStroke(); }
addEventListener('pointermove', (e) => {
  const prev = pointers.get(e.pointerId); const onCanvas = e.target === canvas || !!prev;
  if (prev) pointers.set(e.pointerId, [e.clientX, e.clientY]);
  if (prev && down) down.moved = Math.max(down.moved, Math.hypot(e.clientX - down.x, e.clientY - down.y));
  if (mode === 'globe' && prev) {
    if (pointers.size === 1) globe.drag(e.clientX - prev[0], e.clientY - prev[1]);
    else { const [a, b] = [...pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) globe.zoom(pinch / d); pinch = d; }
  }
  if (mode !== 'site' || !hud) return;
  mouse = onCanvas ? [e.clientX, e.clientY] : null;
  if (isTouch && prev && pointers.size === 1 && down && !down.multi && !stroke && down.moved > 5 && hud.state.tool === 'pennello' && !build(hud.state.b).single) beginStroke();
  if (stroke && prev) for (const c of e.getCoalescedEvents?.().length ? e.getCoalescedEvents() : [e]) { const p = world!.pick(...ndc(c.clientX, c.clientY)); if (p) extend(p); }
});
const release = (e: PointerEvent) => {
  if (!pointers.delete(e.pointerId)) return; const d = down; if (!pointers.size) down = null; pinch = 0;
  const tap = d && !d.multi && d.moved < 7 && performance.now() - d.t < 600 && e.type === 'pointerup' && e.button === 0;
  if (mode === 'globe') { if (tap) { const p = globe.pick(...ndc(e.clientX, e.clientY)); if (p && Math.abs(p[1]) < 80) { sound.click(); void pickOnGlobe(...p); } } return; }
  if (mode !== 'site' || !hud || !world) return;
  if (stroke) return endStroke(); if (!tap) return;
  mouse = [e.clientX, e.clientY]; const s = hud.state, p = world.pick(...ndc(...mouse)); if (!p) return;
  if (s.tool === 'poligono') {
    if (poly.length > 2) { const a = world.screen(poly[0][0], poly[0][1], innerWidth, innerHeight); if (a && Math.hypot(a[0] - mouse[0], a[1] - mouse[1]) < 16) return closePoly(); }
    poly.push(p); sound.click(); drawPoly();
  } else if (s.tool === 'pennello' && build(s.b).single) {
    const before = world.stats.works, op: Op = { k: 'one', ...base(), a: world.azimuth + angle, p: [p] }; world.apply(op);
    if (world.stats.works === before) hud.news('Finite le autorizzazioni per quest’opera. Persino il Geometra ha un limite.', 5); commit(op);
  } else if (s.tool === 'pennello') { const op: Op = { k: 'brush', ...base(), r: s.size / 2, p: [p] }; world.apply(op); commit(op); }
};
addEventListener('pointerup', release); addEventListener('pointercancel', release);
canvas.addEventListener('dblclick', () => { if (mode === 'site' && poly.length > 3) { poly.pop(); closePoly(); } });
canvas.addEventListener('pointerleave', () => { if (!pointers.size) mouse = null; });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); if (mode === 'globe') globe.zoom(Math.exp(THREE.MathUtils.clamp(e.deltaY, -120, 120) * 0.0022)); }, { passive: false });
addEventListener('keydown', (e) => {
  if (mode !== 'site' || !hud || !world || (e.target as HTMLElement).tagName === 'INPUT' && (e.target as HTMLInputElement).type === 'text' || ui.querySelector('dialog')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); return undo(); } if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (['w', 'a', 's', 'd', 'q', 'e'].includes(k) || (k.startsWith('arrow') && (e.target as HTMLElement).tagName !== 'INPUT')) { world.keys.add(k); return; }
  if (k === '1') hud.pickTool('mano'); else if (k === '2') hud.pickTool('pennello'); else if (k === '3') hud.pickTool('poligono'); else if (k === '4') hud.pickTool('tutto');
  else if (k === '+') hud.resize(1.25); else if (k === '-') hud.resize(0.8); else if (k === 'r') angle += Math.PI / 8; else if (k === 'enter' && e.target === canvas) closePoly(); else if (k === 'escape') clearPoly();
});
addEventListener('keyup', (e) => world?.keys.delete(e.key.toLowerCase())); addEventListener('blur', () => { world?.keys.clear(); pointers.clear(); down = null; endStroke(); });

// ————————————————— collaudo —————————————————
function shoot(before: boolean): HTMLCanvasElement {
  const w = world!; w.setCursor(null); w.setBefore(before); composer.render(0); w.setBefore(false);
  const c = document.createElement('canvas'), k = Math.min(1, 1600 / canvas.width); c.width = Math.round(canvas.width * k); c.height = Math.round(canvas.height * k); c.getContext('2d')!.drawImage(canvas, 0, 0, c.width, c.height); return c;
}
function inspect() {
  if (!world || !site || !ops.length) return; clearPoly();
  const w = world, before = shoot(true), after = shoot(false), s = w.stats, g = grade(s.m2), place = site.name; before.classList.add('b');
  const range = h('input', { type: 'range', min: 0, max: 100, value: 50, 'aria-label': 'Confronto prima e dopo' }), ba = h('div', { class: 'ba', style: '--x:50%' }, after, before, h('i'), h('span', {}, 'Prima: disordine'), h('span', {}, 'Dopo: progetto'), range);
  range.addEventListener('input', () => ba.style.setProperty('--x', `${range.value}%`));
  let who = ''; try { who = localStorage.getItem('cemento-geometra') ?? ''; } catch { /* pazienza */ }
  const name = h('input', { type: 'text', maxlength: 40, value: who, placeholder: 'Nome e cognome' }), get = h('button', { class: 'btn go' }, 'Scarica il certificato'), link = h('button', { class: 'btn flat' }, 'Copia il link al luogo');
  const make = async () => { const n = name.value.trim(); try { localStorage.setItem('cemento-geometra', n); } catch { /* pazienza */ } return drawCertificate({ who: n, place, stats: s, grade: g.name, before, after }); };
  get.addEventListener('click', async () => {
    get.disabled = true; const c = await make(), blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png')); get.disabled = false; if (!blob) return;
    const file = new File([blob], `cemento-${place.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'cantiere'}.png`, { type: 'image/png' });
    if (isTouch && navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: 'Certificato di Avvenuta Cementificazione' }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; } }
    const a = h('a', { href: URL.createObjectURL(blob), download: file.name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); sound.fanfare();
  });
  link.addEventListener('click', async () => { try { await navigator.clipboard.writeText(location.href); link.textContent = 'Link copiato'; } catch { link.textContent = 'Copia l’indirizzo dalla barra'; } });
  const d = h('dialog', { class: 'slab', 'aria-label': 'Collaudo' }, h('div', { class: 'sheet' }, h('h2', {}, `Collaudo superato: ${place}`), h('p', {}, `${area(s.m2)} di cemento, ${int(s.trees)} alberi risolti. Trascina per ricordare com’era prima.`), ba,
    h('div', { class: 'sign' }, h('label', {}, 'Certificato intestato al Geom.', name), get, link, h('button', { class: 'btn flat', onclick: (() => d.close()) as EventListener }, 'Torna in cantiere'))));
  d.addEventListener('close', () => { d.remove(); last = performance.now(); }); ui.append(d); d.showModal(); sound.fanfare();
}

// ————————————————— ciclo —————————————————
/** In sviluppo, ?lento: tempo reale anche senza GPU (per le prove automatiche). */
const MAX_DT = import.meta.env.DEV && new URLSearchParams(location.search).has('lento') ? 2 : 0.05;
let shadowTick = 0, last = performance.now(), slow = 0, frames = 0, statsAt = 0;
let paused = false;
function frame(now: number) { requestAnimationFrame(frame); if (!paused) tick(now); }
function tick(now: number) {
  const raw = (now - last) / 1000; last = now; const dt = Math.min(MAX_DT, Math.max(0, raw)), asp = innerWidth / innerHeight;
  if (ui.querySelector('dialog')) return;
  film.uniforms.uT.value = now % 1000;
  if (mode === 'site' && world) {
    world.update(dt, asp, innerHeight * renderer.getPixelRatio()); if (hud) { updateCursor(); hud.tick(dt); }
    bloom.strength = world.hour === 'notte' ? 0.5 : 0.16;
    if (statsDirty && now > statsAt) { statsDirty = false; statsAt = now + 120; refresh(); }
    sound.ambient(world.mask.natureLeft, world.hour === 'notte');
    if (hud && now > newsAt && ops.length) { hud.news(press.next()); newsAt = now + 32000; }
    // se la macchina arranca si rinuncia a qualche pixel, non alla fluidità
    if (raw < 0.5 && MAX_DT < 1) { slow += raw; if (++frames === 50) { if (slow / frames > 0.036 && quality > 0.5) { quality *= 0.82; resize(); renderer.shadowMap.autoUpdate = quality > 0.7; } slow = frames = 0; } }
  } else { globe.update(dt, asp); bloom.strength = 0.35; }
  if (!renderer.shadowMap.autoUpdate) renderer.shadowMap.needsUpdate = ++shadowTick % 3 === 0;
  composer.render(dt);
}
requestAnimationFrame(frame);

// un link condiviso porta dritti sul posto
const m = location.hash.match(/^#(-?[\d.]+),(-?[\d.]+)(?:,(.*))?$/);
if (m && Math.abs(+m[1]) < 80 && Math.abs(+m[2]) <= 180) { let n = 'Lotto segnalato'; try { n = decodeURIComponent(m[3] || '') || n; } catch { /* nome illeggibile */ } globe.lon = +m[2]; globe.lat = +m[1]; showPick({ name: n.slice(0, 60), detail: 'Sei stato convocato in cantiere.', lon: +m[2], lat: +m[1] }, n.slice(0, 60)); }

if (import.meta.env.DEV) Object.assign(window, { __cemento: { get world() { return world; }, get mode() { return mode; }, globe, get ops() { return ops; },
  pause(v: boolean) { paused = v; last = performance.now(); },
  /** Avanza di n passi da dt secondi e disegna solo l'ultimo. */
  step(dt: number, n = 1) { for (let i = 1; i < n; i++) world?.update(dt, innerWidth / innerHeight, innerHeight); last = performance.now() - dt * 1000; tick(performance.now()); } } });

if (import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { /* si gioca anche senza */ });
