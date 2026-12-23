// Run: node --test test/experiments.test.js
// Negative controls are marked as such: they prove the analysis does NOT fire on nulls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fnv1a, assignArm, pairedBayesian } from "../lib/experiments.js";

test("assignment is sticky: same inputs, same arm, forever", () => {
  const first = Array.from({ length: 500 }, (_, i) => assignArm("prompt-copy-v1", `user-${i}`, 2, "r1"));
  const second = Array.from({ length: 500 }, (_, i) => assignArm("prompt-copy-v1", `user-${i}`, 2, "r1"));
  assert.deepEqual(first, second);
});

test("arms are balanced within a few points of 50/50 across 10k users", () => {
  const arms = [0, 0];
  for (let i = 0; i < 10000; i++) arms[assignArm("balance-check", `user-${i}`, 2, "r1")]++;
  const shareB = arms[1] / 10000;
  assert.ok(Math.abs(shareB - 0.5) < 0.03, `arm B share ${shareB} outside 50%±3pp`);
});

test("changing the salt re-randomizes (different experiment, different split)", () => {
  let changed = 0;
  for (let i = 0; i < 200; i++) {
    if (assignArm("exp", `user-${i}`, 2, "salt-one") !== assignArm("exp", `user-${i}`, 2, "salt-two")) changed++;
  }
  assert.ok(changed > 60 && changed < 140, `expected ~half the population to move, got ${changed}/200`);
});

test("fnv1a handles non-ASCII ids without crashing", () => {
  assert.equal(typeof fnv1a("question- Robin Hood: steal to feed the poor? ✓"), "number");
});

// NEGATIVE CONTROL: with identical true rates the analysis must almost never ship.
test("negative control: null data stays keep_testing", () => {
  let ships = 0;
  const runs = 100;
  for (let r = 0; r < runs; r++) {
    const pairs = [];
    for (let u = 0; u < 50; u++) {
      const a = { s: 0, n: 6 }, b = { s: 0, n: 6 };
      for (let l = 0; l < 6; l++) { if (Math.random() < 0.36) a.s++; if (Math.random() < 0.36) b.s++; }
      pairs.push({ a, b });
    }
    if (pairedBayesian(pairs, { alpha: 0.05, samples: 1000 }).decision === "ship_b") ships++;
  }
  assert.ok(ships <= Math.ceil(runs * 0.15), `null ship rate too high: ${ships}/${runs}`);
});

// POSITIVE CONTROL (aggregate): a real +25% relative difference must reach ship_b.
test("positive control: aggregate +25% relative lift lands ship_b", () => {
  const res = pairedBayesian([{ a: { s: 108, n: 300 }, b: { s: 135, n: 300 } }], { alpha: 0.05 });
  assert.equal(res.decision, "ship_b");
  assert.ok(res.probBGreater > 0.95, `P(B>A) = ${res.probBGreater}`);
});
