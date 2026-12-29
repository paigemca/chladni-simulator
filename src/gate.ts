/**
 * Decides when music heard by the microphone starts and ends, so that a recording can
 * leave out the silence around it. Levels are RMS, where 1 is full scale.
 */
export class MusicGate {
  state: "waiting" | "playing" | "quiet" | "done" = "waiting";
  private age = 0;
  private held = 0;
  private floor = Infinity;
  private typical = 0;

  /** Sound this loud counts as music even if it was already playing. */
  private static readonly LOUD = 0.02;
  private static readonly FAINTEST = 0.006;
  /** Ignores the mouse click that started the wait. */
  private static readonly SETTLE = 0.5;
  /** Longer than a knock or a click. */
  private static readonly ONSET = 0.1;
  /** Silence kept at the end, and in pauses within the music. */
  static readonly TAIL = 1;
  /** Silence that ends the recording. */
  static readonly END = 5;

  /** `musical`: pitches are audible, which marks music too faint to tell by its level. */
  update(rms: number, dt: number, musical = false) {
    if (this.state === "done") return;
    if (this.state === "waiting") {
      this.age += dt;
      if (this.age < MusicGate.SETTLE) return;
      const loud = musical || rms > MusicGate.LOUD || rms > Math.max(MusicGate.FAINTEST, 3 * this.floor);
      this.held = loud ? this.held + dt : 0;
      // The room's own noise: follows quieter sound at once and louder sound slowly.
      if (!loud) this.floor = rms < this.floor ? rms : this.floor + (rms - this.floor) * Math.min(1, dt / 2);
      if (this.held >= MusicGate.ONSET) this.begin(rms);
      return;
    }
    this.typical += (rms - this.typical) * Math.min(1, dt / (rms > this.typical ? 0.5 : 10));
    const quiet = Math.max(0.004, 2 * this.floor, 0.04 * this.typical);
    if (musical || rms > (this.state === "quiet" ? 1.5 : 1) * quiet) {
      this.held = 0;
      this.state = "playing";
      return;
    }
    this.held += dt;
    if (this.held >= MusicGate.END) this.state = "done";
    else if (this.held >= MusicGate.TAIL) this.state = "quiet";
  }

  /** Starts now, without waiting for a sound. */
  begin(rms: number) {
    // If music was already playing, what sounded like the room may have been the music.
    this.floor = Math.min(this.floor, rms / 10);
    this.typical = rms;
    this.held = 0;
    this.state = "playing";
  }
}
