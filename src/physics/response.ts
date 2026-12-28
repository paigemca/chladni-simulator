import { EE, EO, HALF, MODE_COUNT, OE, OO, legendre, type Modes } from "./plate";

export interface Material { name: string; E: number; rho: number; nu: number }
export const MATERIALS: Record<string, Material> = {
  aluminum: { name: "Aluminum", E: 69e9, rho: 2700, nu: 0.33 },
  brass: { name: "Brass", E: 100e9, rho: 8500, nu: 0.34 },
  steel: { name: "Steel", E: 200e9, rho: 7850, nu: 0.3 },
  glass: { name: "Glass", E: 70e9, rho: 2500, nu: 0.22 },
};

export interface PlateSpec {
  material: Material;
  side: number; // m
  thickness: number; // m
  drive: [number, number]; // in plate units, -1..1
}

/** Field samples per axis. */
export const GRID = 192;
const QUARTER = GRID / 2;
/** Internal friction. Sets how sharp resonances are. */
const LOSS = 0.02;

/**
 * The plate's steady response when a shaker is screwed to it at one point.
 *
 * The shaker imposes the motion there, so the shape at frequency f is G(x, x₀; f) / G(x₀, x₀; f),
 * where G is the free plate's Green's function summed over its modes. Resonances therefore
 * sit where G(x₀, x₀) vanishes, not at the free plate's own frequencies.
 */
export class PlateResponse {
  readonly modeHz: Float64Array;
  /** Resonances of the driven plate, ascending. */
  readonly resonances: number[] = [];
  /** Above this the solved modes run out. */
  readonly maxHz: number;
  private readonly active: number[] = [];
  private readonly driveValue = new Float64Array(MODE_COUNT);
  private readonly basis: Float32Array[]; // [even, odd]: QUARTER rows of HALF values
  private readonly re = new Float64Array(MODE_COUNT);
  private readonly im = new Float64Array(MODE_COUNT);
  private readonly classCoef = Array.from({ length: 4 }, () => new Float64Array(HALF * HALF));
  private readonly quarter = Array.from({ length: 4 }, () => new Float32Array(QUARTER * QUARTER));
  private readonly half = new Float64Array(QUARTER * HALF);
  private readonly classes: number[];

  constructor(private readonly modes: Modes, readonly spec: PlateSpec) {
    const { E, rho, nu } = spec.material;
    const wave = Math.sqrt((E * spec.thickness ** 2) / (12 * (1 - nu * nu) * rho));
    const scale = (4 * wave) / (2 * Math.PI * spec.side ** 2);
    this.modeHz = modes.eigen.map((e) => Math.sqrt(e) * scale);
    this.maxHz = this.modeHz[MODE_COUNT - 1] * 0.75;

    const px = legendre(HALF * 2, spec.drive[0])[0], py = legendre(HALF * 2, spec.drive[1])[0];
    for (let m = 0; m < MODE_COUNT; m++) {
      const c = modes.cls[m], ox = c === OO || c === OE ? 1 : 0, oy = c === OO || c === EO ? 1 : 0;
      let v = 0;
      for (let i = 0; i < HALF; i++) for (let j = 0; j < HALF; j++) {
        v += modes.coef[(m * HALF + i) * HALF + j] * px[2 * i + ox] * py[2 * j + oy];
      }
      this.driveValue[m] = v;
      if (Math.abs(v) > 1e-5) this.active.push(m);
    }
    this.classes = [EE, OO, EO, OE].filter((c) => this.active.some((m) => modes.cls[m] === c));

    this.basis = [0, 1].map((odd) => {
      const t = new Float32Array(QUARTER * HALF);
      for (let q = 0; q < QUARTER; q++) {
        const p = legendre(HALF * 2, (q + 0.5) / QUARTER)[0];
        for (let i = 0; i < HALF; i++) t[q * HALF + i] = p[2 * i + odd];
      }
      return t;
    });
    this.findResonances();
  }

  private undampedDrive(f: number): number {
    let g = 0;
    for (const m of this.active) g += this.driveValue[m] ** 2 / (this.modeHz[m] ** 2 - f * f);
    return g;
  }

