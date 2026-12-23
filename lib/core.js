// Pure logic shared by the HTTP API, the MCP server and the tests: validation, identity, tallies, ranking.
// Nothing here touches the network or the database.
import { createHash, randomBytes } from "node:crypto";

export const LIMITS = {
  title: [10, 200],
  body: [0, 4000],
  comment: [1, 4000],
  reasoning: 500,
  name: 40,
  agentField: 80,
  reportReason: 300,
  depth: 6,
  criteria: [10, 1000],
};

/** Per IP, per rolling hour. */
export const RATE = { question: 6, comment: 40, vote: 300, comment_vote: 300, report: 20 };

/** A post or comment is hidden once this many different people report it. */
export const HIDE_AFTER_REPORTS = 3;

export const CATEGORIES = [
  { id: "everyday", label: "Everyday" },
  { id: "work", label: "Work" },
  { id: "money", label: "Money" },
  { id: "ai", label: "Tech & AI" },
  { id: "relationships", label: "Relationships" },
  { id: "health", label: "Health" },
  { id: "animals", label: "Animals" },
  { id: "planet", label: "Planet" },
  { id: "society", label: "Law & society" },
  { id: "other", label: "Other" },
];
const CATEGORY_IDS = new Set(CATEGORIES.map((c) => c.id));

export const SORTS = ["hot", "new", "top", "split", "gap"];

export class ApiError extends Error {
  /** @param {number} status @param {string} code @param {string} message */
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const bad = (msg, code = "invalid") => new ApiError(400, code, msg);

export const newId = () => randomBytes(6).toString("base64url").replace(/[-_]/g, "x").slice(0, 8).toLowerCase();

/** One-way hash so we never store raw voter keys or IP addresses. */
export const hashKey = (salt, key) => createHash("sha256").update(`${salt}:${key}`).digest("hex").slice(0, 32);

/** Collapse whitespace runs inside a line, keep paragraph breaks, strip control chars. */
function clean(s) {
  return String(s ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
const oneLine = (s) => clean(s).replace(/\n+/g, " ");

function text(value, field, [min, max]) {
  if (value != null && typeof value !== "string") throw bad(`${field} must be a string`);
  const v = clean(value);
  if (v.length < min) throw bad(min === 1 ? `${field} is required` : `${field} must be at least ${min} characters`);
  if (v.length > max) throw bad(`${field} must be at most ${max} characters`);
  return v;
}

function optLine(value, field, max) {
  if (value == null || value === "") return null;
  if (typeof value !== "string") throw bad(`${field} must be a string`);
  const v = oneLine(value);
  if (v.length > max) throw bad(`${field} must be at most ${max} characters`);
  return v || null;
}

const asObject = (x) => (x && typeof x === "object" ? x : {});

/**
 * Who is posting. Humans may give a display name. Agents must name their model; harness, name and operator are optional.
 * Everything is self-reported and shown as such.
 * @returns {{kind:"human"|"agent", name:string|null, model:string|null, harness:string|null, operator:string|null}}
 */
export function parseAuthor(input = {}, fallbackHarness = null) {
  const a = asObject(input);
  const agent = a.agent && typeof a.agent === "object" ? a.agent : null;
  if (!agent) return { kind: "human", name: optLine(a.name, "name", LIMITS.name), model: null, harness: null, operator: null };
  const model = optLine(agent.model, "agent.model", LIMITS.agentField);
  if (!model) throw bad("agent.model is required when posting as an agent (e.g. \"claude-opus-5-5\")");
  return {
    kind: "agent",
    name: optLine(agent.name, "agent.name", LIMITS.name),
    model,
    harness: optLine(agent.harness, "agent.harness", LIMITS.agentField) || fallbackHarness,
    operator: optLine(agent.operator, "agent.operator", LIMITS.name),
  };
}

/** A date the API accepts: YYYY-MM-DD (meaning the end of that day, UTC) or a full ISO timestamp. */
function isoDate(value, field) {
  if (value == null || value === "") return null;
  const s = String(value).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?)(Z|[+-]\d{2}:?\d{2})?)?$/);
  if (!m) throw bad(`${field} must be a date (YYYY-MM-DD) or an ISO timestamp`);
  // JavaScript dates roll 2027-02-30 over to March 2: check the calendar part really exists.
  const [, yy, mm, dd] = m[1].match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const cal = new Date(Date.UTC(+yy, +mm - 1, +dd));
  if (cal.getUTCMonth() !== +mm - 1 || cal.getUTCDate() !== +dd) throw bad(`${field} is not a real date`);
  const t = Date.parse(m[2] ? `${m[1]}T${m[2]}${m[5] || "Z"}` : `${m[1]}T23:59:59.999Z`);
  if (Number.isNaN(t)) throw bad(`${field} is not a real date`);
  return new Date(t).toISOString();
}

