/** Spectrum and loudness, as `Excitation` takes them. */
export interface Heard { power: Float32Array; rms: number }

const BLOCK = 32;
const LOW_HZ = 100;
const HIGH_HZ = 5000;
/** How far a pitch stands above the noise around it. Noise alone almost never gets there. */
const PROMINENCE = 30;
/** A pitch this close to its own recent average (as a power ratio) is a hum, not music. */
const STEADY = Math.log(2);
const HUM_SECONDS = 2;
/** Pitches must be heard this long to count, and still count this long after they fade. */
const ONSET = 0.12;
const HOLD = 1.5;
/** Longest gap between pitches that still counts as hearing them. */
const GAP = 0.2;

/** Without pitches, sound under this is taken for the room. About -62 dBFS. */
const ROOM = 0.0008;
const FAINTEST = 0.00003;
const TARGET = 0.05;
/** How fast the expected loudness follows the sound. Slow enough that a knock hardly counts. */
const DB_PER_SECOND = 6;
const QUIETEST = 0.25;
const LOUDEST = 1.5;
/** Sum of an analyser spectrum over the mean square of its sound, for its Blackman window. */
const WINDOW_POWER = 0.152;

/**
 * Evens out what a microphone hears. Its loudness depends on the speaker, the distance and the
 * microphone, so no fixed level separates music from silence. Music is recognized by its
 * changing pitches instead, and brought to a standard loudness.
 */
export class MicLevel {
  /** Music is audible, however faint. */
  musical = false;
  private level = 0;
  private evidence = 0;
  private sinceMusic = Infinity;
  private usual = new Float32Array(0);
  private out = new Float32Array(0);
  private readonly block = new Float32Array(BLOCK);

  update(power: Float32Array, rms: number, binHz: number, dt: number): Heard {
    if (this.out.length !== power.length) this.out = new Float32Array(power.length);
    const pitched = this.findPitch(power, binHz, dt) && rms > FAINTEST;
    this.evidence = Math.min(ONSET, Math.max(0, this.evidence + (pitched ? dt : -dt)));
    this.sinceMusic = pitched && this.evidence >= ONSET - 1e-9 ? 0 : this.sinceMusic + dt;
    this.musical = this.sinceMusic < HOLD;
    if (rms <= FAINTEST || (!this.musical && rms < ROOM)) return { power, rms: 0 };

    const step = 10 ** ((DB_PER_SECOND * dt) / 20);
    if (!this.level) this.level = rms;
    // Only music lowers the expected loudness, so the room isn't amplified once a song ends.
    else this.level = Math.min(this.level * step, Math.max(rms, this.sinceMusic < GAP ? this.level / step : this.level));

    const relative = Math.min(LOUDEST, Math.max(this.musical ? QUIETEST : 0, rms / this.level));
    // The spectrum looks further back than `rms` does, so it can still hold a knock that is over.
    let total = 0;
    for (const p of power) total += p;
    const most = (WINDOW_POWER * (LOUDEST * TARGET) ** 2) / total;
    const gain = Math.min(((relative * TARGET) / rms) ** 2, most);
    for (let k = 0; k < power.length; k++) this.out[k] = power[k] * gain;
    return { power: this.out, rms: relative * TARGET };
  }

  /** Whether any pitch stands out from the noise and isn't a steady hum. */
  private findPitch(power: Float32Array, binHz: number, dt: number): boolean {
    const first = Math.ceil(LOW_HZ / binHz), last = Math.min(power.length, Math.floor(HIGH_HZ / binHz));
    const fresh = this.usual.length !== power.length;
    if (fresh) this.usual = new Float32Array(power.length);
    const follow = 1 - Math.exp(-dt / HUM_SECONDS);
    let found = false;
    for (let start = first; start + BLOCK <= last; start += BLOCK) {
      // Room noise falls off with pitch; k^1.5 roughly levels it within a block.
      for (let i = 0; i < BLOCK; i++) this.block[i] = power[start + i] * (start + i) ** 1.5;
      const noise = this.block.sort()[BLOCK / 2];
      for (let k = start; k < start + BLOCK; k++) {
        const now = Math.log(power[k] + 1e-20);
        if (fresh) this.usual[k] = now;
        if (power[k] * k ** 1.5 > PROMINENCE * noise && Math.abs(now - this.usual[k]) > STEADY) found = true;
        this.usual[k] += follow * (now - this.usual[k]);
      }
    }
    return found;
  }
}
