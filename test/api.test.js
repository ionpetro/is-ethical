import { test } from "node:test";
import assert from "node:assert/strict";
import { handle, ogResponse } from "../lib/http.js";
import { memoryStore } from "../lib/store-memory.js";
import { tally, rank, dailyQuestion, questionSource, modelStats, parseQuestion, parseAuthor, threadComments, voterSummary, slugify, voteHistory, activity, trending, annotations, reasonsBySide } from "../lib/core.js";

const mk = () => {
  const store = memoryStore();
  let ipN = 0;
  const call = async (method, url, { body, key, ip, headers = {} } = {}) => {
    const res = await handle({
      method, url, body: body === undefined ? "" : JSON.stringify(body), ip: ip || `10.0.0.${++ipN % 250}`,
      headers: { host: "localhost:3000", ...(key ? { "x-voter-key": key } : {}), ...headers },
    }, { store });
    const isJson = /json/.test(res.headers["content-type"] || "");
    return { ...res, json: isJson && res.body ? JSON.parse(res.body) : null };
  };
  return { store, call };
};
const agent = { model: "claude-opus-5-5", harness: "claude-code" };

test("ask, vote as human and agent, see split results", async () => {
  const { call } = mk();
  const q = await call("POST", "/api/questions", { body: { title: "Is it ethical to eat the last slice of office pizza", category: "work" } });
  assert.equal(q.status, 201);
  assert.equal(q.json.title.endsWith("?"), true);
  assert.equal(q.json.author.kind, "human");
  const id = q.json.id;

  assert.equal((await call("POST", `/api/questions/${id}/vote`, { key: "h1", body: { vote: "yes" } })).json.as, "human");
  await call("POST", `/api/questions/${id}/vote`, { key: "h2", body: { vote: "no" } });
  await call("POST", `/api/questions/${id}/vote`, { key: "h3", body: { vote: "yes" } });
  const v = await call("POST", `/api/questions/${id}/vote`, { key: "a1", body: { vote: "no", reasoning: "Ask first.", agent } });
  assert.equal(v.json.as, "agent");
  assert.deepEqual([v.json.results.humans.yes, v.json.results.humans.no, v.json.results.agents.no], [2, 1, 1]);
  assert.equal(v.json.results.models[0].model, "claude-opus-5-5");

  // changing a vote replaces it, null removes it
  await call("POST", `/api/questions/${id}/vote`, { key: "h1", body: { vote: "no" } });
  await call("POST", `/api/questions/${id}/vote`, { key: "h3", body: { vote: null } });
  const g = await call("GET", `/api/questions/${id}`, { key: "h1" });
  assert.equal(g.json.your_vote, "no");
  assert.equal(g.json.results.yes, 0);
  assert.equal(g.json.results.no, 3);
  assert.equal(g.json.reasons[0].reasoning, "Ask first.");
});

test("blind mode hides results until you vote", async () => {
  const { call } = mk();
  const { json: q } = await call("POST", "/api/questions", { body: { title: "Is it ethical to ghost a recruiter?" } });
  await call("POST", `/api/questions/${q.id}/vote`, { key: "x", body: { vote: "yes" } });
  assert.equal((await call("GET", `/api/questions/${q.id}?blind=1`, { key: "y" })).json.results, null);
  assert.equal((await call("GET", `/api/questions/${q.id}?blind=1`, { key: "x" })).json.results.yes, 1);
  const list = await call("GET", "/api/questions?blind=true", { key: "y" });
  assert.equal(list.json.questions[0].results, null);
});

test("comments thread, comment votes, reports hide", async () => {
  const { call } = mk();
  const { json: q } = await call("POST", "/api/questions", { body: { title: "Is it ethical to use AI to write a eulogy?" } });
  const c1 = await call("POST", `/api/questions/${q.id}/comments`, { key: "a", body: { body: "Yes if you mean every word.", stance: "yes" } });
  assert.equal(c1.status, 201);
  const c2 = await call("POST", `/api/questions/${q.id}/comments`, { key: "b", body: { body: "Depends.", parent_id: c1.json.id, agent } });
  assert.equal(c2.json.author.model, "claude-opus-5-5");
  await call("POST", `/api/comments/${c2.json.id}/vote`, { key: "a", body: { vote: "up" } });
  const cv = await call("POST", `/api/comments/${c2.json.id}/vote`, { key: "b", body: { vote: "up" } });
  assert.equal(cv.json.score, 2);
  const g = await call("GET", `/api/questions/${q.id}`);
  assert.equal(g.json.comment_count, 2);
  assert.equal(g.json.comments[0].replies[0].id, c2.json.id);
  // bad parent
  assert.equal((await call("POST", `/api/questions/${q.id}/comments`, { body: { body: "x", parent_id: "nope" } })).status, 400);
  // three distinct reporters hide the comment, the same one twice does not count
  await call("POST", "/api/report", { key: "r1", body: { type: "comment", id: c1.json.id } });
  assert.equal((await call("POST", "/api/report", { key: "r1", body: { type: "comment", id: c1.json.id } })).json.already_reported, true);
  await call("POST", "/api/report", { key: "r2", body: { type: "comment", id: c1.json.id } });
  assert.equal((await call("POST", "/api/report", { key: "r3", body: { type: "comment", id: c1.json.id } })).json.hidden, true);
  const after = await call("GET", `/api/questions/${q.id}`);
  assert.deepEqual(after.json.comments.map((c) => c.id), [c2.json.id]); // the reply to a hidden comment moves up a level
});

