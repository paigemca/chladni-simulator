import { describe, expect, it } from "vitest";
import { MicLevel } from "../src/miclevel";

const BIN = 48000 / 8192, DT = 0.03;
let seed = 1;
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

/** Room noise, falling off with pitch, plus one tone. */
const spectrum = (hz: number, tone: number, noise: number) => Float32Array.from({ length: 4096 }, (_, k) =>
  noise * -Math.log(random()) / Math.max(k, 5) ** 1.4 + tone * Math.exp(-((k - hz / BIN) ** 2)));
const melody = (i: number) => [262, 330, 392, 523][Math.floor(i / 12) % 4];

describe("microphone level", () => {
  it("brings loud and faint music to the same loudness", () => {
    for (const rms of [0.1, 0.003, 0.0003]) {
      const m = new MicLevel();
      let out = 0;
      for (let i = 0; i < 200; i++) out = m.update(spectrum(melody(i), rms ** 2, rms ** 2 / 100), rms, BIN, DT).rms;
      expect(m.musical).toBe(true);
      expect(out).toBeCloseTo(0.05, 3);
    }
  });
  it("doesn't take room noise or a steady hum for music", () => {
    for (const hum of [0, 1e-6]) {
      const m = new MicLevel();
      let musical = 0;
      for (let i = 0; i < 1000; i++) {
        expect(m.update(spectrum(240, hum, 1e-8), 0.0005, BIN, DT).rms).toBe(0);
        if (m.musical) musical++;
      }
      expect(musical).toBe(0);
    }
  });
  it("keeps going after a knock and through a quieter passage", () => {
    const m = new MicLevel();
    let quietest = Infinity;
    for (let i = 0; i < 600; i++) {
      const knock = i >= 200 && i < 206, rms = knock ? 0.5 : i < 400 ? 0.02 : 0.002;
      const out = m.update(spectrum(melody(i), rms ** 2, rms ** 2 / 100), rms, BIN, DT).rms;
      if (i > 20) quietest = Math.min(quietest, out);
      if (i === 230 || i === 599) expect(out).toBeGreaterThan(0.04);
    }
    expect(quietest).toBeGreaterThan(0.012);
  });
  it("caps a knock that lingers in the spectrum after the sound is quiet again", () => {
    const m = new MicLevel();
    for (let i = 0; i < 100; i++) m.update(spectrum(melody(i), 1e-6, 1e-8), 0.003, BIN, DT);
    const { power } = m.update(spectrum(180, 0.05, 1e-8), 0.003, BIN, DT);
    expect(power.reduce((a, b) => a + b, 0)).toBeLessThan(0.001);
  });
  it("doesn't amplify the room once the music ends", () => {
    const m = new MicLevel();
    for (let i = 0; i < 200; i++) m.update(spectrum(melody(i), 4e-4, 4e-6), 0.02, BIN, DT);
    let out = 0;
    for (let i = 0; i < 400; i++) out = m.update(spectrum(0, 0, 1e-6), 0.002, BIN, DT).rms;
    expect(out).toBeLessThan(0.01);
  });
});
