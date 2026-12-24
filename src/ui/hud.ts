import { BUILDS, build, grade, material, MATERIALS, type BuildId } from '../game/catalog';
import type { Hour } from '../world/sky';
import type { Stats } from '../world/world';
import { area, h, int, pct } from './dom';

export type Tool = 'mano' | 'pennello' | 'poligono' | 'tutto';
const NS = 'http://www.w3.org/2000/svg';
export function icon(d: string) { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); s.append(p); return s; }
const I: Record<string, string> = {
  mano: 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3', pennello: 'M4 20c0-4 2-6 5-6l1 1c0 3-2 5-6 5zM10 14L19 4l1 1-9 10', poligono: 'M4 17L8 5l11 3-2 11z M4 17h.01M8 5h.01M19 8h.01M17 19h.01', tutto: 'M3 12a9 9 0 1018 0 9 9 0 10-18 0M3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18',
  colata: 'M3 17c3-3 6 1 9-1s6 1 9-1v5H3zM9 12V4h6v8', parcheggio: 'M4 4h16v16H4zM10 17V7h3a3 3 0 010 6h-3', palazzoni: 'M4 21V6h7v15M13 21V3h7v18M2 21h20M7 9h1M7 13h1M7 17h1M16 7h1M16 11h1M16 15h1', capannoni: 'M3 20V11l6-4v4l6-4v4l6-4v13zM10 20v-5h4v5', rotonda: 'M3 12a9 9 0 1018 0 9 9 0 10-18 0M9 12a3 3 0 106 0 3 3 0 10-6 0', svincolo: 'M3 12h18M12 3v18M12 7c5 0 5 5 5 5M12 17c-5 0-5-5-5-5', diga: 'M3 5h18M5 5l3 15h8l3-15M9 5v15M15 5v15',
  indietro: 'M15 5l-7 7 7 7', annulla: 'M9 8H4V3M4 8c3-5 11-6 15 0s0 13-7 12', sole: 'M8 12a4 4 0 108 0 4 4 0 10-8 0M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2', tramonto: 'M3 18h18M7 18a5 5 0 0110 0M12 4v5M4 11l2 2M20 11l-2 2', luna: 'M20 14A8 8 0 119 4a7 7 0 0011 10z', audio: 'M4 9v6h4l5 4V5L8 9zM16 9c2 2 2 4 0 6M19 6c3 4 3 8 0 12', muto: 'M4 9v6h4l5 4V5L8 9zM17 9l5 6M22 9l-5 6',
};
export type HudState = { tool: Tool; b: BuildId; mat: number; size: number; raze: boolean };
export type HudEvents = { change(): void; back(): void; undo(): void; hour(): void; mute(): void; inspect(): void; click(): void; all(): void };

export class Hud {
  readonly root = h('div', { style: 'position:absolute;inset:0;pointer-events:none' });
  readonly state: HudState = { tool: 'pennello', b: 'colata', mat: 1, size: 40, raze: false };
  readonly measure = h('div', { class: 'measure', hidden: true });
  readonly polyBar = h('div', { class: 'close-poly', hidden: true });
  private toolBtns = new Map<Tool, HTMLButtonElement>(); private bBtns = new Map<BuildId, HTMLButtonElement>(); private mBtns = new Map<number, HTMLButtonElement>();
  private size = h('label', { class: 'size' }); private sizeOut = h('output', {}, '40 m'); private hint = h('div', { class: 'hint' });
  private big = h('div', { class: 'big' }); private grade = h('div', { class: 'grade', role: 'status' }); private next = h('div', { class: 'next' }); private bar = h('i'); private dl = h('dl');
  private newsBox = h('div', { class: 'news', role: 'status' }); private newsT = 0; private shown = 0;
  private hourBtn = h('button', { class: 'slab ico' }); private muteBtn = h('button', { class: 'slab ico' }); private undoBtn = h('button', { class: 'slab ico', 'aria-label': 'Annulla l’ultima colata', title: 'Annulla (Ctrl+Z)' }, icon(I.annulla)); private inspectBtn = h('button', { class: 'btn go' }, 'Vai al collaudo');
  private allLabel = document.createTextNode('Tutto quanto');