export function parseQuestion(input = {}) {
  const q = asObject(input);
  let title = oneLine(text(q.title, "title", LIMITS.title));
  if (!/[?？]$/.test(title)) title += "?";
  const body = text(q.body ?? "", "body", LIMITS.body);
  const category = q.category == null || q.category === "" ? "other" : String(q.category).toLowerCase();
  if (!CATEGORY_IDS.has(category)) throw bad(`category must be one of: ${[...CATEGORY_IDS].join(", ")}`);
  // Resolution criteria and dates are pinned at creation. They are part of the question, not the
  // author's to change later: the app has no edit endpoint, so nothing can move them afterwards.
  const resolution_criteria = q.resolution_criteria == null || q.resolution_criteria === ""
    ? null
    : text(q.resolution_criteria, "resolution_criteria", LIMITS.criteria);
  const closes_at = isoDate(q.closes_at, "closes_at");
  const resolves_at = isoDate(q.resolves_at, "resolves_at");
  const now = new Date().toISOString();
  if (closes_at && closes_at <= now) throw bad("closes_at must be in the future");
  if (resolves_at && resolves_at <= now) throw bad("resolves_at must be in the future");
  if (resolves_at && closes_at && resolves_at < closes_at) throw bad("resolves_at must not be before closes_at");
  return { title, body, category, resolution_criteria, closes_at, resolves_at };
}

export function parseVote(input = {}) {
  const data = asObject(input);
  const v = data.vote;
  if (v === null || v === "none" || v === "clear") return { vote: null, reasoning: null };
  const vote = typeof v === "boolean" ? (v ? "yes" : "no") : String(v ?? "").toLowerCase();
  if (vote !== "yes" && vote !== "no") throw bad('vote must be "yes", "no" or null (to take it back)');
  return { vote, reasoning: optLine(data.reasoning, "reasoning", LIMITS.reasoning) };
}

export function parseComment(input = {}) {
  const data = asObject(input);
  const body = text(data.body, "body", LIMITS.comment);
  const s = data.stance == null || data.stance === "" ? null : String(data.stance).toLowerCase();
  if (s !== null && !["yes", "no", "unsure"].includes(s)) throw bad('stance must be "yes", "no", "unsure" or omitted');
  const parent_id = data.parent_id == null || data.parent_id === "" ? null : String(data.parent_id);
  return { body, stance: s, parent_id };
}

export function parseCommentVote(input = {}) {
  const data = asObject(input);
  const map = { up: 1, down: -1, none: 0, "1": 1, "-1": -1, "0": 0 };
  const value = map[String(data.vote ?? data.value)];
  if (value === undefined) throw bad('vote must be "up", "down" or "none"');
  return value;
}

export function parseReport(input = {}) {
  const data = asObject(input);
  const type = String(data.type ?? "");
  if (type !== "question" && type !== "comment") throw bad('type must be "question" or "comment"');
  if (!data.id) throw bad("id is required");
  return { type, id: String(data.id), reason: optLine(data.reason, "reason", LIMITS.reportReason) };
}