  private findResonances() {
    // Between consecutive poles (driven mode frequencies) the undamped G rises from -∞ to +∞.
    const poles = this.active.map((m) => this.modeHz[m]).filter((f) => f < this.maxHz);
    for (let i = 0; i + 1 < poles.length; i++) {
      let lo = poles[i], hi = poles[i + 1];
      if (hi - lo < 1e-3 * hi) continue;
      for (let k = 0; k < 50; k++) {
        const mid = (lo + hi) / 2;
        if (this.undampedDrive(mid) < 0) lo = mid; else hi = mid;
      }
      this.resonances.push((lo + hi) / 2);
    }
  }

  /** Adds amp·e^{iφ} times the response at f to the modal amplitudes. */
  add(f: number, ampRe: number, ampIm: number) {
    let gr = 0, gi = 0;
    const f2 = f * f;
    for (const m of this.active) {
      const w2 = this.modeHz[m] ** 2, a = w2 - f2, b = LOSS * w2, k = this.driveValue[m] ** 2 / (a * a + b * b);
      gr += k * a;
      gi -= k * b;
    }
    const n = gr * gr + gi * gi;
    const cr = (ampRe * gr + ampIm * gi) / n, ci = (ampIm * gr - ampRe * gi) / n;
    for (const m of this.active) {
      const w2 = this.modeHz[m] ** 2, a = w2 - f2, b = LOSS * w2, k = this.driveValue[m] / (a * a + b * b);
      this.re[m] += k * (a * cr + b * ci);
      this.im[m] += k * (a * ci - b * cr);
    }
  }

  clear() {
    this.re.fill(0);
    this.im.fill(0);
  }

  /** Mean square response over the plate for a unit drive at f. */
  gain(f: number): number {
    this.clear();
    this.add(f, 1, 0);
    let s = 0;
    for (const m of this.active) s += this.re[m] ** 2 + this.im[m] ** 2;
    return s / 4;
  }

  /** Adds |W|² of the current modal amplitudes to a GRID×GRID array (rows run along y). */
  accumulate(out: Float32Array) {
    this.accumulatePart(this.re, out);
    this.accumulatePart(this.im, out);
  }

  private accumulatePart(amp: Float64Array, out: Float32Array) {
    const { cls, coef } = this.modes, H2 = HALF * HALF;
    for (const c of this.classes) this.classCoef[c].fill(0);
    for (const m of this.active) {
      const a = amp[m], t = this.classCoef[cls[m]], o = m * H2;
      for (let q = 0; q < H2; q++) t[q] += a * coef[o + q];
    }
    for (const c of this.classes) {
      const bx = this.basis[c === OO || c === OE ? 1 : 0], by = this.basis[c === OO || c === EO ? 1 : 0];
      const t = this.classCoef[c], half = this.half, w = this.quarter[c];
      for (let y = 0; y < QUARTER; y++) for (let i = 0; i < HALF; i++) {
        let s = 0;
        for (let j = 0; j < HALF; j++) s += t[i * HALF + j] * by[y * HALF + j];
        half[y * HALF + i] = s;
      }
      for (let y = 0; y < QUARTER; y++) for (let x = 0; x < QUARTER; x++) {
        let s = 0;
        for (let i = 0; i < HALF; i++) s += half[y * HALF + i] * bx[x * HALF + i];
        w[y * QUARTER + x] = s;
      }
    }
    const [ee, oo, eo, oe] = this.quarter;
    for (let y = 0; y < QUARTER; y++) for (let x = 0; x < QUARTER; x++) {
      const q = y * QUARTER + x, a = ee[q], b = oo[q], c = eo[q], d = oe[q];
      const up = (QUARTER + y) * GRID, dn = (QUARTER - 1 - y) * GRID, r = QUARTER + x, l = QUARTER - 1 - x;
      out[up + r] += (a + b + c + d) ** 2;
      out[up + l] += (a - b + c - d) ** 2;
      out[dn + r] += (a - b - c + d) ** 2;
      out[dn + l] += (a + b - c - d) ** 2;
    }
  }
}