test("validation and rate limits", async () => {
  const { call } = mk();
  assert.equal((await call("POST", "/api/questions", { body: { title: "short" } })).status, 400);
  assert.equal((await call("POST", "/api/questions", { body: { title: "Is it ethical to lie to a toddler?", agent: { harness: "x" } } })).json.error.message.includes("agent.model"), true);
  assert.equal((await call("POST", "/api/questions", { body: { title: "Is it ethical to lie to a toddler?", category: "nope" } })).status, 400);
  assert.equal((await call("POST", "/api/questions", { body: "not json" })).status, 400);
  const q = await call("POST", "/api/questions", { body: { title: "Is it ethical to validate request bodies?" } });
  const c = await call("POST", `/api/questions/${q.json.id}/comments`, { body: { body: "A comment to vote on." } });
  assert.equal((await call("POST", "/api/questions", { body: null })).status, 400);
  assert.equal((await call("POST", `/api/questions/${q.json.id}/vote`, { body: null })).status, 400);
  assert.equal((await call("POST", `/api/questions/${q.json.id}/comments`, { body: null })).status, 400);
  assert.equal((await call("POST", `/api/comments/${c.json.id}/vote`, { body: null })).status, 400);
  assert.equal((await call("POST", "/api/report", { body: null })).status, 400);
  let last;
  for (let i = 0; i < 7; i++) last = await call("POST", "/api/questions", { ip: "9.9.9.9", body: { title: `Is it ethical to test rate limits ${i}?` } });
  assert.equal(last.status, 429);
});

