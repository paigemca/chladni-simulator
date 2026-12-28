import { beforeAll, describe, expect, it } from "vitest";
import { Excitation } from "../src/excitation";
import { solveModes } from "../src/physics/plate";
import { MATERIALS, PlateResponse } from "../src/physics/response";
import { videoSettings } from "../src/recorder";
import { DEFAULTS, clean, platePlacement } from "../src/settings";

const BIN = 44100 / 8192;
/** Spectrum with a narrow bump at each frequency. */
const spectrum = (...tones: [number, number][]) => Float32Array.from({ length: 4096 }, (_, k) =>
  tones.reduce((s, [hz, p]) => s + p * Math.exp(-((k - hz / BIN) ** 2)), 1e-12));
const mean = (f: Float32Array) => f.reduce((a, b) => a + b, 0) / f.length;

describe("excitation", () => {
  let plate: PlateResponse;
  beforeAll(() => {
    plate = new PlateResponse(solveModes(0.33), {
      material: MATERIALS.aluminum, side: 0.45, thickness: 0.001, drive: [0, 0],
    });
  });

  it("finds pitches between spectrum bins", () => {
    const x = new Excitation(plate, BIN);
    const hz = x.findPeaks(spectrum([441.3, 1])).map((p) => p.hz);
    expect(hz).toHaveLength(1);
    expect(hz[0]).toBeCloseTo(441.3, 0);
  });

  it("follows at most three pitches in clear mode", () => {
    const x = new Excitation(plate, BIN);
    x.music(spectrum([300, 1], [420, 1], [610, 1], [800, 1], [1000, 1]), 0.1, "clear", 0.03);
    expect(x.heard.length).toBeGreaterThan(0);
    expect(x.heard.length).toBeLessThanOrEqual(3);
  });

  it("keeps clear figures at a steady strength, whatever the volume", () => {
    const run = (p: number) => {
      const x = new Excitation(plate, BIN);
      for (let i = 0; i < 40; i++) x.music(spectrum([500, p]), Math.sqrt(p) * 0.3, "clear", 0.03);
      return mean(x.field);
    };
    expect(run(1)).toBeCloseTo(1, 1);
    expect(run(0.01)).toBeCloseTo(run(1), 1);
  });

  it("holds realistic shaking near the reference level for steady sound", () => {
    const x = new Excitation(plate, BIN);
    let total = 0;
    for (let i = 0; i < 80; i++) {
      x.music(spectrum([300, 1], [700, 1]), 0.1, "realistic", 0.1);
      if (i >= 40) total += mean(x.field) / 40;
    }
    expect(total).toBeGreaterThan(0.6);
    expect(total).toBeLessThan(1.1);
  }, 30_000); // slow in the test runner, though not in the built site

  it("lets the sand rest in silence", () => {
    const x = new Excitation(plate, BIN);
    for (const mode of ["clear", "realistic"] as const) {
      x.music(spectrum([500, 1]), 0.1, mode, 0.1);
      for (let i = 0; i < 30; i++) x.music(new Float32Array(4096), 0, mode, 0.1);
      expect(mean(x.field)).toBeLessThan(1e-3);
    }
  });
});

describe("saved image", () => {
  it("centers a square plate in any shape", () => {
    const at = (imageWidth: number, imageHeight: number, margin = 0) =>
      platePlacement({ ...DEFAULTS, imageWidth, imageHeight, margin });
    expect(at(2400, 3000)).toEqual({ side: 2400, x: 0, y: 300 });
    expect(at(3000, 2000, 10)).toEqual({ side: 1600, x: 700, y: 200 });
  });
});

describe("video size", () => {
  it("keeps the shape, within 1920 px and with even sides", () => {
    const at = (imageWidth: number, imageHeight: number) => {
      const v = videoSettings({ ...DEFAULTS, imageWidth, imageHeight });
      return [v.imageWidth, v.imageHeight];
    };
    expect(at(2400, 3000)).toEqual([1536, 1920]);
    expect(at(3840, 2160)).toEqual([1920, 1080]);
    expect(at(701, 501)).toEqual([702, 502]);
  });
});

describe("settings from a link", () => {
  it("rejects unknown values and clamps numbers", () => {
    expect(clean({ mode: "x", sand: "red;}", material: "constructor", grains: "", side: "NaN" })).toEqual(DEFAULTS);
    expect(clean({ grains: "9999", side: "1" })).toMatchObject({ grains: 400, side: 10 });
  });
});
