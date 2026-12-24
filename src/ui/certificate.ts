import type { Stats } from '../world/world';
import { area, int, pct } from './dom';

export type CertData = { who: string; place: string; stats: Stats; grade: string; before: HTMLCanvasElement; after: HTMLCanvasElement };

export async function drawCertificate(d: CertData): Promise<HTMLCanvasElement> {
  await Promise.all(['700 80px "Barlow Condensed"', '600 30px "Barlow Condensed"', '400 26px Barlow', '500 26px Barlow'].map((f) => document.fonts.load(f).catch(() => null)));
  const W = 1600, H = 1131, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d')!;
  x.fillStyle = '#e4e1da'; x.fillRect(0, 0, W, H);
  for (let i = 0; i < 26000; i++) { x.fillStyle = `rgba(${Math.random() < 0.5 ? '0,0,0' : '255,255,255'},${Math.random() * 0.07})`; x.fillRect(Math.random() * W, Math.random() * H, 2, 2); }
  x.strokeStyle = '#1d1e20'; x.lineWidth = 5; x.strokeRect(38, 38, W - 76, H - 76); x.lineWidth = 1.5; x.strokeRect(50, 50, W - 100, H - 100);
  const text = (s: string, px: number, py: number, font: string, col = '#1d1e20', al: CanvasTextAlign = 'center', max?: number) => { x.font = font; x.fillStyle = col; x.textAlign = al; x.fillText(s, px, py, max); };
  text('Ufficio Tecnico del Grigio Perenne · Settore Verde Residuo, sezione Smaltimento', W / 2, 108, '500 24px Barlow', '#55534e');
  text('Certificato di Avvenuta Cementificazione', W / 2, 190, '700 84px "Barlow Condensed"', '#1d1e20', 'center', 1400);
  text('Vista la natura, e non avendola gradita, si certifica che', W / 2, 246, '400 27px Barlow', '#3b3a37');
  text(`Geom. ${d.who || 'Ignoto (ma bravissimo)'}`, W / 2, 316, '700 62px "Barlow Condensed"', '#a34a00', 'center', 1300);
  text(`ha cementificato a regola d’arte ${area(d.stats.m2)} nel territorio di ${d.place}`, W / 2, 366, '500 29px Barlow', '#1d1e20', 'center', 1400);
  // prima e dopo
  const iw = 700, ih = 394, y = 404;
  const pic = (im: HTMLCanvasElement, px: number, label: string) => {
    const r = Math.max(iw / im.width, ih / im.height), sw = iw / r, sh = ih / r; x.drawImage(im, (im.width - sw) / 2, (im.height - sh) / 2, sw, sh, px, y, iw, ih);
    x.strokeStyle = '#1d1e20'; x.lineWidth = 3; x.strokeRect(px, y, iw, ih); x.font = '600 26px "Barlow Condensed"'; const w = x.measureText(label).width + 28; x.fillStyle = '#1d1e20'; x.fillRect(px, y + ih - 42, w, 42); text(label, px + 14, y + ih - 12, '600 26px "Barlow Condensed"', '#f5b400', 'left');
  };
  pic(d.before, 90, 'Prima: disordine'); pic(d.after, W - 90 - iw, 'Dopo: progetto');
  const cols: [string, string][] = [[`${int(d.stats.m3)} m³`, 'di calcestruzzo'], [int(d.stats.trees), 'alberi risolti'], [int(d.stats.works), 'opere consegnate'], [int(d.stats.razed), 'edifici rimossi'], [pct(d.stats.nature), 'natura residua']];
  cols.forEach(([a, b], i) => { const px = 90 + ((W - 180) / cols.length) * (i + 0.5); text(a, px, 868, '700 50px "Barlow Condensed"', '#1d1e20', 'center', 260); text(b, px, 900, '400 23px Barlow', '#55534e'); });
  x.strokeStyle = '#1d1e20'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(90, 928); x.lineTo(W - 90, 928); x.stroke();
  text('Qualifica raggiunta', 90, 972, '400 23px Barlow', '#55534e', 'left'); text(d.grade, 90, 1018, '700 42px "Barlow Condensed"', '#1d1e20', 'left', 760);
  text(`${new Date().toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' })} · Documento privo di qualsiasi valore, come il prato che c’era prima.`, 90, 1056, '400 20px Barlow', '#55534e', 'left', 900);
  // firma: uno scarabocchio autorevole
  x.strokeStyle = '#1b2f7a'; x.lineWidth = 3.5; x.lineCap = 'round'; x.beginPath(); x.moveTo(1000, 1010); x.bezierCurveTo(1030, 930, 1060, 950, 1035, 1010); x.bezierCurveTo(1020, 1050, 1075, 985, 1090, 985); x.bezierCurveTo(1105, 985, 1080, 1020, 1105, 1010); x.bezierCurveTo(1140, 995, 1130, 975, 1150, 995); x.bezierCurveTo(1170, 1015, 1190, 970, 1205, 1000); x.bezierCurveTo(1220, 1020, 1260, 990, 1290, 1002); x.moveTo(1010, 1030); x.quadraticCurveTo(1150, 1012, 1280, 1026); x.stroke();
  text('Il Direttore dei Lavori', 1145, 1056, '400 20px Barlow', '#55534e');
  // timbro
  x.save(); x.translate(1428, 1000); x.scale(0.86, 0.86); x.rotate(-0.2); x.globalAlpha = 0.82; x.strokeStyle = x.fillStyle = '#b3240f'; x.lineWidth = 5; x.beginPath(); x.arc(0, 0, 84, 0, 7); x.stroke(); x.lineWidth = 2; x.beginPath(); x.arc(0, 0, 58, 0, 7); x.stroke();
  x.font = '600 19px "Barlow Condensed"'; x.textAlign = 'center'; const ring = 'UFFICIO TECNICO DEL GRIGIO · UFFICIO TECNICO DEL GRIGIO · '; for (let i = 0; i < ring.length; i++) { x.save(); x.rotate((i / ring.length) * Math.PI * 2); x.fillText(ring[i], 0, -65); x.restore(); }
  x.font = '700 32px "Barlow Condensed"'; x.fillText('COLLAUDATO', 0, 2, 108); x.font = '600 18px "Barlow Condensed"'; x.fillText('niente cresce più', 0, 25, 100); x.restore();
  return c;
}