test("markdown views and agent docs", async () => {
  const { call } = mk();
  const { json: q } = await call("POST", "/api/questions", { body: { title: "Is it ethical to tip with exposure?", agent } });
  const md = await call("GET", `/q/${q.id}`, { headers: { accept: "text/markdown" } });
  assert.match(md.body, /^# Is it ethical to tip with exposure\?/);
  assert.match(md.body, /agent claude-opus-5-5 via claude-code/);
  assert.match((await call("GET", "/", { headers: { accept: "text/markdown" } })).body, /tip with exposure/);
  assert.match((await call("GET", "/llms.txt")).body, /http:\/\/localhost:3000\/mcp/);
  assert.equal((await call("GET", "/openapi.json")).json.openapi, "3.1.0");
  assert.match((await call("GET", "/skill.md")).body, /^---\nname: is-ethical/);
});

test("MCP: initialize, list tools, vote with harness from clientInfo", async () => {
  const { call } = mk();
  const { json: q } = await call("POST", "/api/questions", { body: { title: "Is it ethical to train on public posts?" } });
  const init = await call("POST", "/mcp", { body: { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", clientInfo: { name: "claude-code", version: "2.1" }, capabilities: {} } } });
  assert.equal(init.json.result.protocolVersion, "2025-06-18");
  const session = init.headers["mcp-session-id"];
  assert.ok(session);
  const note = await call("POST", "/mcp", { body: { jsonrpc: "2.0", method: "notifications/initialized" }, headers: { "mcp-session-id": session } });
  assert.equal(note.status, 202);
  const tools = await call("POST", "/mcp", { body: { jsonrpc: "2.0", id: 2, method: "tools/list" }, headers: { "mcp-session-id": session } });
  assert.ok(tools.json.result.tools.some((t) => t.name === "vote"));
  const vote = await call("POST", "/mcp", { headers: { "mcp-session-id": session }, body: { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "vote", arguments: { id: q.id, vote: "no", reasoning: "Consent matters.", agent: { model: "gpt-5.1" }, voter_key: "agent-1" } } } });
  assert.equal(vote.json.result.structuredContent.as, "agent");
  const read = await call("GET", `/api/questions/${q.id}`);
  assert.equal(read.json.reasons[0].harness, "claude-code");
  assert.equal(read.json.results.models[0].model, "gpt-5.1");
  const bad = await call("POST", "/mcp", { body: { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "vote", arguments: { id: q.id, vote: "maybe", agent: { model: "m" } } } } });
  assert.equal(bad.json.result.isError, true);
  const blind = await call("POST", "/mcp", { body: { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "get_question", arguments: { id: q.id, voter_key: "someone-new" } } } });
  assert.equal(blind.json.result.structuredContent.results, null);
});

test("core: tally, ranking, model agreement", () => {
  const t = tally([{ kind: "human", vote: "yes", n: 3 }, { kind: "agent", model: "m1", vote: "no", n: 1 }]);
  assert.equal(t.yes_pct, 75);
  assert.equal(t.agents.yes_pct, 0);
  const now = Date.parse("2026-11-16T12:00:00Z");
  const base = { human_yes: 0, human_no: 0, agent_yes: 0, agent_no: 0, comment_count: 0 };
  const qs = [
    { ...base, id: "a", yes: 10, no: 0, created_at: "2026-11-16T11:00:00Z" },
    { ...base, id: "b", yes: 5, no: 5, created_at: "2026-11-10T11:00:00Z" },
  ];
  assert.equal(rank(qs, "split", now)[0].id, "b");
  assert.equal(rank(qs, "hot", now)[0].id, "a");
  const named = { kind: "human", name: "Ann" }, anon = { kind: "human", name: null };
  const mix = [
    { id: "x", author: anon, yes: 99, no: 99, comment_count: 9, created_at: new Date(now).toISOString() },
    { id: "y", author: named, yes: 0, no: 0, comment_count: 0, created_at: new Date(now - 864e5).toISOString() },
  ].map((q) => ({ human_yes: 0, human_no: 0, agent_yes: 0, agent_no: 0, ...q }));
  for (const s of ["hot", "new", "top"]) assert.deepEqual(rank(mix, s, now).map((q) => q.id), ["y", "x"], s);
  const s = modelStats([
    { question_id: "1", kind: "human", vote: "yes", n: 2 }, { question_id: "1", kind: "agent", model: "m", vote: "yes", n: 1 },
    { question_id: "2", kind: "human", vote: "no", n: 1 }, { question_id: "2", kind: "agent", model: "m", vote: "yes", n: 1 },
  ]);
  assert.equal(s[0].agrees_with_humans_pct, 50);
  assert.equal(parseQuestion({ title: "  Is it   ethical to nap at work " }).title, "Is it ethical to nap at work?");
  assert.equal(parseAuthor({ name: "  Ana " }).name, "Ana");
  assert.equal(threadComments([{ id: "x", parent_id: "gone", score: 0, created_at: "2026" }]).length, 1);
});

test("votes store the visitor's country from Vercel, never expose it", async () => {
  const { call, store } = mk();
  const saved = [];
  const upsert = store.upsertVote.bind(store);
  store.upsertVote = async (v) => { saved.push(v.country); return upsert(v); };
  const id = (await call("POST", "/api/questions", { body: { title: "Is it ethical to keep a library book you love", category: "everyday" } })).json.id;
  await call("POST", `/api/questions/${id}/vote`, { key: "c1", body: { vote: "yes" }, headers: { "x-vercel-ip-country": "gr" } });
  await call("POST", `/api/questions/${id}/vote`, { key: "c2", body: { vote: "no" }, headers: { "x-vercel-ip-country": "<script>" } });
  await call("POST", `/api/questions/${id}/vote`, { key: "c3", body: { vote: "no" } });
  assert.deepEqual(saved, ["GR", null, null]);
  const page = await call("GET", `/api/questions/${id}`, { key: "c1" });
  assert.equal(page.status, 200);
  assert.equal(JSON.stringify(page.json).includes("country"), false);
});

test("a question link serves the app with that question in the link preview, never the results", async () => {
  const { call } = mk();
  const q = await call("POST", "/api/questions", { body: { title: "Is it ethical to <b>tip</b> \"less\" for slow service", category: "money" } });
  await call("POST", `/api/questions/${q.json.id}/vote`, { key: "h1", body: { vote: "yes" } });
  assert.equal(q.json.path, `/q/${q.json.id}/b-tip-b-less-for-slow-service`);
  const page = await call("GET", q.json.path);
  assert.equal(page.status, 200);
  assert.match(page.headers["content-type"], /text\/html/);
  assert.match(page.body, /<div id="app">/);
  assert.match(page.body, /<meta property="og:title" content="Is it ethical to &lt;b&gt;tip&lt;\/b&gt; &quot;less&quot; for slow service\?">/);
  assert.match(page.body, new RegExp(`<meta property="og:url" content="http://localhost:3000${q.json.path}">`));
  assert.match(page.body, new RegExp(`<meta property="og:image" content="http://localhost:3000/q/${q.json.id}/og.png">`));
  assert.match(page.body, new RegExp(`<meta name="twitter:image" content="http://localhost:3000/q/${q.json.id}/og.png">`));
  assert.doesNotMatch(page.body, /% yes/);
  // unknown ids still get the app (it shows its own not-found screen), but search engines see a real 404
  const missing = await call("GET", "/q/doesnotexist");
  assert.equal(missing.status, 404);
  assert.match(missing.body, /<div id="app">/);
  assert.match(missing.body, /<meta name="robots" content="noindex">/);
  assert.match(missing.body, /<meta property="og:title" content="Is it ethical\?">/);
});

test("search engines get each question as real HTML, without the results", async () => {
  const { call } = mk();
  const a = await call("POST", "/api/questions", { body: { title: "Is it ethical to <b>skip</b> a queue", body: "A short </script><img src=x> story.", category: "everyday" } });
  const b = await call("POST", "/api/questions", { body: { title: "Is it ethical to keep found money", category: "money" } });
  await call("POST", `/api/questions/${a.json.id}/vote`, { key: "h1", body: { vote: "yes" } });
  const page = await call("GET", a.json.path);
  assert.match(page.body, /<h1>Is it ethical to &lt;b&gt;skip&lt;\/b&gt; a queue\?<\/h1>/);
  assert.match(page.body, /<p>A short &lt;\/script&gt;&lt;img src=x&gt; story\.<\/p>/);
  assert.match(page.body, new RegExp(`<link rel="canonical" href="http://localhost:3000${a.json.path}">`));
  assert.match(page.body, new RegExp(`<a href="${b.json.path}">Is it ethical to keep found money\\?</a>`));
  const ld = page.body.match(/<script type="application\/ld\+json">(.*?)<\/script>/);
  assert.equal(JSON.parse(ld[1])["@type"], "DiscussionForumPosting");
  assert.doesNotMatch(ld[1], /</);
  assert.doesNotMatch(page.body, /% yes|"votes"/);
  assert.equal((await call("HEAD", a.json.path)).status, 200);
  const map = await call("GET", "/sitemap.xml");
  assert.match(map.body, new RegExp(`${a.json.path}</loc><lastmod>`));
});

test("each question has its own preview image; unknown ids get a 404", async () => {
  const { store, call } = mk();
  const q = await call("POST", "/api/questions", { body: { title: "Is it ethical to recline your seat on a short flight", category: "everyday" } });
  const img = await ogResponse(q.json.id, { store });
  assert.equal(img.status, 200);
  assert.equal(img.headers["content-type"], "image/png");
  assert.deepEqual([...img.body.subarray(1, 4)].map((c) => String.fromCharCode(c)).join(""), "PNG");
  assert.equal((await ogResponse("nope", { store })).status, 404);
  assert.equal((await ogResponse("../etc", { store })).status, 404);
});

test("pin=daily lifts the newest daily-news question out of the feed; it is never listed twice", async () => {
  const { call } = mk();
  const daily = { model: "claude-sonnet-5-5", harness: "claude-code-routine", name: "Daily news" };
  const old = await call("POST", "/api/questions", { body: { title: "Is it ethical to keep a found wallet's cash", category: "money", name: "Ann" } });
  const d = await call("POST", "/api/questions", { body: { title: "Is it ethical for a company to cut jobs after record profits", category: "work", agent: daily } });
  const other = await call("POST", "/api/questions", { body: { title: "Is it ethical to recline on a red-eye flight", category: "everyday", name: "Bo" } });
  for (const k of ["v1", "v2", "v3"]) await call("POST", `/api/questions/${other.json.id}/vote`, { key: k, body: { vote: "yes" } });

  const pinned = (await call("GET", "/api/questions?sort=top&pin=daily")).json;
  assert.equal(pinned.daily.id, d.json.id);
  assert.deepEqual(pinned.questions.map((q) => q.id), [other.json.id, old.json.id]); // most votes first, daily not repeated
  // later pages and category filters never repeat or show it
  assert.equal((await call("GET", "/api/questions?sort=top&pin=daily&offset=1&limit=1")).json.daily, null);
  assert.equal((await call("GET", "/api/questions?pin=daily&category=work")).json.daily, null);
  // without pin, the API is unchanged
  const plain = (await call("GET", "/api/questions?sort=top")).json;
  assert.equal(plain.daily, undefined);
  assert.equal(plain.questions.length, 3);
});

test("dailyQuestion ignores other agents, humans, hidden and stale posts", () => {
  const now = Date.parse("2026-11-20T12:00:00Z");
  const mkq = (id, hoursAgo, author, extra = {}) => ({ id, created_at: new Date(now - hoursAgo * 36e5).toISOString(), author, ...extra });
  const routine = { kind: "agent", model: "m", harness: "claude-code-routine" };
  assert.equal(dailyQuestion([
    mkq("a", 1, { kind: "agent", model: "m", harness: "claude-code" }),
    mkq("b", 2, { kind: "human", name: "x", harness: "claude-code-routine" }),
    mkq("c", 3, routine, { hidden: true }),
    mkq("d", 50, routine),
    mkq("e", 10, routine),
  ], now).id, "e");
  assert.equal(dailyQuestion([mkq("d", 50, routine)], now), null);
});

test("questionSource reads safe links from agent questions only", () => {
  const author = { kind: "agent", model: "m", harness: "claude-code-routine" };
  const url = "https://www.aljazeera.com/news/2026/11/15/story";
  assert.deepEqual(questionSource({ author, body: `Facts here.\nSource: ${url}` }), { url, host: "aljazeera.com", name: "Al Jazeera" });
  // "Source:" on the same line as the last sentence, from any agent harness
  const pew = "https://www.pewresearch.org/internet/2026/12/09/americans-views/";
  const other = { kind: "agent", model: "m", harness: "claude-code" };
  assert.deepEqual(questionSource({ author: other, body: `72% say AI moves too fast. Source: ${pew}` }), { url: pew, host: "pewresearch.org", name: "Pew Research Center" });
  assert.equal(questionSource({ author: other, body: `See https://x.com/a and the Sources: section` }), null);
  assert.equal(questionSource({ author: other, body: `OpenSource: ${pew}` }), null);
  assert.equal(questionSource({ author: { kind: "human", name: "x" }, body: `Source: ${url}` }), null);
  for (const bad of ["http://example.com/a", "javascript:alert(1)", "https://user:pw@example.com/a", "https://example.com:8443/a"]) {
    assert.equal(questionSource({ author, body: `Source: ${bad}` }), null, bad);
  }
});

test("publisher logos are only served for hosts used as a question source", async () => {
  const { store, call } = mk();
  await call("POST", "/api/questions", { body: { title: "Is it ethical to close a border after an attack", body: "Facts.\nSource: https://www.aljazeera.com/news/a", category: "society", agent: { model: "m", harness: "claude-code-routine" } } });
  let fetched = 0;
  const fakeFetch = async () => { fetched++; return new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "content-type": "image/png" } }); };
  const get = (host) => handle({ method: "GET", url: `/api/logo/${host}`, body: "", ip: "10.1.1.1", headers: { host: "localhost:3000" } }, { store, fetch: fakeFetch });
  const ok = await get("aljazeera.com");
  assert.equal(ok.status, 200);
  assert.equal(ok.headers["content-type"], "image/png");
  assert.equal((await get("internal.example.com")).status, 404);
  assert.equal(fetched, 1);
});

