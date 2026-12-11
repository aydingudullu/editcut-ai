/**
 * L1-optimal camera path (Grundmann, Kwatra & Essa, "Auto-Directed Video
 * Stabilization with Robust L1 Optimal Camera Paths", CVPR 2011), adapted to
 * reframing one axis of a crop window.
 *
 * For a subject trajectory s[t] we look for a camera centre p[t] that solves
 *
 *   minimise   w1·Σ|Δp| + w2·Σ|Δ²p| + w3·Σ|Δ³p| + wc·Σ|p − s|
 *   subject to s[t] − slack[t] ≤ p[t] ≤ s[t] + slack[t]   (subject stays in the safe area)
 *              min ≤ p[t] ≤ max                           (crop stays inside the frame)
 *
 * L1 norms make the optimum piecewise: the path is exactly still (Δp = 0),
 * moves at constant speed (Δ²p = 0), or eases between them (Δ³p = 0). These are
 * the three moves a camera operator makes, so the result looks directed
 * instead of chasing noise.
 *
 * Solved with ADMM. The p-update is a banded linear system whose matrix never
 * changes, so it is factorised once (banded Cholesky) and every iteration is
 * O(n). No dependencies, deterministic, runs in a Worker or on the server.
 *
 * Samples are assumed to be evenly spaced in time.
 */

export interface L1CameraPathOptions {
  /** Weight on velocity (Δp). Higher = prefers standing still. */
  w1?: number;
  /** Weight on acceleration (Δ²p). Higher = prefers constant-speed pans. */
  w2?: number;
  /** Weight on jerk (Δ³p). Higher = softer ease in/out. */
  w3?: number;
  /** Weight pulling the camera toward the subject inside the slack window. */
  wCenter?: number;
  /** Allowed distance between camera and subject, per sample or one value. */
  slack?: number | number[];
  /** Hard limits for the camera centre (crop must stay inside the source). */
  min?: number;
  max?: number;
  /** ADMM penalty. */
  rho?: number;
  maxIterations?: number;
  /** Stop when primal and dual residuals fall below this (per sample, RMS). */
  tolerance?: number;
}

export interface L1CameraPathResult {
  path: number[];
  iterations: number;
  converged: boolean;
}

const DEFAULTS = {
  w1: 1,
  w2: 6,
  w3: 30,
  wCenter: 0.1,
  slack: 0.06,
  min: 0,
  max: 1,
  rho: 1,
  maxIterations: 4000,
  tolerance: 2e-5,
};

const softThreshold = (v: number, k: number) => (v > k ? v - k : v < -k ? v + k : 0);

/** k-th forward difference: out[i] = Σ c_j x[i+j], length n − k. */
function diff(x: Float64Array, k: number, out: Float64Array) {
  const n = x.length - k;
  for (let i = 0; i < n; i++) {
    if (k === 1) out[i] = x[i + 1] - x[i];
    else if (k === 2) out[i] = x[i + 2] - 2 * x[i + 1] + x[i];
    else out[i] = x[i + 3] - 3 * x[i + 2] + 3 * x[i + 1] - x[i];
  }
}

const COEFFS: Record<number, number[]> = { 1: [-1, 1], 2: [1, -2, 1], 3: [-1, 3, -3, 1] };

/** out += Dkᵀ v, where v has length n − k. */
function addDiffTranspose(v: Float64Array, k: number, out: Float64Array) {
  const c = COEFFS[k];
  for (let i = 0; i < v.length; i++) {
    const vi = v[i];
    if (vi === 0) continue;
    for (let j = 0; j < c.length; j++) out[i + j] += c[j] * vi;
  }
}

/**
 * Banded SPD matrix A = Σ_k Dkᵀ Dk + 2·I with half-bandwidth 3, stored as
 * band[i][d] = A[i][i − d] for d = 0..3, then factorised in place (A = L Lᵀ).
 */
function factoriseSystem(n: number): Float64Array[] {
  const B = 3;
  const band = Array.from({ length: n }, () => new Float64Array(B + 1));
  for (const k of [1, 2, 3]) {
    const c = COEFFS[k];
    for (let r = 0; r + k < n; r++) {
      // Row r of Dk touches columns r..r+k with coefficients c.
      for (let a = 0; a < c.length; a++) {
        for (let b = 0; b <= a; b++) {
          const i = r + a;
          const j = r + b;
          band[i][i - j] += c[a] * c[b];
        }
      }
    }
  }
  for (let i = 0; i < n; i++) band[i][0] += 2;

  // Banded Cholesky: L stored in the same layout.
  for (let i = 0; i < n; i++) {
    for (let d = Math.min(B, i); d >= 0; d--) {
      const j = i - d;
      let sum = band[i][d];
      for (let m = 1; m <= B; m++) {
        const kCol = j - m;
        if (kCol < 0 || i - kCol > B) continue;
        sum -= band[i][i - kCol] * band[j][j - kCol];
      }
      if (d === 0) band[i][0] = Math.sqrt(Math.max(sum, 1e-12));
      else band[i][d] = sum / band[j][0];
    }
  }
  return band;
}