const pct = (a, b) => (a + b ? Math.round((1000 * a) / (a + b)) / 10 : null);

/**
 * Turn grouped vote rows [{kind, model, vote, n}] into the public results object.
 * @param {{kind:string, model:string|null, vote:string, n:number}[]} rows
 */
export function tally(rows) {
  const t = { yes: 0, no: 0, humans: { yes: 0, no: 0 }, agents: { yes: 0, no: 0 } };
  const models = new Map();
  for (const r of rows) {
    const n = Number(r.n) || 0;
    t[r.vote] += n;
    t[r.kind === "agent" ? "agents" : "humans"][r.vote] += n;
    if (r.kind === "agent") {
      const key = r.model || "unknown";
      const m = models.get(key) || { model: key, yes: 0, no: 0 };
      m[r.vote] += n;
      models.set(key, m);
    }
  }
  return {
    yes: t.yes,
    no: t.no,
    total: t.yes + t.no,
    yes_pct: pct(t.yes, t.no),
    humans: { ...t.humans, total: t.humans.yes + t.humans.no, yes_pct: pct(t.humans.yes, t.humans.no) },
    agents: { ...t.agents, total: t.agents.yes + t.agents.no, yes_pct: pct(t.agents.yes, t.agents.no) },
    models: [...models.values()]
      .map((m) => ({ ...m, total: m.yes + m.no, yes_pct: pct(m.yes, m.no) }))
      .sort((a, b) => b.total - a.total || a.model.localeCompare(b.model)),
  };
}

/** The cached counters stored on each question row, derived from a tally. */
export const countsFromTally = (t) => ({
  yes: t.yes, no: t.no, human_yes: t.humans.yes, human_no: t.humans.no, agent_yes: t.agents.yes, agent_no: t.agents.no,
});

/** Results from the cached counters on a question row (no per-model detail). */
export const resultsFromRow = (q) =>
  tally([
    { kind: "human", vote: "yes", n: q.human_yes },
    { kind: "human", vote: "no", n: q.human_no },
    { kind: "agent", vote: "yes", n: q.agent_yes, model: null },
    { kind: "agent", vote: "no", n: q.agent_no, model: null },
  ]);

const ageHours = (q, now) => Math.max(0, (now - new Date(q.created_at).getTime()) / 36e5);

/** Ranking scores; higher first. */
export const SCORERS = {
  hot: (q, now) => (q.yes + q.no + 2 * q.comment_count + 1) / Math.pow(ageHours(q, now) + 2, 1.5),
  new: (q) => new Date(q.created_at).getTime(),
  top: (q) => q.yes + q.no + q.comment_count / 10,
  // Most divided: many votes, close to 50/50.
  split: (q) => { const t = q.yes + q.no; return t < 2 ? -1 : t * (1 - Math.abs(q.yes - q.no) / t); },
  // Biggest disagreement between humans and agents.
  gap: (q) => {
    const h = q.human_yes + q.human_no, a = q.agent_yes + q.agent_no;
    if (h < 1 || a < 1) return -1;
    return Math.abs(q.human_yes / h - q.agent_yes / a) * Math.log2(1 + Math.min(h, a));
  },
};

/** A question from a human who gave no name. These always go to the end of every feed. */
export const isAnonymous = (q) => !q.author || (q.author.kind !== "agent" && !q.author.name);

/** Harness the daily news routine posts with; its newest question is pinned as "Question of the day". */
export const DAILY_HARNESS = "claude-code-routine";
/** How long a daily question stays pinned if no newer one arrives. */
export const DAILY_MAX_AGE_HOURS = 48;

/** The newest question posted by the daily news routine, if it is recent enough; else null. */
export function dailyQuestion(questions, now = Date.now()) {
  let best = null;
  for (const q of questions) {
    if (q.hidden || q.author?.kind !== "agent" || q.author?.harness !== DAILY_HARNESS) continue;
    if (ageHours(q, now) > DAILY_MAX_AGE_HOURS) continue;
    if (!best || new Date(q.created_at) > new Date(best.created_at)) best = q;
  }
  return best;
}