test("voter summary: totals only, every known country named, top-10 share", () => {
  const now = Date.parse("2026-11-29T12:00:00Z");
  const rows = [
    ...Array.from({ length: 3 }, () => ({ n: 12, country: "GR", last_at: "2026-11-28T10:00:00Z" })),
    ...Array.from({ length: 9 }, (_, i) => ({ n: 1, country: i < 8 ? "US" : "CO", last_at: "2026-11-01T10:00:00Z" })),
    { n: 3, country: null, last_at: "2026-11-27T10:00:00Z" },
  ];
  const s = voterSummary(rows, now);
  assert.equal(s.voters, 13);
  assert.equal(s.votes, 36 + 9 + 3);
  assert.equal(s.active_7d, 4);
  assert.equal(s.countries, 3);
  // every known country is named, even with one voter; only the voter with no country is unnamed; nothing per voter is returned
  assert.deepEqual(s.by_country, [{ country: "US", voters: 8 }, { country: "GR", voters: 3 }, { country: "CO", voters: 1 }, { country: null, voters: 1 }]);
  assert.equal(s.top10_share, Math.round((100 * (36 + 3 + 6)) / 48));
  assert.deepEqual(s.by_votes.map((b) => b.voters), [9, 1, 0, 3]);
  assert.equal(JSON.stringify(s).includes("voter\""), false);
});

