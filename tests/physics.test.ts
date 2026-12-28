import { beforeAll, describe, expect, it } from "vitest";
import { MODE_COUNT, solveModes, type Modes } from "../src/physics/plate";
import { GRID, MATERIALS, PlateResponse } from "../src/physics/response";

const lab = { material: MATERIALS.aluminum, side: 0.24, thickness: 0.001, drive: [0, 0] as [number, number] };
const mean = (f: Float32Array) => f.reduce((a, b) => a + b, 0) / f.length;
const field = (p: PlateResponse, f: number) => {
  const out = new Float32Array(GRID * GRID);
  p.clear();
  p.add(f, 1, 0);
  p.accumulate(out);
  return out;
};

describe("free plate modes", () => {
  it("match the reference frequency parameters for ν = 0.3", () => {
    const m = solveModes(0.3);
    const lambda = Array.from(m.eigen.slice(3, 9), (e) => Math.sqrt(e) * 4);
    [13.468, 19.596, 24.27, 34.801, 34.801, 61.093].forEach((v, i) => expect(lambda[i]).toBeCloseTo(v, 2));
    expect(Math.sqrt(m.eigen[100]) * 4).toBeCloseTo(1050.51, 1);
  });
});

describe("driven plate", () => {
  let modes: Modes, plate: PlateResponse;
  beforeAll(() => {
    modes = solveModes(0.33);
    plate = new PlateResponse(modes, lab);
  });

  it("has 400 modes with unit norm", () => {
    for (const m of [0, 50, MODE_COUNT - 1]) {
      const c = modes.coef.slice(m * 400, (m + 1) * 400);
      expect(c.reduce((a, b) => a + b * b, 0)).toBeCloseTo(1, 4);
    }
  });

  // Nguyen, Li & Ji, arXiv:2008.01693, fig. 12: an independent simulation of the
  // center-screwed plate measured by Tuan et al.
  it.each([609.7, 995.0, 3443.9])("resonates within 3%% of the published %d Hz", (hz) => {
    const miss = Math.min(...plate.resonances.map((r) => Math.abs(r / hz - 1)));
    expect(miss).toBeLessThan(0.03);
  });

  it("is symmetric when driven at the center", () => {
    const w = field(plate, 3443.9), at = (x: number, y: number) => w[y * GRID + x], e = GRID - 1;
    for (const [x, y] of [[10, 40], [77, 3], [60, 90]]) {
      const v = at(x, y), tol = 1e-3 * mean(w);
      for (const o of [at(e - x, y), at(x, e - y), at(y, x)]) expect(Math.abs(o - v)).toBeLessThan(tol);
    }
  });

  it("moves with the shaker at the drive point", () => {
    const off = new PlateResponse(modes, { ...lab, drive: [0.5 + 0.5 / 96, 0.25 + 0.5 / 96] });
    const w = field(off, 1500);
    expect(w[(96 + 24) * GRID + 96 + 48]).toBeCloseTo(1, 2);
  });

  it("agrees with its own mean-square gain", () => {
    expect(mean(field(plate, 2500)) / plate.gain(2500)).toBeCloseTo(1, 1);
  });

  it("moves as one piece at very low frequency", () => {
    const w = field(plate, 5);
    expect(Math.min(...w)).toBeGreaterThan(0.95);
  });
});
