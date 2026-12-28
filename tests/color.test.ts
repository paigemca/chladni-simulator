import { expect, it } from "vitest";
import { toNv12 } from "../src/color";

it("converts to standard video color", () => {
  const convert = (r: number, g: number, b: number) => {
    const out = new Uint8Array(6);
    toNv12(new Uint8ClampedArray(Array(4).fill([r, g, b, 255]).flat()), 2, 2, out);
    return Array.from(out).slice(3);
  };
  expect(convert(255, 255, 255)).toEqual([235, 128, 128]);
  expect(convert(0, 0, 0)).toEqual([16, 128, 128]);
  const [y, u, v] = convert(255, 0, 0);
  expect([y, u, v].map((n, i) => Math.abs(n - [63, 102, 240][i]) <= 1)).toEqual([true, true, true]);
});