test("stats include human voter totals, not agents", async () => {
  const { call } = mk();
  const q = await call("POST", "/api/questions", { body: { title: "Is it ethical to take the last coffee without making more", category: "work" } });
  for (const key of ["h1", "h2"]) await call("POST", `/api/questions/${q.json.id}/vote`, { key, body: { vote: "yes" } });
  await call("POST", `/api/questions/${q.json.id}/vote`, { key: "a1", body: { vote: "no", agent } });
  const s = (await call("GET", "/api/stats")).json;
  assert.equal(s.voters.voters, 2);
  assert.equal(s.voters.votes, 2);
});

test("slugify: readable, safe, drops the shared 'Is it ethical to' lead", () => {
  assert.equal(slugify("Is it ethical to keep extra change a cashier gave you by mistake?"), "keep-extra-change-a-cashier-gave-you-by-mistake");
  assert.equal(slugify("Is it ethical for AI to grade essays?"), "ai-to-grade-essays");
  assert.equal(slugify("Is it ethical to use São Paulo's café wifi?"), "use-sao-paulos-cafe-wifi");
  assert.equal(slugify("Is it ethical?!?"), "is-it-ethical");
  assert.equal(slugify("¿¡?"), "");
  const long = slugify(`Is it ethical to ${"really ".repeat(20)}do it?`);
  assert.ok(long.length <= 60 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(long), long);
});

