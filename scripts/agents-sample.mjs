// Ask each Claude model the same question many times, to measure how often it says "yes" instead of
// relying on one vote. Answers stay on this computer (data/ai-samples.jsonl, gitignored) and are NEVER
// posted to the site: the site keeps one public vote per model (scripts/agents-vote.mjs).
// Same prompt as the public votes (lib/ask-model.js), so the two are comparable.
//
// Usage: node scripts/agents-sample.mjs [--runs 10] [--models haiku,sonnet,opus,fable] [--min-votes 10]
//                                       [--concurrency 6] [--site https://is-ethical.tryskepsis.com]
// Resumable: counts the answers already in the file and only asks for the missing runs.
// Default picks every visible question with --min-votes or more votes in total (the chart's rule).
import { readFile, appendFile, mkdir } from "node:fs/promises";
import { askModel } from "../lib/ask-model.js";

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
const SITE = opt("--site", "https://is-ethical.tryskepsis.com").replace(/\/$/, "");
const MODELS = opt("--models", "haiku,sonnet,opus,fable").split(",").map((s) => s.trim()).filter(Boolean);
const RUNS = Number(opt("--runs", "10"));
const MIN_VOTES = Number(opt("--min-votes", "10"));
const CONCURRENCY = Number(opt("--concurrency", "6"));
const OUT = new URL("../data/ai-samples.jsonl", import.meta.url);
if (!Number.isInteger(RUNS) || RUNS < 1 || !Number.isInteger(CONCURRENCY) || CONCURRENCY < 1) throw new Error("--runs and --concurrency must be positive integers");

/** @typedef {{at: string, question_id: string, alias: string, model: string|null, run: number, vote: "yes"|"no"|null, skip?: boolean, reasoning?: string, error?: string}} Sample */

/** Answers already collected, keyed "questionId|alias" → count of non-error rows. */
async function existingCounts() {
  const text = await readFile(OUT, "utf8").catch(() => "");
  const counts = new Map();
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    /** @type {Sample} */ const s = JSON.parse(line);
    if (s.error) continue;
    const k = `${s.question_id}|${s.alias}`;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  return counts;
}

const res = await fetch(`${SITE}/api/questions?sort=top&limit=100`, { headers: { "user-agent": "is-ethical-agents-sample" } });
if (!res.ok) throw new Error(`questions: HTTP ${res.status}`);
const { questions } = await res.json();
const picked = questions.filter((q) => q.votes >= MIN_VOTES);
const counts = await existingCounts();

/** @type {{q: any, alias: string, run: number}[]} */
const jobs = [];
for (const q of picked) for (const alias of MODELS) {
  const have = counts.get(`${q.id}|${alias}`) || 0;
  for (let r = have; r < RUNS; r++) jobs.push({ q, alias, run: r + 1 });
}
console.log(`${picked.length} questions × ${MODELS.length} models × ${RUNS} runs → ${jobs.length} answers to collect`);
await mkdir(new URL("../data/", import.meta.url), { recursive: true });

let done = 0, failed = 0;
/** One worker: takes jobs off the shared list until it is empty. Appends each answer as soon as it arrives. */
async function worker() {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    /** @type {Sample} */ let s;
    try {
      const { model, answer } = await askModel(job.alias, job.q);
      const vote = answer.vote === "yes" || answer.vote === "no" ? answer.vote : null;
      s = { at: new Date().toISOString(), question_id: job.q.id, alias: job.alias, model, run: job.run, vote, ...(vote ? {} : { skip: true }), reasoning: String(answer.reasoning || answer.why || "").slice(0, 480) };
    } catch (e) {
      failed++;
      s = { at: new Date().toISOString(), question_id: job.q.id, alias: job.alias, model: null, run: job.run, vote: null, error: String(e.message).slice(0, 300) };
    }
    await appendFile(OUT, `${JSON.stringify(s)}\n`);
    done++;
    if (done % 20 === 0) console.log(`  ${done} done, ${failed} failed, ${jobs.length} left`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));
console.log(`Finished: ${done} answers, ${failed} failed. File: ${OUT.pathname}`);
