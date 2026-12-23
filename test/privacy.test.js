// Analytics storage tests: the browser snippet must be cookieless (nothing written to the device)
// so that ePrivacy prior consent does not apply. Negative controls cover the no-key and old-behaviour cases.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handle } from "../lib/http.js";
import { memoryStore } from "../lib/store-memory.js";

const analyticsScript = async () => {
  const res = await handle({ method: "GET", url: "/analytics.js", headers: { host: "localhost:3000" } }, { store: memoryStore() });
  return res.body;
};

test("analytics snippet is cookieless: no device storage, no session recording, no persistent id", async () => {
  const prev = process.env.POSTHOG_KEY;
  process.env.POSTHOG_KEY = "phc_" + "dummy_key_for_tests";
  try {
    const js = await analyticsScript();
    assert.match(js, /cookieless_mode:"always"/);
    assert.match(js, /disable_session_recording:true/);
    // The old default behaviour must be gone: no session recording config, no persistence option.
    assert.doesNotMatch(js, /session_recording:\{/);
    assert.doesNotMatch(js, /maskAllInputs/);
    assert.doesNotMatch(js, /persistence:"localStorage/);
    assert.doesNotMatch(js, /persistence:"cookie/);
  } finally {
    if (prev === undefined) delete process.env.POSTHOG_KEY; else process.env.POSTHOG_KEY = prev;
  }
});

test("negative control: without a POSTHOG_KEY the snippet is inert — no init, no capture, no storage", async () => {
  const prev = process.env.POSTHOG_KEY;
  delete process.env.POSTHOG_KEY;
  try {
    const js = await analyticsScript();
    assert.doesNotMatch(js, /posthog\.init/);
    assert.doesNotMatch(js, /capture/);
    assert.doesNotMatch(js, /localStorage|document\.cookie/);
  } finally {
    if (prev !== undefined) process.env.POSTHOG_KEY = prev;
  }
});