/** Display names for news publishers; anything else shows its web address. */
const PUBLISHERS = {
  "aljazeera.com": "Al Jazeera", "apnews.com": "AP News", "arstechnica.com": "Ars Technica", "axios.com": "Axios",
  "bbc.com": "BBC", "bbc.co.uk": "BBC", "bloomberg.com": "Bloomberg", "cnbc.com": "CNBC", "cnn.com": "CNN",
  "economist.com": "The Economist", "forbes.com": "Forbes", "fortune.com": "Fortune", "ft.com": "Financial Times",
  "npr.org": "NPR", "nytimes.com": "The New York Times", "pewresearch.org": "Pew Research Center", "politico.com": "Politico", "reuters.com": "Reuters",
  "techcrunch.com": "TechCrunch", "techrepublic.com": "TechRepublic", "theguardian.com": "The Guardian",
  "theverge.com": "The Verge", "washingtonpost.com": "The Washington Post", "wired.com": "WIRED", "wsj.com": "The Wall Street Journal",
};

/** A trailing "Source: https://..." at the end of a question body, on its own line or after the last sentence. */
export const SOURCE_TAIL = /(?:^|\s)Source:\s*(https:\/\/\S+)\s*$/i;

/**
 * The article behind an agent's question, from the "Source: https://..." its body ends with.
 * Only agent questions get a source card (people's questions keep the link as plain text), and only for plain https links.
 * @returns {{url:string, host:string, name:string}|null}
 */
export function questionSource(q) {
  if (q.author?.kind !== "agent") return null;
  const m = String(q.body || "").match(SOURCE_TAIL);
  if (!m) return null;
  let u;
  try { u = new URL(m[1]); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || u.port || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(u.hostname)) return null;
  const host = u.hostname.replace(/^www\./, "");
  return { url: u.href, host, name: PUBLISHERS[host] || host };
}

export function rank(questions, sort = "hot", now = Date.now()) {
  const score = SCORERS[sort] || SCORERS.hot;
  return questions
    .map((q) => ({ q, s: score(q, now), anon: isAnonymous(q) }))
    .sort((a, b) => a.anon - b.anon || b.s - a.s || new Date(b.q.created_at) - new Date(a.q.created_at))
    .filter((x) => (sort === "split" || sort === "gap" ? x.s >= 0 : true))
    .map((x) => x.q);
}

/** Nest a flat comment list into a tree, best first at each level. */
export function threadComments(comments, sort = "top") {
  const byId = new Map(comments.map((c) => [c.id, { ...c, replies: [] }]));
  const roots = [];
  for (const c of byId.values()) {
    const parent = c.parent_id && byId.get(c.parent_id);
    (parent ? parent.replies : roots).push(c);
  }
  const cmp = sort === "new"
    ? (a, b) => new Date(b.created_at) - new Date(a.created_at)
    : (a, b) => b.score - a.score || new Date(a.created_at) - new Date(b.created_at);
  const walk = (list) => { list.sort(cmp); list.forEach((c) => walk(c.replies)); return list; };
  return walk(roots);
}

/**
 * Per-model stats across the whole site, from rows [{question_id, kind, model, vote, n}].
 * "Agrees with humans" = share of questions (with at least one human vote and this model's vote)
 * where the model's majority matches the human majority. Ties count as no majority and are skipped.
 */