function solveFactorised(L: Float64Array[], rhs: Float64Array, out: Float64Array) {
  const n = rhs.length;
  const B = 3;
  // Forward: L y = rhs
  for (let i = 0; i < n; i++) {
    let s = rhs[i];
    for (let d = 1; d <= Math.min(B, i); d++) s -= L[i][d] * out[i - d];
    out[i] = s / L[i][0];
  }
  // Backward: Lᵀ x = y
  for (let i = n - 1; i >= 0; i--) {
    let s = out[i];
    for (let d = 1; d <= B && i + d < n; d++) s -= L[i + d][d] * out[i + d];
    out[i] = s / L[i][0];
  }
}

export function solveL1CameraPath(
  subject: readonly number[],
  options: L1CameraPathOptions = {}
): L1CameraPathResult {
  const opt = { ...DEFAULTS, ...options };
  const n = subject.length;
  if (n === 0) return { path: [], iterations: 0, converged: true };

  const s = Float64Array.from(subject);
  const lo = new Float64Array(n);
  const hi = new Float64Array(n);
  for (let t = 0; t < n; t++) {
    const sl = Array.isArray(opt.slack) ? (opt.slack[t] ?? opt.slack[opt.slack.length - 1] ?? 0) : opt.slack;
    lo[t] = Math.max(opt.min, s[t] - Math.max(0, sl));
    hi[t] = Math.min(opt.max, s[t] + Math.max(0, sl));
    if (lo[t] > hi[t]) {
      // Subject outside the reachable range: stay as close as the frame allows.
      const v = Math.min(opt.max, Math.max(opt.min, s[t]));
      lo[t] = v;
      hi[t] = v;
    }
  }

  if (n < 4) {
    // Too short for third differences: hold at the point closest to all subjects.
    const loMax = Math.max(...lo);
    const hiMin = Math.min(...hi);
    const mean = s.reduce((a, b) => a + b, 0) / n;
    const hold = loMax <= hiMin ? Math.min(hiMin, Math.max(loMax, mean)) : mean;
    return {
      path: Array.from(s, (_, t) => Math.min(hi[t], Math.max(lo[t], hold))),
      iterations: 0,
      converged: true,
    };
  }

  let rho = opt.rho;
  const weights = [opt.w1, opt.w2, opt.w3];
  const L = factoriseSystem(n);

  // Variables: p, z_k = D_k p (k = 1..3), zc = p − s, y = box(p). Scaled duals u.
  const p = new Float64Array(n);
  for (let t = 0; t < n; t++) p[t] = Math.min(hi[t], Math.max(lo[t], s[t]));
  const z = [1, 2, 3].map((k) => new Float64Array(n - k));
  const u = [1, 2, 3].map((k) => new Float64Array(n - k));
  const zc = new Float64Array(n);
  const uc = new Float64Array(n);
  const y = Float64Array.from(p);
  const uy = new Float64Array(n);
  const dp = [1, 2, 3].map((k) => new Float64Array(n - k));
  const rhs = new Float64Array(n);
  const zPrev = [1, 2, 3].map((k) => new Float64Array(n - k));
  const yPrev = new Float64Array(n);
  const zcPrev = new Float64Array(n);

  for (let k = 0; k < 3; k++) diff(p, k + 1, z[k]);

  let iterations = 0;
  let converged = false;
  for (let it = 0; it < opt.maxIterations; it++) {
    iterations = it + 1;

    // p-update: (Σ DkᵀDk + 2I) p = Σ Dkᵀ(z_k − u_k) + (s + zc − uc) + (y − uy)
    rhs.fill(0);
    for (let k = 0; k < 3; k++) {
      const tmp = dp[k];
      for (let i = 0; i < tmp.length; i++) tmp[i] = z[k][i] - u[k][i];
      addDiffTranspose(tmp, k + 1, rhs);
    }
    for (let t = 0; t < n; t++) rhs[t] += s[t] + zc[t] - uc[t] + y[t] - uy[t];
    solveFactorised(L, rhs, p);

    // z-updates (soft threshold), y-update (box projection)
    let primal = 0;
    let dual = 0;
    for (let k = 0; k < 3; k++) {
      zPrev[k].set(z[k]);
      diff(p, k + 1, dp[k]);
      const thr = weights[k] / rho;
      for (let i = 0; i < dp[k].length; i++) {
        z[k][i] = softThreshold(dp[k][i] + u[k][i], thr);
        const r = dp[k][i] - z[k][i];
        u[k][i] += r;
        primal += r * r;
        const dz = z[k][i] - zPrev[k][i];
        dual += dz * dz;
      }
    }
    zcPrev.set(zc);
    yPrev.set(y);
    const thrC = opt.wCenter / rho;
    for (let t = 0; t < n; t++) {
      zc[t] = softThreshold(p[t] - s[t] + uc[t], thrC);
      const rc = p[t] - s[t] - zc[t];
      uc[t] += rc;
      y[t] = Math.min(hi[t], Math.max(lo[t], p[t] + uy[t]));
      const ry = p[t] - y[t];
      uy[t] += ry;
      primal += rc * rc + ry * ry;
      const dzc = zc[t] - zcPrev[t];
      const dy = y[t] - yPrev[t];
      dual += dzc * dzc + dy * dy;
    }

    const scale = Math.sqrt(n);
    const rPrimal = Math.sqrt(primal) / scale;
    const rDual = (rho * Math.sqrt(dual)) / scale;
    if (it > 10 && rPrimal < opt.tolerance && rDual < opt.tolerance) {
      converged = true;
      break;
    }
    // Residual balancing. Every term shares rho, so the system matrix does not
    // change; only the scaled duals are rescaled.
    if (it % 10 === 9) {
      let factor = 1;
      if (rPrimal > 10 * rDual) factor = 2;
      else if (rDual > 10 * rPrimal) factor = 0.5;
      if (factor !== 1) {
        rho *= factor;
        for (const arr of [...u, uc, uy]) for (let i = 0; i < arr.length; i++) arr[i] /= factor;
      }
    }
  }

  // y is always feasible. ADMM stops a little short of the exact optimum, which
  // shows up as a slow creep on shots that should be locked off. Flatten runs
  // whose per-sample motion is below what anyone can see.
  const path = Array.from(y);
  const STILL = 3e-4;
  let runStart = 0;
  for (let t = 1; t <= n; t++) {
    if (t < n && Math.abs(path[t] - path[t - 1]) < STILL) continue;
    if (t - runStart >= 3) {
      let mean = 0;
      let runLo = -Infinity;
      let runHi = Infinity;
      let pMin = Infinity;
      let pMax = -Infinity;
      for (let k = runStart; k < t; k++) {
        mean += path[k];
        runLo = Math.max(runLo, lo[k]);
        runHi = Math.min(runHi, hi[k]);
        pMin = Math.min(pMin, path[k]);
        pMax = Math.max(pMax, path[k]);
      }
      mean /= t - runStart;
      // Only when the whole run spans less than 0.3% of the frame, so the
      // flattened run meets its neighbours without a visible step.
      if (runLo <= runHi && pMax - pMin <= 0.003) {
        const v = Math.min(runHi, Math.max(runLo, mean));
        for (let k = runStart; k < t; k++) path[k] = v;
      }
    }
    runStart = t;
  }
  return { path, iterations, converged };
}

