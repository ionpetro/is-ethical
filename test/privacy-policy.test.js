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
  assert.match(res.body, /<h1>Privacy<\/h1>/);
  for (const required of [
    "Who runs this site",
    "Your votes",
    "What you write",
    "How we measure the site",
    "Who else handles data",
    "How long we keep it",
    "What you can do",
  ]) assert.ok(res.body.includes(`<h2>${required}</h2>`), `missing section: ${required}`);
  assert.match(res.body, /<a href="https:\/\/ionpetro\.com">/); // the contact link works
  assert.doesNotMatch(res.body, /\[[A-Z ]+\]|before merge/); // no placeholders or notes to ourselves
});

test("negative control: an unknown path still 404s, so /privacy is not a catch-all", async () => {
  const res = await handle({ method: "GET", url: "/privacyx", headers: { host: "localhost:3000" } }, { store: memoryStore() });
  assert.equal(res.status, 404);
});

test("the policy matches the code: linked votes, PostHog storage and recording, and who gets data", async () => {
  // Votes carry one scrambled ID per browser across questions, so the page must say they are linked.
  const store = memoryStore();
  const call = (method, url, body, key = "browser-1") => handle({ method, url, headers: { host: "localhost:3000", "content-type": "application/json", "x-voter-key": key }, body: body ? JSON.stringify(body) : "", ip: "1.1.1.1" }, { store });
  const rows = [];
  const upsert = store.upsertVote.bind(store);
  store.upsertVote = (v) => { rows.push(v); return upsert(v); };
  for (const title of ["Is it ethical to keep a found umbrella", "Is it ethical to read over a shoulder"]) {
    const q = JSON.parse((await call("POST", "/api/questions", { title })).body);
    await call("POST", `/api/questions/${q.id}/vote`, { vote: "yes" });
  }
  assert.equal(rows.length, 2);
  assert.equal(rows[0].voter, rows[1].voter);
  assert.match(PRIVACY_MARKDOWN, /Votes from the same browser are linked to each other/);

  // If analytics stops setting cookies or recording, this fails: update the page in the same change.
  const prev = process.env.POSTHOG_KEY;
  process.env.POSTHOG_KEY = "phc_test";
  try {
    const js = (await call("GET", "/analytics.js")).body;
    assert.doesNotMatch(js, /cookieless_mode|disable_session_recording/);
    assert.match(js, /maskAllInputs:true/);
  } finally {
    if (prev === undefined) delete process.env.POSTHOG_KEY; else process.env.POSTHOG_KEY = prev;
  }
  assert.match(PRIVACY_MARKDOWN, /It sets a cookie and records sessions/);

  // Every outside service the page loads from, or the server sends data to, is named.
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const ask = await readFile(new URL("../lib/ask-model.js", import.meta.url), "utf8");
  assert.match(html, /fonts\.googleapis\.com/);
  assert.match(ask, /api\.openai\.com/);
  for (const name of ["Vercel", "Supabase", "PostHog", "Google", "Anthropic", "OpenAI"]) assert.ok(PRIVACY_MARKDOWN.includes(name), name);
});
