// Rung-2 experiment infrastructure for is-ethical: within-user per-lesson
// randomization with paired Bayesian analysis. Off by default — nothing here
// sends anything anywhere; it only decides arms and reads posteriors.
// Mirror of the Skepsis module (app/src/experiments.js) so both apps can adopt
// the same ladder rungs and the same analysis.

// ---------- deterministic hashing ----------

/** FNV-1a 32-bit hash of a string, returned as a non-negative integer. */
export function fnv1a(str) {
  const bytes = new TextEncoder().encode(str); // UTF-8, so non-ASCII ids hash correctly
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193); // 32-bit FNV prime (odd)
  }
  // Avalanche finalizer (murmur3 fmix32): without it the low bits are linear in
  // the input bytes, and arm assignment by parity collapses for structured ids.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Sticky arm assignment for one experimental unit.
 * Same (experiment, unit) -> same arm forever, on every device state, because
 * it is derived from the identifiers alone, not from stored state.
 * @param {string} experiment  experiment name (e.g. "prompt-copy-v1")
 * @param {string} unitId      randomization unit id (voter id, question id, or both joined)
 * @param {number} [variants=2] number of arms (>= 2)
 * @param {string} [salt=""]   change this to re-randomize everyone for a new experiment
 * @returns {number} arm index in [0, variants)
 */
export function assignArm(experiment, unitId, variants = 2, salt = "") {
  if (variants < 2) throw new Error("variants must be >= 2");
  return fnv1a(`${experiment}:${salt}:${unitId}`) % variants;
}

// ---------- paired Bayesian analysis (Beta-Binomial, Monte Carlo) ----------

/**
 * Sample from Gamma(shape, 1) via Marsaglia-Tsang (boost for shape < 1).
 * @param {number} shape
 * @param {() => number} rng uniform [0,1) source
 */
function gammaSample(shape, rng) {
  if (shape < 1) {
    const u = Math.max(rng(), 1e-12);
    return gammaSample(shape + 1, rng) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x, v;
    do {
      x = normal(rng);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = Math.max(rng(), 1e-12);
    if (u < 1 - 0.0331 * x * x * x * v) return d * v;
    if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

/** Standard normal via Box-Muller. */
function normal(rng) {
  const u = Math.max(rng(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

/**
 * One draw from Beta(a, b) using two gamma draws.
 */
function betaSample(a, b, rng) {
  const x = gammaSample(a, rng);
  const y = gammaSample(b, rng);
  return x / (x + y);
}

/**
 * Paired Bayesian comparison of two arms on a binary metric.
 *
 * `pairs` is one entry per randomization unit with BOTH arms observed, e.g.
 *   [{ a: { s: 3, n: 5 }, b: { s: 4, n: 5 } }, ...]
 * where s = successes (completions) and n = chances (lessons served).
 *
 * Returns posterior summaries for pB - pA and a decision at the given alpha:
 * - `probBGreater`: P(pB > pA) under the posterior
 * - `regretIfShipB_pp` / `regretIfShipA_pp`: expected conversion left on the
 *   table with each choice, in absolute percentage points
 * - `decision`: "ship_b" | "ship_a" | "keep_testing"
 *
 * A decision fires only when BOTH the probability gate (>= 1 - alpha) and the
 * expected-loss gate (<= lossTolerance, absolute pp) pass. Otherwise we keep testing —
 * at our traffic this is the honest answer most of the time (see research note).
 */
export function pairedBayesian(pairs, opts = {}) {
  const alpha = opts.alpha ?? 0.05;
  const lossTolerance = opts.lossTolerance ?? 1; // max expected regret in absolute pp
  const samples = opts.samples ?? 20000;
  const rng = opts.rng ?? Math.random;

  let sA = 0, nA = 0, sB = 0, nB = 0;
  let discordantBFirst = 0, discordantAFirst = 0; // user-level sign counts, for the paired read
  for (const p of pairs) {
    sA += p.a.s; nA += p.a.n;
    sB += p.b.s; nB += p.b.n;
    if (p.a.n > 0 && p.b.n > 0 && p.a.s / p.a.n !== p.b.s / p.b.n) {
      if (p.b.s / p.b.n > p.a.s / p.a.n) discordantBFirst++; else discordantAFirst++;
    }
  }

  // Jeffreys prior Beta(0.5, 0.5): weak, and well-behaved at 0/1 extremes.
  const prior = 0.5;
  const draws = [];
  for (let i = 0; i < samples; i++) {
    const pA = betaSample(prior + sA, prior + (nA - sA), rng);
    const pB = betaSample(prior + sB, prior + (nB - sB), rng);
    draws.push(pB - pA);
  }
  draws.sort((x, y) => x - y);
  const q = (p) => draws[Math.min(draws.length - 1, Math.max(0, Math.floor(p * draws.length)))];
  let probBGreater = 0, regretIfShipB = 0, regretIfShipA = 0;
  for (const d of draws) {
    if (d > 0) probBGreater++;
    regretIfShipB += Math.max(-d, 0); // switching to B when A was better
    regretIfShipA += Math.max(d, 0);  // staying on A when B was better
  }
  probBGreater /= samples;
  regretIfShipB /= samples;
  regretIfShipA /= samples;

  const decision =
    probBGreater >= 1 - alpha && regretIfShipB * 100 <= lossTolerance ? "ship_b" :
    1 - probBGreater >= 1 - alpha && regretIfShipA * 100 <= lossTolerance ? "ship_a" :
    "keep_testing";

  return {
    probBGreater,
    deltaCI: [q(alpha / 2), q(1 - alpha / 2)],
    regretIfShipB_pp: regretIfShipB * 100,
    regretIfShipA_pp: regretIfShipA * 100,
    users: pairs.length,
    nA, nB, sA, sB,
    discordantBFirst, discordantAFirst,
    decision,
  };
}