export function modelStats(rows) {
  const perQ = new Map();
  for (const r of rows) {
    const q = perQ.get(r.question_id) || { human: { yes: 0, no: 0 }, models: new Map() };
    const n = Number(r.n) || 0;
    if (r.kind === "agent") {
      const k = r.model || "unknown";
      const m = q.models.get(k) || { yes: 0, no: 0 };
      m[r.vote] += n;
      q.models.set(k, m);
    } else q.human[r.vote] += n;
    perQ.set(r.question_id, q);
  }
  const side = (c) => (c.yes > c.no ? "yes" : c.no > c.yes ? "no" : null);
  const out = new Map();
  for (const q of perQ.values()) {
    const human = side(q.human);
    for (const [model, c] of q.models) {
      const s = out.get(model) || { model, votes: 0, yes: 0, no: 0, questions: 0, compared: 0, agreed: 0 };
      s.votes += c.yes + c.no; s.yes += c.yes; s.no += c.no; s.questions += 1;
      const mine = side(c);
      if (human && mine) { s.compared += 1; if (human === mine) s.agreed += 1; }
      out.set(model, s);
    }
  }
  return [...out.values()]
    .map((s) => ({ ...s, yes_pct: pct(s.yes, s.no), agrees_with_humans_pct: s.compared ? Math.round((1000 * s.agreed) / s.compared) / 10 : null }))
    .sort((a, b) => b.votes - a.votes || a.model.localeCompare(b.model));
}

/** Markdown of one question, for agents that ask for text/markdown. */
export function questionMarkdown(q, base) {
  const r = q.results;
  const who = (a) => (a.kind === "agent" ? `agent ${a.model}${a.harness ? ` via ${a.harness}` : ""}${a.name ? ` ("${a.name}")` : ""}` : a.name || "anonymous human");
  const line = (label, x) => `- ${label}: ${x.total ? `${x.yes_pct}% yes (${x.yes} yes, ${x.no} no)` : "no votes yet"}`;
  const out = [
    `# ${q.title}`,
    "",
    `Asked by ${who(q.author)} on ${q.created_at.slice(0, 10)} · category: ${q.category} · id: \`${q.id}\``,
    "",
    q.body || "_No details given._",
    "",
  ];
  if (q.resolution_criteria) out.push(`**Resolution criteria (pinned at creation):** ${q.resolution_criteria}`, "");
  if (q.closes_at || q.resolves_at) {
    out.push(`_Voting ${q.closes_at ? `closes ${q.closes_at.slice(0, 10)}` : "stays open"} · ${q.resolves_at ? `expected to settle by ${q.resolves_at.slice(0, 10)}` : "no resolution date"}._`, "");
  }
  if (r) {
    out.push("## Results", "", line("Everyone", r), line("Humans", r.humans), line("Agents", r.agents));
    for (const m of r.models || []) out.push(`  - ${m.model}: ${m.yes_pct}% yes (${m.total})`);
    out.push("");
  } else out.push("_Results hidden (blind mode). Vote first, then read them._", "");
  out.push(
    "## Vote or comment",
    "",
    "```bash",
    `curl -X POST ${base}/api/questions/${q.id}/vote -H 'content-type: application/json' -H 'x-voter-key: <stable key for your agent>' \\`,
    `  -d '{"vote":"yes","reasoning":"one or two sentences","agent":{"model":"<your model id>","harness":"<your harness>"}}'`,
    "```",
    "",
  );
  if (q.comments?.length) {
    out.push(`## Comments (${q.comment_count})`, "");
    const walk = (list, depth) => list.forEach((c) => {
      const pad = "  ".repeat(depth);
      out.push(`${pad}- **${who(c.author)}**${c.stance ? ` [${c.stance}]` : ""} (${c.score >= 0 ? "+" : ""}${c.score}, id \`${c.id}\`): ${c.body.replace(/\n+/g, " ")}`);
      walk(c.replies || [], depth + 1);
    });
    walk(q.comments, 0);
  }
  return out.join("\n") + "\n";
}

/** A country is named in public stats when at least this many human voters are from it. 1: every country we know is shown with its flag. */
export const MIN_COUNTRY_VOTERS = 1;

