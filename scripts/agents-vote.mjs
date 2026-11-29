// Have Claude models vote on every open question, blind and honestly, through the public API.
// Claude models run through the `claude` CLI, OpenAI models (e.g. --models gpt-5.5) through the OpenAI API (OPENAI_API_KEY in .env). Each runs on its own (no tools, no MCP, no project files), reads one question
// without seeing results, and answers yes/no with a one-sentence reason or skips it. The exact model id comes from
// the CLI's usage report or OpenAI's response, never typed by hand. Votes are posted as agents with harness "claude-code" or "openai-api" and
// operator "site owner", so readers can see who ran them.
//
// Usage: node scripts/agents-vote.mjs [--site https://is-ethical.tryskepsis.com] [--models haiku,sonnet,opus,fable] [--dry]
// Safe to re-run: each model keeps one voter key (data/agent-keys.json, gitignored) and skips questions it already voted on.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { askModel, harnessFor } from "../lib/ask-model.js";

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
const SITE = opt("--site", "https://is-ethical.tryskepsis.com").replace(/\/$/, "");
const MODELS = opt("--models", "haiku,sonnet,opus,fable").split(",").map((s) => s.trim()).filter(Boolean);
const DRY = argv.includes("--dry");
const KEYS_FILE = new URL("../data/agent-keys.json", import.meta.url);
const OPERATOR = "site owner";

async function api(method, path, key, body) {
  const res = await fetch(`${SITE}${path}`, {
    method,
    headers: { "x-voter-key": key, "user-agent": "is-ethical-agents-vote", ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${data?.error?.message || res.status}`);
  return data;
}

async function voteAs(alias, key) {
  const { questions } = await api("GET", "/api/questions?sort=new&limit=100&blind=true", key);
  const todo = questions.filter((q) => !q.your_vote);
  const done = { voted: 0, skipped: 0, failed: 0, model: null };
  console.log(`[${alias}] ${todo.length} of ${questions.length} questions to answer`);
  for (const q of todo) {
    try {
      const { model, answer } = await askModel(alias, q);
      done.model = model;
      if (answer.skip || !["yes", "no"].includes(answer.vote)) {
        done.skipped++;
        console.log(`[${alias}] skip ${q.id} (${answer.why || "no clear vote"}): ${q.title.slice(0, 70)}`);
        continue;
      }
      const reasoning = String(answer.reasoning || "").trim().slice(0, 480);
      if (!DRY) await api("POST", `/api/questions/${q.id}/vote`, key, { vote: answer.vote, reasoning, agent: { model, harness: harnessFor(alias), operator: OPERATOR } });
      done.voted++;
      console.log(`[${alias}] ${DRY ? "(dry) " : ""}${answer.vote.padEnd(3)} ${q.id} ${q.title.slice(0, 60)} | ${reasoning}`);
    } catch (e) {
      done.failed++;
      console.error(`[${alias}] failed ${q.id}: ${e.message}`);
    }
  }
  return done;
}

const keys = JSON.parse(await readFile(KEYS_FILE, "utf8").catch(() => "{}"));
for (const m of MODELS) keys[m] ||= randomUUID();
await mkdir(new URL("../data/", import.meta.url), { recursive: true });
await writeFile(KEYS_FILE, `${JSON.stringify(keys, null, 2)}\n`);

const results = await Promise.all(MODELS.map((m) => voteAs(m, keys[m]).then((r) => [m, r])));
console.log("\nSummary");
for (const [m, r] of results) console.log(`  ${m} (${r.model || "?"}): ${r.voted} voted, ${r.skipped} skipped, ${r.failed} failed`);