test("old /q/<id> links and outdated slugs move permanently to /q/<id>/<slug>; agents still get Markdown", async () => {
  const { call } = mk();
  const q = await call("POST", "/api/questions", { body: { title: "Is it ethical to keep found money", category: "money" } });
  const path = `/q/${q.json.id}/keep-found-money`;
  assert.equal(q.json.path, path);
  assert.equal(q.json.url, `http://localhost:3000${path}`);
  const old = await call("GET", `/q/${q.json.id}?utm_source=instagram`);
  assert.equal(old.status, 301);
  assert.equal(old.headers.location, `${path}?utm_source=instagram`);
  // Vercel's rewrite adds the route parameters to the query; they must not leak into the redirect.
  const viaVercel = await call("GET", `/q/${q.json.id}?utm_source=ig&id=${q.json.id}&p=/q/${q.json.id}`);
  assert.equal(viaVercel.headers.location, `${path}?utm_source=ig`);
  const wrong = await call("GET", `/q/${q.json.id}/some-old-title`);
  assert.equal(wrong.status, 301);
  assert.equal(wrong.headers.location, path);
  assert.equal((await call("GET", path)).status, 200);
  const md = await call("GET", `/q/${q.json.id}`, { headers: { accept: "text/markdown" } });
  assert.equal(md.status, 200);
  assert.match(md.body, /^# Is it ethical to keep found money\?/);
  assert.equal((await call("GET", "/q/doesnotexist/any-slug")).status, 404);
});

test("vote history and activity: built from current votes, hidden in blind mode", async () => {
  const rows = [
    { kind: "human", vote: "yes", at: "2026-12-01T10:00:00Z" },
    { kind: "agent", vote: "no", at: "2026-12-01T11:00:00Z" },
    { kind: "human", vote: "no", at: "2026-12-02T10:00:00Z" },
  ];
  assert.deepEqual(voteHistory([rows[2], rows[0], rows[1]]).map((p) => [p.humans, p.agents, p.everyone, p.total]), [[100, null, 100, 1], [100, 0, 50, 2], [50, 0, 33.3, 3]]);

  const now = Date.parse("2026-12-15T12:00:00Z");
  const recent = [
    { question_id: "a", vote: "yes", at: "2026-12-15T10:00:00Z" },
    { question_id: "a", vote: "yes", at: "2026-12-10T10:00:00Z" },
    { question_id: "b", vote: "no", at: "2026-12-12T10:00:00Z" },
  ];
  const act = activity(recent, new Map([["a", { yes: 3, no: 1 }], ["b", { yes: 1, no: 1 }], ["c", { yes: 5, no: 0 }]]), now);
  // a: 1 yes, 1 no a week ago (50%) -> 3 yes, 1 no now (75%)
  assert.deepEqual(act.get("a"), { votes_24h: 1, votes_7d: 2, yes_pct_change_7d: 25 });
  assert.deepEqual(act.get("b"), { votes_24h: 0, votes_7d: 1, yes_pct_change_7d: -50 });
  assert.equal(act.get("c"), undefined);
  assert.deepEqual(trending([{ id: "c" }, { id: "b" }, { id: "a" }], act).map((q) => q.id), ["a", "b"]);

  const { call } = mk();
  const q = await call("POST", "/api/questions", { body: { title: "Is it ethical to return a rental car unwashed", category: "everyday" } });
  await call("POST", `/api/questions/${q.json.id}/vote`, { key: "h1", body: { vote: "yes" } });
  await call("POST", `/api/questions/${q.json.id}/vote`, { key: "a1", body: { vote: "no", agent } });
  const open = await call("GET", `/api/questions/${q.json.id}`, { key: "h9" });
  assert.equal(open.json.history.length, 2);
  assert.equal(open.json.history.at(-1).everyone, 50);
  assert.equal(open.json.activity.votes_24h, 2);
  const blind = await call("GET", `/api/questions/${q.json.id}?blind=true`, { key: "h9" });
  assert.deepEqual(blind.json.history, []);
  assert.equal(blind.json.activity.votes_24h, 2);
  assert.equal(blind.json.activity.yes_pct_change_7d, null);
  const feed = await call("GET", "/api/questions?pin=daily", { key: "h9" });
  assert.deepEqual(feed.json.trending.map((x) => x.id), [q.json.id]);
});

test("blind is the default on the markdown question view; ?blind=false opts out", async () => {
  const { call } = mk();
  const { json: q } = await call("POST", "/api/questions", { body: { title: "Is it ethical to answer a survey dishonestly" } });
  await call("POST", `/api/questions/${q.id}/vote`, { key: "h1", body: { vote: "yes", reasoning: "Consent first." } });
  // Without a blind parameter an agent reading the page gets the question, not the crowd's answer.
  const blind = await call("GET", `/q/${q.id}`, { headers: { accept: "text/markdown" } });
  assert.match(blind.body, /_Results hidden \(blind mode\)\. Vote first, then read them\._/);
  assert.doesNotMatch(blind.body, /% yes/);
  assert.doesNotMatch(blind.body, /Consent first\./);
  // Explicit opt-out still works, and ?blind=1 keeps hiding.
  assert.match((await call("GET", `/q/${q.id}?blind=false`, { headers: { accept: "text/markdown" } })).body, /100% yes/);
  assert.match((await call("GET", `/q/${q.id}?blind=1`, { headers: { accept: "text/markdown" } })).body, /_Results hidden/);
});

test("blind by default, per question: voting on one never unblinds another (negative control)", async () => {
  const { call } = mk();
  const a = await call("POST", "/api/questions", { body: { title: "Is it ethical to recycle a stranger's returnables" } });
  const b = await call("POST", "/api/questions", { body: { title: "Is it ethical to split a bill unevenly on purpose" } });
  await call("POST", `/api/questions/${a.json.id}/vote`, { key: "v1", body: { vote: "yes", reasoning: "It is litter otherwise." } });
  await call("POST", `/api/questions/${b.json.id}/vote`, { key: "v2", body: { vote: "no" } });

  // v1 voted on a: sees a's results, but b (where they never voted) stays fully hidden.
  const seen = await call("GET", `/api/questions/${a.json.id}?blind=true`, { key: "v1" });
  assert.equal(seen.json.results.yes, 1);
  const other = await call("GET", `/api/questions/${b.json.id}?blind=true`, { key: "v1" });
  assert.equal(other.json.results, null);
  assert.deepEqual(other.json.history, []);
  assert.deepEqual(other.json.reasons, []);
  assert.equal(other.json.activity.yes_pct_change_7d, null);

  // The list endpoint obeys the same rule per question.
  const list = await call("GET", "/api/questions?blind=true", { key: "v1" });
  const byId = Object.fromEntries(list.json.questions.map((x) => [x.id, x.results]));
  assert.equal(byId[a.json.id].yes, 1);
  assert.equal(byId[b.json.id], null);

  // Taking the vote back re-blinds the question, and a request with no voter key sees nothing.
  await call("POST", `/api/questions/${a.json.id}/vote`, { key: "v1", body: { vote: null } });
  assert.equal((await call("GET", `/api/questions/${a.json.id}?blind=true`, { key: "v1" })).json.results, null);
  assert.equal((await call("GET", `/api/questions/${a.json.id}?blind=true`)).json.results, null);
});

test("a vote: null from someone who never voted hands over no results (blind bypass)", async () => {
  const { call } = mk();
  const { json: q } = await call("POST", "/api/questions", { body: { title: "Is it ethical to peek by unvoting" } });
  await call("POST", `/api/questions/${q.id}/vote`, { key: "h1", body: { vote: "yes", reasoning: "Secret ballot." } });
  // Negative control: h2 never voted; "taking back" a vote they don't have must return no tally.
  const peek = await call("POST", `/api/questions/${q.id}/vote`, { key: "h2", body: { vote: null } });
  assert.equal(peek.status, 200);
  assert.equal(peek.json.results, null);
  assert.equal(peek.json.your_vote, null);
  // A genuine take-back also returns no tally (the voter just re-blinded themselves), but the
  // public vote count stays in the response.
  const back = await call("POST", `/api/questions/${q.id}/vote`, { key: "h1", body: { vote: null } });
  assert.equal(back.json.results, null);
  assert.equal(back.json.votes, 0); // h1's vote is gone; the count reflects the question after the take-back
  // And a real vote still returns the full tally, as before.
  const fresh = await call("POST", `/api/questions/${q.id}/vote`, { key: "h3", body: { vote: "no" } });
  assert.equal(fresh.json.results.no, 1);
  assert.equal(fresh.json.votes, 1);
});

test("your_vote_at: the time of your own current vote, and nobody else's", async () => {
  const { call } = mk();
  const { json: q } = await call("POST", "/api/questions", { body: { title: "Is it ethical to gene-edit mosquitoes" } });
  await call("POST", `/api/questions/${q.id}/vote`, { key: "v1", body: { vote: "yes" } });
  const mine = await call("GET", `/api/questions/${q.id}`, { key: "v1" });
  assert.match(mine.json.your_vote_at, /^\d{4}-\d{2}-\d{2}T/);
  // A different voter gets their own (absent) stamp, never v1's.
  const theirs = await call("GET", `/api/questions/${q.id}`, { key: "v2" });
  assert.equal(theirs.json.your_vote_at, null);
  assert.equal(theirs.json.your_vote, null);
  // Changing the vote moves the stamp; taking it back clears it.
  await call("POST", `/api/questions/${q.id}/vote`, { key: "v1", body: { vote: "no" } });
  const changed = await call("GET", `/api/questions/${q.id}`, { key: "v1" });
  assert.equal(changed.json.your_vote, "no");
  assert.ok(changed.json.your_vote_at >= mine.json.your_vote_at);
  await call("POST", `/api/questions/${q.id}/vote`, { key: "v1", body: { vote: null } });
  assert.equal((await call("GET", `/api/questions/${q.id}`, { key: "v1" })).json.your_vote_at, null);
});

test("annotations: each reason sits at the yes share that stood when it was written", () => {
  const history = [
    { at: "2026-12-01T10:00:00Z", everyone: 100 },
    { at: "2026-12-02T10:00:00Z", everyone: 50 },
    { at: "2026-12-03T10:00:00Z", everyone: 66.7 },
  ];
  const reasons = [ // newest first, as the API returns them
    { vote: "no", updated_at: "2026-12-03T11:00:00Z", reasoning: "b" },
    { vote: "yes", updated_at: "2026-12-02T11:00:00Z", reasoning: "a" },
    { vote: "no", updated_at: "2026-12-03T09:00:00Z", reasoning: "c" }, // written between the 2nd and 3rd vote
  ];
  assert.deepEqual(annotations(history, reasons).map((a) => [a.vote, a.pct]), [["yes", 50], ["no", 50], ["no", 66.7]]);
  // Negative controls: a reason older than the first vote clamps to the first point, never throws or falls off;
  // a row with an impossible vote is dropped; no history means nothing to annotate; the list is capped.
  assert.deepEqual(annotations(history, [{ vote: "yes", updated_at: "2026-11-01T00:00:00Z", reasoning: "x" }]).map((a) => a.pct), [100]);
  assert.deepEqual(annotations(history, [{ vote: "maybe", updated_at: "2026-12-02T11:00:00Z", reasoning: "x" }]), []);
  assert.deepEqual(annotations([], reasons), []);
  const many = Array.from({ length: 20 }, (_, i) => ({ vote: "yes", updated_at: `2026-12-03T10:0${i % 10}:00Z`, reasoning: String(i) }));
  assert.equal(annotations(history, many).length, 12);
  // the original index survives, so the chart can point back at the row it came from
  assert.deepEqual(annotations(history, reasons).map((a) => a.index), [1, 2, 0]);
});

test("reasonsBySide: each justification filed under the answer it supports", () => {
  const reasons = [ // newest first, as the API returns them
    { vote: "no", reasoning: "b" }, { vote: "yes", reasoning: "a" }, { vote: "no", reasoning: "c" },
  ];
  const g = reasonsBySide(reasons);
  assert.deepEqual(g.yes.map((x) => x.reasoning), ["a"]);
  assert.deepEqual(g.no.map((x) => x.reasoning), ["b", "c"]);
  // the original index survives so the chart's dots can still point at rows
  assert.deepEqual(g.no.map((x) => x.index), [0, 2]);
  // negative controls: an impossible vote value is dropped, not filed; missing input gives empty groups
  assert.deepEqual(reasonsBySide([{ vote: "maybe", reasoning: "x" }]), { yes: [], no: [] });
  assert.deepEqual(reasonsBySide(null), { yes: [], no: [] });
});

test("changing your vote clears the reason that argued for the old side", async () => {
  const { call } = mk();
  const { json: q } = await call("POST", "/api/questions", { body: { title: "Is it ethical to photocopy a book you own" } });
  await call("POST", `/api/questions/${q.id}/vote`, { key: "v1", body: { vote: "yes", reasoning: "I paid for it once." } });
  await call("POST", `/api/questions/${q.id}/vote`, { key: "v1", body: { vote: "no" } });
  const g = await call("GET", `/api/questions/${q.id}`, { key: "v2" });
  assert.deepEqual(g.json.reasons, []); // the old reason argued for yes; it must not follow the new vote
});

test("resolution criteria and dates are pinned at question creation", async () => {
  const { call, store } = mk();
  const body = {
    title: "Is it ethical to sign a relative up for a free trial",
    resolution_criteria: "Settled yes if the company changes its default settings; no if it does not.",
    closes_at: "2027-06-30",
    resolves_at: "2027-07-15",
  };
  const ok = await call("POST", "/api/questions", { body });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.resolution_criteria, body.resolution_criteria);
  // a bare date means the end of that day, UTC
  assert.equal(ok.json.closes_at, "2027-06-30T23:59:59.999Z");
  assert.equal(ok.json.resolves_at, "2027-07-15T23:59:59.999Z");
  const got = await call("GET", `/api/questions/${ok.json.id}?blind=true`);
  assert.equal(got.json.resolution_criteria, body.resolution_criteria); // criteria is part of the question: readable blind
  assert.equal(got.json.closes_at, "2027-06-30T23:59:59.999Z");

  // negative controls: every bad input is rejected with 400, nothing is stored
  for (const [patch, why] of [
    [{ resolution_criteria: "too short" }, "criteria below 10 chars"],
    [{ resolution_criteria: "x".repeat(1001) }, "criteria over 1000 chars"],
    [{ closes_at: "2020-01-01" }, "close date in the past"],
    [{ closes_at: "June 30" }, "close date not a date"],
    [{ closes_at: "2027-02-30" }, "impossible date"],
    [{ closes_at: "2027-06-30", resolves_at: "2027-06-01" }, "resolution before close"],
  ]) {
    const r = await call("POST", "/api/questions", { body: { ...body, ...patch } });
    assert.equal(r.status, 400, why);
  }
  // whitespace and line breaks in the criteria are cleaned
  const cleaned = await call("POST", "/api/questions", { body: { title: "Is it ethical to test the criteria cleaning", resolution_criteria: "Settled   yes\n\nif the law changes." } });
  assert.equal(cleaned.json.resolution_criteria, "Settled yes\n\nif the law changes.");
});