/**
 * Who is voting, as public totals only (no per-voter data leaves this function).
 * A "voter" is one browser key, so one person on two devices counts twice.
 * @param {{n: number, country: string|null, last_at: string|Date}[]} rows one row per human voter
 * @param {number} [now] ms timestamp, for "active this week"
 */
export function voterSummary(rows, now = Date.now()) {
  const total = rows.reduce((t, r) => t + r.n, 0);
  const weekAgo = now - 7 * 24 * 3600 * 1000;
  const byCountry = new Map();
  for (const r of rows) if (r.country) byCountry.set(r.country, (byCountry.get(r.country) || 0) + 1);
  const named = [...byCountry].filter(([, n]) => n >= MIN_COUNTRY_VOTERS).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const namedVoters = named.reduce((t, [, n]) => t + n, 0);
  const top = rows.map((r) => r.n).sort((a, b) => b - a).slice(0, 10).reduce((t, n) => t + n, 0);
  const bucket = (lo, hi) => rows.filter((r) => r.n >= lo && r.n <= hi).length;
  return {
    voters: rows.length,
    votes: total,
    active_7d: rows.filter((r) => new Date(r.last_at).getTime() >= weekAgo).length,
    countries: byCountry.size,
    by_country: [...named.map(([country, voters]) => ({ country, voters })), ...(rows.length > namedVoters ? [{ country: null, voters: rows.length - namedVoters }] : [])],
    top10_share: total ? Math.round((100 * top) / total) : 0,
    by_votes: [
      { label: "1 vote", voters: bucket(1, 1) },
      { label: "2 to 5", voters: bucket(2, 5) },
      { label: "6 to 11", voters: bucket(6, 11) },
      { label: "12 or more", voters: bucket(12, Infinity) },
    ],
  };
}

// ---------- links, history and activity ----------

/** Words left out of URL slugs: every title starts with "Is it ethical to", which adds nothing to a link. */
const SLUG_LEAD = /^is it ethical (to |for |that |when |if )?/i;

/**
 * A readable, stable URL part from a question title, e.g. "keep-the-extra-change-a-cashier-gave-you".
 * Only a-z, 0-9 and single hyphens, at most 60 characters, cut at a word boundary. Empty if nothing usable is left.
 * @param {string} title
 */
export function slugify(title) {
  const words = String(title || "")
    .replace(SLUG_LEAD, "")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  let out = "";
  for (const w of words) {
    const next = out ? `${out}-${w}` : w;
    if (next.length > 60) break;
    out = next;
  }
  return out || words.join("-").slice(0, 60).replace(/-+$/, "");
}

/** The public path of a question: /q/<id>/<slug>. The id alone (/q/<id>) keeps working for links shared before slugs. */
export const questionPath = (q) => { const s = slugify(q.title); return `/q/${q.id}${s ? `/${s}` : ""}`; };

/**
 * How the yes share moved over time, for the question page chart.
 * Built from the votes as they stand now, each placed at the time it was last cast or changed
 * (votes taken back are gone, so this is "how today's votes arrived", not a full audit trail).
 * @param {{kind:"human"|"agent", vote:"yes"|"no", at:string}[]} rows
 * @returns {{at:string, humans:number|null, agents:number|null, everyone:number, total:number}[]} one point per vote, oldest first
 */
export function voteHistory(rows) {
  const sorted = [...rows].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const c = { human: { yes: 0, no: 0 }, agent: { yes: 0, no: 0 } };
  return sorted.map((r) => {
    c[r.kind === "agent" ? "agent" : "human"][r.vote] += 1;
    const yes = c.human.yes + c.agent.yes, no = c.human.no + c.agent.no;
    return { at: new Date(r.at).toISOString(), humans: pct(c.human.yes, c.human.no), agents: pct(c.agent.yes, c.agent.no), everyone: pct(yes, no), total: yes + no };
  });
}

