/**
 * Eigenvalues (ascending) and eigenvectors of a dense symmetric matrix:
 * Householder reduction to tridiagonal form, then implicit QL.
 * Rows of `vectors` are the eigenvectors, which keeps the inner loops on contiguous memory.
 */
export function symmetricEigen(a: Float64Array[]): { values: Float64Array; vectors: Float64Array[] } {
  const n = a.length;
  const A = a.map((r) => Float64Array.from(r));
  const Q: Float64Array[] = Array.from({ length: n }, (_, i) => {
    const r = new Float64Array(n);
    r[i] = 1;
    return r;
  });
  const d = new Float64Array(n);
  const e = new Float64Array(n); // e[i] couples i and i+1
  const v = new Float64Array(n);
  const p = new Float64Array(n);

  for (let k = 0; k < n - 2; k++) {
    let norm = 0;
    for (let i = k + 1; i < n; i++) norm += A[k][i] * A[k][i];
    norm = Math.sqrt(norm);
    if (norm === 0) continue;
    const alpha = A[k][k + 1] > 0 ? -norm : norm;
    let vv = 0;
    for (let i = k + 1; i < n; i++) {
      v[i] = A[k][i] - (i === k + 1 ? alpha : 0);
      vv += v[i] * v[i];
    }
    if (vv === 0) continue;
    const beta = 2 / vv;
    let pv = 0;
    for (let i = k + 1; i < n; i++) {
      const row = A[i];
      let s = 0;
      for (let j = k + 1; j < n; j++) s += row[j] * v[j];
      p[i] = beta * s;
      pv += p[i] * v[i];
    }
    const h = (beta * pv) / 2;
    for (let i = k + 1; i < n; i++) p[i] -= h * v[i];
    for (let i = k + 1; i < n; i++) {
      const row = A[i], vi = v[i], pi = p[i];
      for (let j = k + 1; j < n; j++) row[j] -= vi * p[j] + pi * v[j];
    }
    A[k][k + 1] = A[k + 1][k] = alpha;
    for (let i = k + 2; i < n; i++) A[k][i] = A[i][k] = 0;
    // Q <- H Q, so that the rows of Q end up as the reduction's basis vectors.
    p.fill(0);
    for (let i = k + 1; i < n; i++) {
      const row = Q[i], vi = v[i];
      for (let j = 0; j < n; j++) p[j] += vi * row[j];
    }
    for (let i = k + 1; i < n; i++) {
      const row = Q[i], c = beta * v[i];
      for (let j = 0; j < n; j++) row[j] -= c * p[j];
    }
  }
  for (let i = 0; i < n; i++) {
    d[i] = A[i][i];
    if (i < n - 1) e[i] = A[i][i + 1];
  }

  for (let l = 0; l < n; l++) {
    for (let iter = 0; ; iter++) {
      let m = l;
      for (; m < n - 1; m++) {
        if (Math.abs(e[m]) <= Number.EPSILON * (Math.abs(d[m]) + Math.abs(d[m + 1]))) break;
      }
      if (m === l) break;
      if (iter > 80) throw new Error("Eigenvalue solver did not converge");
      let g = (d[l + 1] - d[l]) / (2 * e[l]);
      let r = Math.hypot(g, 1);
      g = d[m] - d[l] + e[l] / (g + (g >= 0 ? r : -r));
      let s = 1, c = 1, q = 0;
      let i = m - 1;
      for (; i >= l; i--) {
        const f = s * e[i], b = c * e[i];
        r = Math.hypot(f, g);
        e[i + 1] = r;
        if (r === 0) {
          d[i + 1] -= q;
          e[m] = 0;
          break;
        }
        s = f / r;
        c = g / r;
        g = d[i + 1] - q;
        r = (d[i] - g) * s + 2 * c * b;
        q = s * r;
        d[i + 1] = g + q;
        g = c * r - b;
        const lo = Q[i], hi = Q[i + 1];
        for (let k = 0; k < n; k++) {
          const t = hi[k];
          hi[k] = s * lo[k] + c * t;
          lo[k] = c * lo[k] - s * t;
        }
      }
      if (r === 0 && i >= l) continue;
      d[l] -= q;
      e[l] = g;
      e[m] = 0;
    }
  }
  const order = Array.from(d.keys()).sort((x, y) => d[x] - d[y]);
  return { values: Float64Array.from(order, (i) => d[i]), vectors: order.map((i) => Q[i]) };
}