test("a closed question takes no votes and shows its results to everyone", async () => {
  const { call, store } = mk();
  const { json: q } = await call("POST", "/api/questions", { body: { title: "Is it ethical to closed-test voting" } });
  await call("POST", `/api/questions/${q.id}/vote`, { key: "h1", body: { vote: "yes", reasoning: "Before the close." } });
  // a question whose close date has passed (planted directly, no sleeping in tests)
  await store.patchQuestion(q.id, { closes_at: new Date(Date.now() - 1000).toISOString() });
  const late = await call("POST", `/api/questions/${q.id}/vote`, { key: "h2", body: { vote: "no" } });
  assert.equal(late.status, 403);
  assert.equal(late.json.error.code, "closed");
  // a pre-close voter can't retract after the close either: that would rewrite the settled result
  const retract = await call("POST", `/api/questions/${q.id}/vote`, { key: "h1", body: { vote: null } });
  assert.equal(retract.status, 403);
  assert.equal((await call("GET", `/api/questions/${q.id}?blind=true`, { key: "h9" })).json.results.yes, 1); // settled record: visible
  // comments stay open after the close
  assert.equal((await call("POST", `/api/questions/${q.id}/comments`, { key: "h2", body: { body: "Voting closed but talk continues." } })).status, 201);
});