/** Mean absolute acceleration per sample: the "shake" metric from the roadmap. */
export function measurePathShake(path: readonly number[]): number {
  if (path.length < 3) return 0;
  let sum = 0;
  for (let t = 2; t < path.length; t++) sum += Math.abs(path[t] - 2 * path[t - 1] + path[t - 2]);
  return sum / (path.length - 2);
}

/** Number of samples where the camera moves (|Δp| above a small threshold). */
export function countMovingSamples(path: readonly number[], threshold = 1e-4): number {
  let c = 0;
  for (let t = 1; t < path.length; t++) if (Math.abs(path[t] - path[t - 1]) > threshold) c++;
  return c;
}

/**
 * Solve a whole shot, splitting where the subject itself jumps further than
 * `jumpThreshold` between two samples (a missed cut or a detector swap). A
 * smooth path cannot follow a teleport, so those points become hard cuts.
 */
export function solveL1CameraPathWithCuts(
  subject: readonly number[],
  options: L1CameraPathOptions & { jumpThreshold?: number } = {}
): number[] {
  const { jumpThreshold = 0.25, ...rest } = options;
  const out: number[] = [];
  let start = 0;
  const slackArr = Array.isArray(rest.slack) ? rest.slack : null;
  for (let t = 1; t <= subject.length; t++) {
    const isEnd = t === subject.length;
    if (isEnd || Math.abs(subject[t] - subject[t - 1]) > jumpThreshold) {
      const seg = subject.slice(start, t);
      const segOpts = slackArr ? { ...rest, slack: slackArr.slice(start, t) } : rest;
      out.push(...solveL1CameraPath(seg, segOpts).path);
      start = t;
    }
  }
  return out;
}
