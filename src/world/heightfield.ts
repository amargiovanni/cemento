import { clamp, lerp, LocalFrame, smooth } from '../geo';
import { loadTerrain } from '../data/tiles';

/** Quote dal dataset pubblico Terrarium: un mosaico fitto sul cantiere, uno rado sull'orizzonte. */
class Mosaic {
  data: Float32Array; n: number; x0: number; y0: number; size: number;
  constructor(readonly f: LocalFrame, readonly z: number, half: number) {
    const s = 2 ** z, [ax, ay] = f.localToMerc(-half, -half), [bx, by] = f.localToMerc(half, half);
    this.x0 = Math.floor(ax * s); this.y0 = Math.floor(ay * s);
    this.n = Math.max(Math.floor(bx * s) - this.x0, Math.floor(by * s) - this.y0) + 1;
    this.size = this.n * 256;
    this.data = new Float32Array(this.size ** 2);
  }
  async load(signal?: AbortSignal) {
    const cv = new OffscreenCanvas(256, 256), ctx = cv.getContext('2d', { willReadFrequently: true })!;
    const jobs = [];
    for (let j = 0; j < this.n; j++) for (let i = 0; i < this.n; i++)
      jobs.push(loadTerrain(this.z, this.x0 + i, this.y0 + j, signal).then((img) => {
        if (!img) return;
        ctx.drawImage(img, 0, 0); img.close();
        const d = ctx.getImageData(0, 0, 256, 256).data;
        for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
          const k = (y * 256 + x) * 4, h = d[k] * 256 + d[k + 1] + d[k + 2] / 256 - 32768;
          this.data[(j * 256 + y) * this.size + i * 256 + x] = clamp(h, 0, 9000);
        }
      }));
    await Promise.all(jobs);
  }
  at(x: number, z: number) {
    const [mx, my] = this.f.localToMerc(x, z), s = 2 ** this.z;
    const u = clamp((mx * s - this.x0) * 256 - 0.5, 0, this.size - 1.001), v = clamp((my * s - this.y0) * 256 - 0.5, 0, this.size - 1.001);
    const i = Math.floor(u), j = Math.floor(v), k = j * this.size + i, d = this.data, a = u - i, b = v - j;
    return lerp(lerp(d[k], d[k + 1], a), lerp(d[k + this.size], d[k + this.size + 1], a), b);
  }
}

export class HeightField {
  private near: Mosaic; private far: Mosaic;
  constructor(f: LocalFrame, readonly half: number, farHalf: number) {
    this.near = new Mosaic(f, 14, half * 1.15);
    this.far = new Mosaic(f, 11, farHalf);
  }
  load(signal?: AbortSignal) { return Promise.all([this.near.load(signal), this.far.load(signal)]); }
  at(x: number, z: number) {
    const e = Math.max(Math.abs(x), Math.abs(z)) / this.half;
    if (e >= 1.14) return this.far.at(x, z);
    const h = this.near.at(x, z);
    return e <= 1 ? h : lerp(h, this.far.at(x, z), smooth((e - 1) / 0.14));
  }
}