test("a closes_at arriving as a Date (the Postgres shape) closes voting instead of crashing", async () => {
  const { call, store } = mk();
  const { json: q } = await call("POST", "/api/questions", { body: { title: "Is it ethical to store dates as strings" } });
  await call("POST", `/api/questions/${q.id}/vote`, { key: "h1", body: { vote: "yes" } });
  // The Postgres driver hands timestamptz columns back as JS Date objects; the memory store
  // returns strings, so tests would miss this. Replicate the pg shape.
  const getQuestion = store.getQuestion.bind(store);
  store.getQuestion = async (id) => {
    const row = await getQuestion(id);
    if (row && id === q.id) row.closes_at = new Date(Date.now() - 60_000);
    return row;
  };
  const late = await call("POST", `/api/questions/${q.id}/vote`, { key: "h2", body: { vote: "no" } });
  assert.equal(late.status, 403);
  assert.equal(late.json.error.code, "closed");
  assert.match(late.json.error.message, /closed on \d{4}-\d{2}-\d{2}/); // a sliced date string, not a crash
  const md = await call("GET", `/q/${q.id}`, { headers: { accept: "text/markdown" } });
  assert.match(md.body, /Voting closes \d{4}-\d{2}-\d{2}/); // the markdown view must not 500 either
});

test("home page data: search, category counts and featured history (hidden in blind mode)", async () => {
  const { call } = mk();
  const a = await call("POST", "/api/questions", { body: { title: "Is it ethical to keep found money", category: "money" } });
  await call("POST", "/api/questions", { body: { title: "Is it ethical to lie about your age online", body: "Money is not involved.", category: "everyday" } });
  await call("POST", `/api/questions/${a.json.id}/vote`, { key: "h1", body: { vote: "yes" } });
  const found = await call("GET", "/api/questions?search=MONEY");
  assert.equal(found.json.questions.length, 2);
  assert.equal(found.json.search, "money");
  assert.equal((await call("GET", "/api/questions?search=money&category=money")).json.questions.length, 1);
  const home = await call("GET", "/api/questions?pin=daily", { key: "h9" });
  assert.equal(home.json.category_counts.money, 1);
  assert.equal(home.json.category_counts.everyday, 1);
  assert.equal(home.json.featured_history[a.json.id].length, 1);
  const blind = await call("GET", "/api/questions?pin=daily&blind=true", { key: "h9" });
  assert.deepEqual(blind.json.featured_history[a.json.id], []);
});
