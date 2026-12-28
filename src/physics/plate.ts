import { symmetricEigen } from "./eigen";

/**
 * Vibration modes of a thin square plate with four free edges (Kirchhoff-Love theory),
 * found with the Ritz method in a basis of orthonormal Legendre polynomials on [-1, 1]².
 * Free edges are the natural boundary condition of the energy, so nothing is imposed.
 */

/** Even (or odd) polynomials per axis: 20 of each means degree up to 39. */
export const HALF = 20;
export const MODE_COUNT = 400;
/** Symmetry of a mode in x and y. The plate's symmetry lets each class be solved alone. */
export const EE = 0, OO = 1, EO = 2, OE = 3;

export interface Modes {
  nu: number;
  /** ω² for a plate with half-side 1 and D/ρh = 1. The first three (rigid motion) are 0. */
  eigen: Float64Array;
  cls: Uint8Array;
  /** MODE_COUNT blocks of HALF×HALF coefficients, indexed [x polynomial][y polynomial]. */
  coef: Float32Array;
}

/** Orthonormal Legendre polynomials and their first two derivatives at x. */
export function legendre(count: number, x: number): [Float64Array, Float64Array, Float64Array] {
  const p = new Float64Array(count), d = new Float64Array(count), s = new Float64Array(count);
  p[0] = 1;
  if (count > 1) { p[1] = x; d[1] = 1; }
  for (let n = 1; n < count - 1; n++) {
    p[n + 1] = ((2 * n + 1) * x * p[n] - n * p[n - 1]) / (n + 1);
    d[n + 1] = d[n - 1] + (2 * n + 1) * p[n];
    s[n + 1] = s[n - 1] + (2 * n + 1) * d[n];
  }
  for (let n = 0; n < count; n++) {
    const k = Math.sqrt((2 * n + 1) / 2);
    p[n] *= k; d[n] *= k; s[n] *= k;
  }
  return [p, d, s];
}

function gaussLegendre(n: number): { x: number; w: number }[] {
  return Array.from({ length: n }, (_, i) => {
    let x = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5));
    let dp = 1;
    for (let it = 0; it < 50; it++) {
      let a = 1, b = x;
      for (let k = 2; k <= n; k++) [a, b] = [b, ((2 * k - 1) * x * b - (k - 1) * a) / k];
      dp = (n * (x * b - a)) / (x * x - 1);
      const step = b / dp;
      x -= step;
      if (Math.abs(step) < 1e-15) break;
    }
    return { x, w: 2 / ((1 - x * x) * dp * dp) };
  });
}

export function solveModes(nu: number): Modes {
  const N = HALF * 2;
  const mat = () => Array.from({ length: N }, () => new Float64Array(N));
  const S = mat(), B = mat(), C = mat(); // ∫p'p', ∫p''p'', ∫p''p
  for (const { x, w } of gaussLegendre(N + 4)) {
    const [p, d, s] = legendre(N, x);
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      S[i][j] += w * d[i] * d[j];
      B[i][j] += w * s[i] * s[j];
      C[i][j] += w * s[i] * p[j];
    }
  }
  const stiffness = (i: number, j: number, k: number, l: number) =>
    (j === l ? B[i][k] : 0) + (i === k ? B[j][l] : 0) +
    nu * (C[i][k] * C[l][j] + C[k][i] * C[j][l]) + 2 * (1 - nu) * S[i][k] * S[j][l];

  const found: { e: number; cls: number; c: Float32Array }[] = [];

  // Even-even and odd-odd modes split again by symmetry about the diagonal.
  for (const cls of [EE, OO]) for (const sign of [1, -1]) {
    const o = cls === EE ? 0 : 1;
    const basis: [number, number][] = [];
    for (let i = 0; i < HALF; i++) for (let j = sign > 0 ? i : i + 1; j < HALF; j++) basis.push([i, j]);
    const scale = ([i, j]: [number, number]) => (i === j ? Math.SQRT1_2 : 1);
    const K = basis.map((a) => Float64Array.from(basis, (b) => {
      const [i, j] = a, [k, l] = b;
      return scale(a) * scale(b) * (
        stiffness(2 * i + o, 2 * j + o, 2 * k + o, 2 * l + o) +
        sign * stiffness(2 * i + o, 2 * j + o, 2 * l + o, 2 * k + o));
    }));
    const { values, vectors } = symmetricEigen(K);
    vectors.forEach((v, m) => {
      const c = new Float32Array(HALF * HALF);
      basis.forEach(([i, j], q) => {
        if (i === j) c[i * HALF + i] = v[q];
        else {
          c[i * HALF + j] = v[q] * Math.SQRT1_2;
          c[j * HALF + i] = sign * v[q] * Math.SQRT1_2;
        }
      });
      found.push({ e: values[m], cls, c });
    });
  }

  // Even-odd modes; the odd-even ones are the same shapes turned by 90°.
  const idx = Array.from({ length: HALF * HALF }, (_, q) => [2 * Math.floor(q / HALF), 2 * (q % HALF) + 1]);
  const { values, vectors } = symmetricEigen(
    idx.map(([i, j]) => Float64Array.from(idx, ([k, l]) => stiffness(i, j, k, l))));
  vectors.forEach((v, m) => {
    const t = new Float32Array(HALF * HALF);
    for (let i = 0; i < HALF; i++) for (let j = 0; j < HALF; j++) t[j * HALF + i] = v[i * HALF + j];
    found.push({ e: values[m], cls: EO, c: Float32Array.from(v) }, { e: values[m], cls: OE, c: t });
  });

  found.sort((a, b) => a.e - b.e);
  const eigen = new Float64Array(MODE_COUNT), cls = new Uint8Array(MODE_COUNT);
  const coef = new Float32Array(MODE_COUNT * HALF * HALF);
  for (let m = 0; m < MODE_COUNT; m++) {
    eigen[m] = m < 3 ? 0 : found[m].e;
    cls[m] = found[m].cls;
    coef.set(found[m].c, m * HALF * HALF);
  }
  return { nu, eigen, cls, coef };
}
