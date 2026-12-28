/**
 * RGBA to NV12 in BT.709 "limited range", the format ordinary video uses.
 * Left to itself, Safari writes full-range color, which some apps display wrongly.
 */
export function toNv12(rgba: Uint8ClampedArray, width: number, height: number, out: Uint8Array) {
  const chroma = width * height;
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const a = (y * width + x) * 4, c = a + width * 4;
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < 4; k++) {
        const i = (k < 2 ? a : c) + (k & 1) * 4;
        const R = rgba[i], G = rgba[i + 1], B = rgba[i + 2];
        out[i >> 2] = ((47 * R + 157 * G + 16 * B + 128) >> 8) + 16;
        r += R; g += G; b += B;
      }
      const o = chroma + (y >> 1) * width + x;
      out[o] = ((-26 * r - 86 * g + 112 * b + 512) >> 10) + 128;
      out[o + 1] = ((112 * r - 102 * g - 10 * b + 512) >> 10) + 128;
    }
  }
}