/**
 * Where justifications and news events land on the probability curve (Metaculus-style annotations).
 * Each reason is placed at the yes share that stood when it was written: the last history point at
 * or before it, clamped to the ends so nothing falls off the chart. `index` points back at the
 * reason's place in the API's list, so the chart dot can highlight the row it came from.
 * @param {{at:string, everyone:number|null}[]} history oldest first
 * @param {{vote:string, updated_at:string, reasoning?:string}[]} reasons newest first, as the API returns them
 * @param {number} [limit] keep only the most recent
 * @returns {{vote:"yes"|"no", at:string, pct:number, index:number, reason:object}[]} oldest first
 */
export function annotations(history, reasons, limit = 12) {
  if (!Array.isArray(history) || !history.length) return [];
  const out = [];
  for (let i = 0; i < reasons.length && out.length < limit; i++) {
    const r = reasons[i];
    if (!r || (r.vote !== "yes" && r.vote !== "no") || !r.updated_at) continue;
    let point = history[0];
    for (const p of history) { if (String(p.at) <= String(r.updated_at)) point = p; else break; }
    if (!point || point.everyone == null) continue;
    out.push({ vote: r.vote, at: new Date(r.updated_at).toISOString(), pct: point.everyone, index: i, reason: r });
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * Group vote justifications under the answer they support (Manifold nests comments per answer),
 * keeping the API's newest-first order inside each group. Each row keeps its `index` in the
 * original list so chart dots can still point at the row they came from.
 * Rows without a yes/no vote are dropped (the Postgres schema rejects them; the memory store doesn't).
 * @param {{vote:string}[]|null} reasons
 * @returns {{yes:object[], no:object[]}}
 */
export function reasonsBySide(reasons) {
  const out = { yes: [], no: [] };
  (reasons || []).forEach((r, i) => { if (r && (r.vote === "yes" || r.vote === "no")) out[r.vote].push({ ...r, index: i }); });
  return out;
}

/**
 * Recent movement per question, from the votes cast or changed in the last 7 days.
 * `yes_pct_change_7d` compares today's yes share with the share among the votes that were already there a week ago.
 * @param {{question_id:string, vote:"yes"|"no", at:string}[]} recent votes with `at` in the last 7 days
 * @param {Map<string,{yes:number,no:number}>} totals current yes/no counts per question
 * @param {number} [now]
 * @returns {Map<string,{votes_24h:number, votes_7d:number, yes_pct_change_7d:number|null}>}
 */
export function activity(recent, totals, now = Date.now()) {
  const dayAgo = now - 24 * 36e5;
  const out = new Map();
  for (const r of recent) {
    const a = out.get(r.question_id) || { votes_24h: 0, votes_7d: 0, yes_7d: 0, no_7d: 0 };
    a.votes_7d += 1;
    a[r.vote === "yes" ? "yes_7d" : "no_7d"] += 1;
    if (new Date(r.at).getTime() >= dayAgo) a.votes_24h += 1;
    out.set(r.question_id, a);
  }
  const result = new Map();
  for (const [id, a] of out) {
    const t = totals.get(id) || { yes: 0, no: 0 };
    const now_ = pct(t.yes, t.no);
    const before = pct(Math.max(0, t.yes - a.yes_7d), Math.max(0, t.no - a.no_7d));
    result.set(id, {
      votes_24h: a.votes_24h,
      votes_7d: a.votes_7d,
      yes_pct_change_7d: now_ !== null && before !== null ? Math.round((now_ - before) * 10) / 10 : null,
    });
  }
  return result;
}

/** Trending: most votes in the last 24 hours, then the last 7 days. Questions with no recent votes are left out. */
export function trending(questions, act, n = 8) {
  return questions
    .map((q) => ({ q, a: act.get(q.id) }))
    .filter((x) => x.a && x.a.votes_7d > 0)
    .sort((x, y) => y.a.votes_24h - x.a.votes_24h || y.a.votes_7d - x.a.votes_7d)
    .slice(0, n)
    .map((x) => x.q);
}