  constructor(name: string, coords: string, private ev: HudEvents) {
    const s = this.state, on = <T>(b: HTMLButtonElement, fn: () => T) => { b.addEventListener('click', () => { ev.click(); fn(); }); return b; };
    const tool = (t: Tool, label: Node | string, title: string) => { const b = on(h('button', { class: 'opt', title }, icon(I[t]), label), () => { s.tool = t; this.sync(); ev.change(); if (t === 'tutto') ev.all(); }); this.toolBtns.set(t, b); return b; };
    const range = h('input', { type: 'range', min: 8, max: 200, value: s.size, 'aria-label': 'Larghezza del getto in metri' }); range.addEventListener('input', () => { s.size = +range.value; this.sizeOut.textContent = `${s.size} m`; ev.change(); });
    this.range = range; this.size.append('Getto', range, this.sizeOut);
    const raze = h('input', { type: 'checkbox' }); raze.addEventListener('change', () => { s.raze = raze.checked; ev.change(); });
    on(this.hourBtn, ev.hour); on(this.muteBtn, ev.mute); on(this.undoBtn, ev.undo); on(this.inspectBtn, ev.inspect);
    this.newsBox.append(h('i'), h('p'));
    const line = (label: string, ...k: Node[]) => h('div', { class: 'line', role: 'group', 'aria-label': label }, ...k);
    const buildBtn = (b: (typeof BUILDS)[number]) => { const e = on(h('button', { class: 'opt', title: b.note }, icon(I[b.id]), b.name), () => { s.b = b.id; if (b.single && s.tool !== 'mano') s.tool = 'pennello'; if (s.tool === 'tutto') s.tool = 'pennello'; this.sync(); ev.change(); }); this.bBtns.set(b.id, e); return e; };
    const matBtn = (m: (typeof MATERIALS)[number]) => { const e = on(h('button', { class: 'opt', title: m.note }, h('span', { class: `sw ${m.swatch}` }), m.name), () => { s.mat = m.id; this.sync(); ev.change(); }); this.mBtns.set(m.id, e); return e; };
    this.root.append(
      h('div', { class: 'top' }, on(h('button', { class: 'slab ico', 'aria-label': 'Torna al mappamondo', title: 'Torna al mappamondo' }, icon(I.indietro)), ev.back), h('div', { class: 'slab place' }, h('b', {}, name), h('span', {}, coords)), this.undoBtn, this.hourBtn, this.muteBtn),
      h('section', { class: 'slab stats', 'aria-label': 'Avanzamento lavori' }, this.big, this.grade, h('div', { class: 'bar' }, this.bar), this.next, this.dl, this.inspectBtn),
      this.newsBox, this.hint, this.measure, this.polyBar,
      h('div', { class: 'slab dock' }, line('Cosa costruire', ...BUILDS.map(buildBtn)), line('Con quale materiale', ...MATERIALS.map(matBtn)),
        line('Dove', tool('mano', 'Esplora', 'Muovi la vista (1)'), tool('pennello', 'Pennello', 'Cola dove passi (2)'), tool('poligono', 'Poligono', 'Picchetta l’area (3)'), tool('tutto', this.allLabel, 'Senza mezze misure (4)'), h('div', { class: 'sep' }), this.size, h('label', { class: 'raze', title: 'Demolisce gli edifici esistenti sotto la colata' }, raze, 'Spiana gli edifici'))),
    );
    for (const e of this.root.children) (e as HTMLElement).style.pointerEvents ||= 'auto';
    this.sync(); this.setHour('giorno');
  }
  private range: HTMLInputElement;
  resize(f: number) { this.state.size = Math.min(200, Math.max(8, Math.round(this.state.size * f))); this.range.value = `${this.state.size}`; this.sizeOut.textContent = `${this.state.size} m`; this.ev.change(); }
  pickTool(t: Tool) { this.toolBtns.get(t)!.click(); }
  sync() {
    const s = this.state, single = build(s.b).single, touch = matchMedia('(pointer: coarse)').matches;
    this.toolBtns.forEach((b, t) => { b.setAttribute('aria-pressed', `${t === s.tool}`); b.disabled = single && (t === 'poligono' || t === 'tutto'); b.style.opacity = b.disabled ? '.35' : ''; });
    this.bBtns.forEach((b, i) => b.setAttribute('aria-pressed', `${i === s.b}`)); this.mBtns.forEach((b, i) => b.setAttribute('aria-pressed', `${i === s.mat}`));
    this.size.hidden = single || s.tool !== 'pennello';
    const nav = touch ? ' Due dita per muovere la vista.' : ' Tasto destro ruota, rotella zoom, WASD sposta.';
    this.hint.textContent = s.tool === 'mano' ? (touch ? 'Trascina per spostarti, due dita per ruotare.' : 'Trascina per spostarti, tasto destro per ruotare.')
      : single ? `Tocca il punto in cui posare ${s.b === 'svincolo' ? 'lo svincolo' : `la ${build(s.b).name.toLowerCase()}`}.${nav}`
      : s.tool === 'pennello' ? `Tieni premuto e cola ${s.b === 'colata' ? material(s.mat).name.toLowerCase() : build(s.b).name.toLowerCase()}.${nav}`
      : s.tool === 'poligono' ? `Pianta i picchetti uno a uno, poi chiudi il lotto.${nav}` : '';
  }
  hideHint() { this.hint.hidden = true; }
  setAll(kind: 'land' | 'water' | 'done') { this.allLabel.data = kind === 'land' ? 'Tutto quanto' : kind === 'water' ? 'Anche l’acqua' : 'Tutto fatto'; }
  setHour(x: Hour) { this.hourBtn.replaceChildren(icon(I[x === 'giorno' ? 'sole' : x === 'tramonto' ? 'tramonto' : 'luna'])); const l = `Ora: ${x}. Cambia`; this.hourBtn.title = l; this.hourBtn.setAttribute('aria-label', l); }
  setMute(m: boolean) { this.muteBtn.replaceChildren(icon(m ? I.muto : I.audio)); const l = m ? 'Attiva l’audio' : 'Silenzia'; this.muteBtn.title = l; this.muteBtn.setAttribute('aria-label', l); }
  private target: Stats | null = null; private key = '';
  setStats(s: Stats, ops: number) {
    this.target = s; this.undoBtn.disabled = !ops; this.undoBtn.style.opacity = ops ? '' : '.55'; this.inspectBtn.disabled = !ops;
    const g = grade(s.m2); if (this.grade.textContent !== g.name) this.grade.textContent = g.name;
    this.bar.style.width = `${g.progress * 100}%`; this.next.textContent = g.next ? `${area(g.next[0] - s.m2)} a ${g.next[1]}` : 'Oltre c’è solo il bitume.';
    const rows: [string, string][] = [['Calcestruzzo', `${int(s.m3)} m³`], ['Alberi risolti', int(s.trees)], ['Edifici spianati', int(s.razed)], ['Opere', int(s.works)], ['Natura residua', pct(s.nature)]];
    const k = JSON.stringify(rows); if (k !== this.key) { this.key = k; this.dl.replaceChildren(...rows.flatMap(([a, b]) => [h('dt', {}, a), h('dd', {}, b)])); }
  }
  tick(dt: number) {
    if (this.target) { const t = this.target.m2; this.shown += (t - this.shown) * (1 - Math.exp(-dt * 5)); if (Math.abs(t - this.shown) < 1) this.shown = t; const s = area(this.shown); if (this.big.textContent !== s) this.big.textContent = s; }
    if (this.newsT > 0 && (this.newsT -= dt) <= 0) this.newsBox.classList.remove('on');
  }
  news(s: string, secs = 7) { this.newsBox.lastChild!.textContent = s; this.newsBox.classList.add('on'); this.newsT = secs; }
  get newsShowing() { return this.newsT > 0; }
}
