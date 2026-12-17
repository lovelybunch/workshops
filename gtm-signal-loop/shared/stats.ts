// The statistics behind "is this angle really better?", in plain TypeScript.
//
// Each arm (signal x angle x channel, within a segment) is a coin with an
// unknown reply rate. With a Beta(1, 1) prior (every rate equally plausible)
// and s replies out of n sends, the posterior is Beta(1 + s, 1 + n - s).
// Everything else here is reading that distribution honestly.
//
// selftest.ts checks every function against values you can derive by hand.

import { betaSample, type Rng } from "./rng.js";

// --- Special functions ---------------------------------------------------------

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
  12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
];

/** ln Γ(x) for x > 0 (Lanczos, g = 7). Good to ~15 digits. */
export function lgamma(x: number): number {
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
  x -= 1;
  let a = LANCZOS[0]!;
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += LANCZOS[i]! / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** ln B(a, b). */
export function lbeta(a: number, b: number): number {
  return lgamma(a) + lgamma(b) - lgamma(a + b);
}

/** Continued fraction for the incomplete beta (modified Lentz). */
function betacf(x: number, a: number, b: number): number {
  const TINY = 1e-300;
  let c = 1;
  let d = 1 - ((a + b) * x) / (a + 1);
  if (Math.abs(d) < TINY) d = TINY;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((a + m2 - 1) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (a + b + m) * x) / ((a + m2) * (a + m2 + 1));
    d = 1 + aa * d;
    if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c;
    if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-15) break;
  }
  return h;
}

/** The Beta(a, b) CDF at x: the regularized incomplete beta I_x(a, b). */
export function betaCdf(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const front = Math.exp(a * Math.log(x) + b * Math.log(1 - x) - lbeta(a, b));
  return x < (a + 1) / (a + b + 2) ? (front * betacf(x, a, b)) / a : 1 - (front * betacf(1 - x, b, a)) / b;
}

/** The Beta(a, b) quantile, by bisection on the CDF (slow but unbreakable). */
export function betaQuantile(p: number, a: number, b: number): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (betaCdf(mid, a, b) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** The standard normal quantile (Acklam's rational approximation, ~1e-9). */
export function normalQuantile(p: number): number {
  if (p <= 0 || p >= 1) throw new RangeError("normalQuantile needs 0 < p < 1");
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  const poly = (k: number[], x: number) => k.reduce((acc, ki) => acc * x + ki, 0);
  if (p < pl) {
    const q = Math.sqrt(-2 * Math.log(p));
    return poly(c, q) / (poly(d, q) * q + 1);
  }
  if (p > 1 - pl) {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    return -poly(c, q) / (poly(d, q) * q + 1);
  }
  const q = p - 0.5;
  const r = q * q;
  return (poly(a, r) * q) / (poly(b, r) * r + 1);
}

// --- Posteriors ----------------------------------------------------------------

export interface Counts {
  sends: number;
  replies: number;
}

export interface Posterior extends Counts {
  a: number;
  b: number;
  /** Posterior mean reply rate. */
  mean: number;
  /** 95% equal-tailed credible interval. */
  lo: number;
  hi: number;
}

/**
 * The prior for reply rates in the analysis and the loop: Beta(1, 9), a
 * mean of 10% worth about ten sends of evidence. Modest on purpose. With
 * Beta(1, 1) every untried arm starts at 50%, which no cold message earns,
 * and Thompson sampling burns weeks chasing arms it has barely tried.
 */
export const REPLY_PRIOR = { a: 1, b: 9 } as const;

/** Beta-Binomial posterior with a Beta(1, 1) prior unless you say otherwise. */
export function posterior(c: Counts, prior = { a: 1, b: 1 }): Posterior {
  const a = prior.a + c.replies;
  const b = prior.b + c.sends - c.replies;
  return {
    ...c,
    a,
    b,
    mean: a / (a + b),
    lo: betaQuantile(0.025, a, b),
    hi: betaQuantile(0.975, a, b),
  };
}

/**
 * P(rate of X > rate of Y) for X ~ Beta(ax, bx), Y ~ Beta(ay, by), exactly.
 * Closed form for integer `ax` (always true with a Beta(1, 1) prior):
 *   P(X > Y) = Σ_{i=0}^{ax-1} B(ay + i, bx + by) / ((bx + i) B(1 + i, bx) B(ay, by))
 * "Is this difference real?" is this number, not a p-value.
 */
export function probGreater(x: { a: number; b: number }, y: { a: number; b: number }): number {
  if (!Number.isInteger(x.a)) throw new RangeError("probGreater needs an integer `a` for the first arm");
  let total = 0;
  for (let i = 0; i < x.a; i++) {
    total += Math.exp(lbeta(y.a + i, x.b + y.b) - Math.log(x.b + i) - lbeta(1 + i, x.b) - lbeta(y.a, y.b));
  }
  return Math.min(1, Math.max(0, total));
}

/** P(each arm is the best), by Monte Carlo with a seeded RNG. */
export function probBest<K extends string>(
  rng: Rng,
  arms: Record<K, { a: number; b: number }>,
  draws = 20_000,
): Record<K, number> {
  const keys = Object.keys(arms) as K[];
  const wins = Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
  for (let i = 0; i < draws; i++) {
    let best = keys[0]!;
    let bestDraw = -1;
    for (const k of keys) {
      const draw = betaSample(rng, arms[k].a, arms[k].b);
      if (draw > bestDraw) {
        bestDraw = draw;
        best = k;
      }
    }
    wins[best]++;
  }
  for (const k of keys) wins[k] /= draws;
  return wins;
}

/**
 * Sends per arm to tell rate p1 from p2 with a two-sided test at `alpha`
 * and the given power (the classic two-proportion formula). Use it as a
 * sobering guide before you declare a winner, not as a stopping rule.
 *   10% vs 15% at alpha 0.05, power 0.8: about 686 sends per arm.
 */
export function sendsPerArm(p1: number, p2: number, alpha = 0.05, power = 0.8): number {
  if (p1 === p2) return Infinity;
  const za = normalQuantile(1 - alpha / 2);
  const zb = normalQuantile(power);
  const pbar = (p1 + p2) / 2;
  const top = za * Math.sqrt(2 * pbar * (1 - pbar)) + zb * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2));
  return Math.ceil((top * top) / ((p1 - p2) * (p1 - p2)));
}

/** "12.3%" */
export function pct(x: number, digits = 1): string {
  return `${(100 * x).toFixed(digits)}%`;
}
