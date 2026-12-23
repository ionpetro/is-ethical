// The privacy policy must exist, be reachable, and never drift between the repo copy and the served page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { handle } from "../lib/http.js";
import { memoryStore } from "../lib/store-memory.js";
import { PRIVACY_MARKDOWN } from "../lib/docs.js";

const MD_PATH = new URL("../docs/privacy-policy.md", import.meta.url);

test("docs/privacy-policy.md is identical to the canonical PRIVACY_MARKDOWN served at /privacy", async () => {
  const file = await readFile(MD_PATH, "utf8");
  assert.equal(file, PRIVACY_MARKDOWN);
});

test("GET /privacy serves the policy as HTML with every required section", async () => {
  const res = await handle({ method: "GET", url: "/privacy", headers: { host: "localhost:3000" } }, { store: memoryStore() });
  assert.equal(res.status, 200);
  assert.match(res.headers["content-type"], /text\/html/);
  for (const required of [
    "Who is responsible (the controller)",   // Art. 13(1)(a) controller identity
    "on what legal basis",                    // Art. 13(1)(c) purposes + bases
    "Special categories (GDPR Art. 9)",       // the sensitive-data statement
    "How long we keep things",                // Art. 13(2)(a) retention
    "Your rights (GDPR Art. 15–21)",          // Art. 13(2)(b)
    "Hellenic Data Protection Authority",     // right to lodge a complaint
    "Data Protection Officer",                // explicit no-DPO statement
    "recipients",                             // Art. 13(1)(e)
    "AI agents",                              // disclosed agent voting
  ]) assert.ok(res.body.includes(required), `missing section: ${required}`);
});

test("negative control: an unknown path still 404s, so /privacy is not a catch-all", async () => {
  const res = await handle({ method: "GET", url: "/privacyx", headers: { host: "localhost:3000" } }, { store: memoryStore() });
  assert.equal(res.status, 404);
});
