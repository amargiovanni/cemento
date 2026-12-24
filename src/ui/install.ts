import { h } from './dom';
import { icon } from './hud';

type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> };
export type Platform = 'ios-safari' | 'ios-altro' | 'android' | 'mac-safari' | 'firefox' | 'computer';

export function detect(ua: string, touchPoints = 0): Platform {
  // iPadOS si presenta come un Mac, ma ha lo schermo touch
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
  if (ios) return /CriOS|FxiOS|EdgiOS|OPiOS|GSA|FBAN|FBAV|Instagram|WhatsApp/.test(ua) ? 'ios-altro' : 'ios-safari';
  if (/Android/.test(ua)) return 'android';
  if (/Firefox/.test(ua)) return 'firefox';
  if (/Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua)) return 'mac-safari';
  return 'computer';
}
const SHARE = 'M12 15V3M8 7l4-4 4 4M6 11H5v10h14V11h-1', PLUS = 'M4 4h16v16H4zM12 8v8M8 12h8', DOTS = 'M12 5h.01M12 12h.01M12 19h.01', OK = 'M5 13l4 4L19 7', DOWN = 'M12 3v11M8 10l4 4 4-4M4 20h16';
export const STEPS: Record<Platform, [string, string][]> = {
  'ios-safari': [[SHARE, 'Tocca Condividi nella barra di Safari (se non lo vedi, è dentro il menu ···)'], [PLUS, 'Scorri e scegli «Aggiungi alla schermata Home»'], [OK, 'Conferma con «Aggiungi»']],
  'ios-altro': [[SHARE, 'Tocca Condividi. Se manca, apri questa pagina in Safari'], [PLUS, 'Scegli «Aggiungi alla schermata Home»'], [OK, 'Conferma con «Aggiungi»']],
  android: [[DOTS, 'Apri il menu del browser, in alto a destra'], [PLUS, 'Scegli «Aggiungi a schermata Home» o «Installa app»'], [OK, 'Conferma con «Installa»']],
  'mac-safari': [[SHARE, 'Dal menu File di Safari, scegli «Aggiungi al Dock»'], [OK, 'Conferma con «Aggiungi»']],
  firefox: [[DOWN, 'Firefox per computer non sempre installa i siti come app: apri Cemento in Chrome o Edge'], [OK, 'Poi premi l’icona di installazione nella barra dell’indirizzo']],
  computer: [[DOWN, 'Premi l’icona di installazione a destra nella barra dell’indirizzo'], [OK, 'Conferma con «Installa»']],
};

/** Invito a installare: aperto alla prima visita, poi ridotto a un link nella schermata iniziale. */
export function installPanel(phone: boolean) {
  const KEY = 'cemento-app', installed = () => matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches || (navigator as { standalone?: boolean }).standalone === true;
  const store = { get: () => { try { return localStorage.getItem(KEY); } catch { return null; } }, set: () => { try { localStorage.setItem(KEY, 'vista'); } catch { /* pazienza */ } } };
  let ready: InstallEvent | null = null, open = !store.get(), paused = false;
  const os = detect(navigator.userAgent, navigator.maxTouchPoints), list = h('ol');
  const act = h('button', { class: 'btn go', hidden: true }, 'Installa'), later = h('button', { class: 'btn flat' }, 'Gioca dal browser');
  const link = h('button', { class: 'applink' }, icon(DOWN), phone ? 'Aggiungi alla schermata Home' : 'Installa come app');
  const card = h('aside', { class: 'slab install', 'aria-label': 'Installa Cemento come app' }, h('h2', {}, phone ? 'Mettilo nella schermata Home' : 'Usalo come una vera app'),
    h('p', {}, 'Schermo intero, icona col caschetto, niente barra del browser. Fallo prima di iniziare: i cantieri si salvano dove giochi.'), list, h('div', { class: 'acts' }, act, later));
  const render = () => {
    const gone = installed(); card.hidden = gone || paused || !open; link.hidden = gone || open; act.hidden = !ready; list.hidden = !!ready;
    document.documentElement.classList.toggle('installing', !card.hidden);
  };
  list.append(...STEPS[os].map(([d, t]) => h('li', {}, icon(d), h('span', {}, t))));
  const close = () => { open = false; store.set(); render(); };
  later.addEventListener('click', close); link.addEventListener('click', () => { open = true; render(); });
  act.addEventListener('click', async () => { const e = ready; ready = null; if (!e) return; await e.prompt(); const c = await e.userChoice; if (c.outcome === 'accepted') close(); else render(); });
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); ready = e as InstallEvent; render(); });
  addEventListener('appinstalled', close);
  render();
  return { card, link, /** Il giocatore ha già scelto un punto: l'invito si fa da parte, ma tornerà. */
    yield() { open = false; render(); }, pause(p: boolean) { paused = p; render(); } };
}
