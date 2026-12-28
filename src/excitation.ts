import { GRID, type PlateResponse } from "./physics/response";

export type Mode = "clear" | "realistic";
export interface Partial { hz: number; power: number }

const PEAKS = 3;
const PEAK_RANGE = 0.1; // 10 dB below the strongest
const SNAPSHOTS = 6;
const MAX_BINS = 240;
const SILENCE = 0.0008; // about -62 dBFS

/**
 * Turns sound into how hard each point of the plate shakes.
 *
 * Clear: the few peaks the plate answers most strongly, each forming its own figure,
 * rescaled every update so a figure stays readable through quiet and loud passages.
 *
 * Realistic: every frequency at once. Unrelated frequencies add in mean square; that sum is
 * estimated from snapshots with random phases, which average to it exactly. Strength follows
 * the music, against a slowly adapting overall level.
 */
export class Excitation {
  /** Mean square shaking, scaled so that 1 is typical. */
  readonly field = new Float32Array(GRID * GRID);
  /** Frequencies shaping the figure at the moment. */
  heard: number[] = [];
  private readonly next = new Float32Array(GRID * GRID);
  private gains = new Float32Array(0);
  private level = 0;
  private loudest = 0;

  constructor(private plate: PlateResponse, private binHz: number) {
    this.setPlate(plate, binHz);
  }

  setPlate(plate: PlateResponse, binHz: number) {
    this.plate = plate;
    this.binHz = binHz;
    this.gains = new Float32Array(Math.floor(plate.maxHz / binHz) + 1);
    for (let k = 1; k < this.gains.length; k++) this.gains[k] = plate.gain(k * binHz);
    this.resetLevels();
  }

  resetLevels() {
    this.level = 0;
    this.loudest = 0;
  }

  /** A pure tone, whose frequency is known exactly. */
  tone(hz: number, dt: number) {
    this.next.fill(0);
    this.heard = [hz];
    this.addPartial({ hz, power: 1 });
    this.blend(1, this.mean(), dt, 0.06);
  }

  still(dt: number) {
    this.heard = [];
    this.next.fill(0);
    this.blend(0, 1, dt, 0.06);
  }

  music(power: Float32Array, rms: number, mode: Mode, dt: number) {
    this.loudest = Math.max(rms, this.loudest * Math.exp(-dt / 12), 0.004);
    if (rms < SILENCE) return this.still(dt);
    this.next.fill(0);
    if (mode === "clear") {
      const peaks = this.findPeaks(power);
      this.heard = peaks.map((p) => p.hz);
      if (!peaks.length) return this.still(dt);
      for (const p of peaks) this.addPartial(p);
      this.blend(Math.sqrt(rms / this.loudest), this.mean(), dt, 0.12);
    } else {
      this.heard = [];
      this.addSpectrum(power);
      const now = this.mean();
      this.level = Math.max(this.level * Math.exp(-dt / 8), this.level + (now - this.level) * Math.min(1, dt / 0.8));
      this.blend(1, this.level || now, dt, 0.18);
    }
  }

  findPeaks(power: Float32Array): Partial[] {
    // Below the first resonance the plate just rides up and down, so no figure can form there.
    const first = Math.max(3, Math.ceil((0.75 * (this.plate.resonances[0] ?? 0)) / this.binHz));
    const last = Math.min(this.gains.length, power.length) - 3;
    const score = (k: number) => power[k] * this.gains[k];
    const peaks: Partial[] = [];
    for (let k = first; k <= last; k++) {
      const p = power[k];
      if (!(p > power[k - 1] && p >= power[k + 1] && p > power[k - 2] && p > power[k + 2])) continue;
      // Parabola through the log spectrum: finds the pitch between bins.
      const a = Math.log(power[k - 1]), b = Math.log(p), c = Math.log(power[k + 1]);
      const shift = (0.5 * (a - c)) / (a - 2 * b + c);
      peaks.push({ hz: (k + (Number.isFinite(shift) ? shift : 0)) * this.binHz, power: score(k) });
    }
    peaks.sort((x, y) => y.power - x.power);
    return peaks.slice(0, PEAKS)
      .filter((p) => p.power >= PEAK_RANGE * peaks[0].power)
      // Runners-up count for less than their share, so the leading figure stays legible.
      .map((p) => ({ hz: p.hz, power: (p.power / this.plate.gain(p.hz)) * (p.power / peaks[0].power) }));
  }

  private addPartial(p: Partial) {
    this.plate.clear();
    this.plate.add(p.hz, Math.sqrt(p.power), 0);
    this.plate.accumulate(this.next);
  }

  private addSpectrum(power: Float32Array) {
    const last = Math.min(this.gains.length, power.length);
    let bins: { k: number; s: number }[] = [];
    let top = 0;
    for (let k = 3; k < last; k++) top = Math.max(top, power[k] * this.gains[k]);
    for (let k = 3; k < last; k++) {
      const s = power[k] * this.gains[k];
      if (s > top * 1e-5) bins.push({ k, s });
    }
    if (bins.length > MAX_BINS) bins = bins.sort((a, b) => b.s - a.s).slice(0, MAX_BINS);
    for (let n = 0; n < SNAPSHOTS; n++) {
      this.plate.clear();
      for (const { k } of bins) {
        const a = Math.sqrt(power[k] / SNAPSHOTS), phase = Math.random() * 2 * Math.PI;
        this.plate.add(k * this.binHz, a * Math.cos(phase), a * Math.sin(phase));
      }
      this.plate.accumulate(this.next);
    }
  }

  private mean() {
    let s = 0;
    for (const v of this.next) s += v;
    return s / this.next.length || 1;
  }

  private blend(gain: number, reference: number, dt: number, seconds: number) {
    const k = 1 - Math.exp(-dt / seconds), g = (gain * gain) / reference;
    for (let i = 0; i < this.field.length; i++) this.field[i] += k * (this.next[i] * g - this.field[i]);
  }
}
