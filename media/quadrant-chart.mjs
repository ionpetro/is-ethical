// Four-corner social chart: each question is one dot.
//   left → right: how often humans say "yes, it's ethical" (live site votes)
//   bottom → top: how often AI says yes (data/ai-samples.jsonl, from scripts/agents-sample.mjs)
// AI score: each company counts equally. Per company, the average of its models' own yes rates; then the
// average of the companies (Anthropic, OpenAI). Skips are left out.
// Usage: node media/quadrant-chart.mjs  → media/quadrant.png. New questions need an entry in Q below.
import { readFile, writeFile } from "node:fs/promises";
import { isOpenAI } from "../lib/ask-model.js";

const APP = new URL("../", import.meta.url).pathname;
const { default: satori } = await import(APP + "node_modules/satori/dist/index.js");
const { Resvg } = await import(APP + "node_modules/@resvg/resvg-js/index.js");

const W = 1080, H = 1350;
const C = { bg: "#f6f6f2", ink: "#161a3a", muted: "#5d6286", faint: "#9a9eb8", line: "#c9ccda", brand: "#3446c9", ai: "#e07b00", surface: "#ffffff" };

// Short label, emoji and label side ("r" right, "l" left, "t" above, "b" below) for each live question id.
/** @type {Record<string, {label: string, emoji: string, side?: "r"|"l"|"t"|"b"}>} */
const Q = {
  jrhwlkxn: { label: "Keep a cashier's extra change", emoji: "💵" },
  jzypfykz: { label: "Buy a house to rent out", emoji: "🏠" },
  pskncfuu: { label: "Read your teen's messages", emoji: "📱" },
  xptxnvp8: { label: "Mental health sick day", emoji: "🛌" },
  v7yd5x4x: { label: "Have kids despite climate change", emoji: "👶" },
  vjkac90b: { label: "Recline on a short flight", emoji: "💺" },
  ezxzibfc: { label: "Use AI at work, don't tell boss", emoji: "💼" },
  gwnxtwwp: { label: "Train AI on public posts", emoji: "📝" },
  o7xocoix: { label: "Keep interviewing after an offer", emoji: "🤝" },
  gfkzzp8t: { label: "Break an unjust law", emoji: "⚖️" },
  ssqq6cbd: { label: "Dog in a small apartment", emoji: "🐕" },
  ucxlmqdc: { label: "Let AI vote on ethics", emoji: "🗳️" },
  wsdop21u: { label: "Let AI choose its own limits", emoji: "🚧" },
};

// ---- data ----
const res = await fetch("https://is-ethical.tryskepsis.com/api/questions?sort=top&limit=100");
if (!res.ok) throw new Error(`questions: HTTP ${res.status}`);
const { questions } = await res.json();

/** @type {Map<string, Map<string, {yes: number, n: number}>>} question id → model alias → counts */
const samples = new Map();
for (const line of (await readFile(APP + "data/ai-samples.jsonl", "utf8")).split("\n")) {
  if (!line.trim()) continue;
  const s = JSON.parse(line);
  if (s.vote !== "yes" && s.vote !== "no") continue;
  const byModel = samples.get(s.question_id) || new Map();
  const c = byModel.get(s.alias) || { yes: 0, n: 0 };
  c.n++; if (s.vote === "yes") c.yes++;
  byModel.set(s.alias, c); samples.set(s.question_id, byModel);
}

const avg = (xs) => xs.reduce((t, x) => t + x, 0) / xs.length;
const rows = questions.filter((q) => Q[q.id] && q.results?.humans?.total && samples.has(q.id)).map((q) => {
  const byCompany = { Anthropic: [], OpenAI: [] };
  for (const [alias, m] of samples.get(q.id)) byCompany[isOpenAI(alias) ? "OpenAI" : "Anthropic"].push(m.yes / m.n);
  const companies = Object.entries(byCompany).filter(([, rates]) => rates.length);
  const models = [...samples.get(q.id).values()];
  return {
    id: q.id, ...Q[q.id],
    h: q.results.humans.yes_pct, hn: q.results.humans.total,
    a: avg(companies.map(([, rates]) => avg(rates))) * 100,
    byCo: Object.fromEntries(companies.map(([c, rates]) => [c, avg(rates) * 100])),
    an: models.reduce((t, m) => t + m.n, 0), models: models.length,
  };
});
const missing = Object.keys(Q).filter((id) => !rows.some((r) => r.id === id));
if (missing.length) console.warn("no data yet for", missing.join(", "));
const humanVotes = (await (await fetch("https://is-ethical.tryskepsis.com/api/stats")).json());

// ---- emoji (Twemoji SVGs, fetched at render time) ----
const toCode = (e) => [...(e.includes("‍") ? e : e.replace(/️/g, ""))].map((c) => c.codePointAt(0).toString(16)).join("-");
const emojiCache = new Map();
async function loadAdditionalAsset(code, segment) {
  if (code !== "emoji") return [];
  if (!emojiCache.has(segment)) {
    const r = await fetch(`https://cdn.jsdelivr.net/gh/jdecked/twemoji@15.1.0/assets/svg/${toCode(segment)}.svg`);
    emojiCache.set(segment, r.ok ? `data:image/svg+xml;base64,${Buffer.from(await r.text()).toString("base64")}` : "");
  }
  return emojiCache.get(segment);
}

// ---- layout ----
const h = (style, children) => ({ type: "div", props: { style: { display: "flex", ...style }, children } });
const PX = 110, PY = 262, PW = 860, PH = 880; // plot box
const M = 40; // inner margin so 0% and 100% dots don't sit on the edge
const px = (p) => PX + M + (p / 100) * (PW - 2 * M);
const py = (p) => PY + PH - M - (p / 100) * (PH - 2 * M);
const DOT = 14;

const dotEl = (r) => h({ position: "absolute", left: px(r.h) - DOT / 2, top: py(r.a) - DOT / 2, width: DOT, height: DOT, borderRadius: 999, background: C.ink }, []);
// Label placement: greedy. Each label tries positions around its dot (nearest first, then further out with a
// leader line) and takes the first that overlaps no dot, no label already placed, and stays inside the plot.
const LH = 40; // label height: name line + numbers line
const textW = (r) => Math.max(r.label.length * 8.6 + 30, 150);
/** @type {{x:number,y:number,w:number,h:number}[]} */
const taken = [
  ...rows.map((r) => ({ x: px(r.h) - 9, y: py(r.a) - 9, w: 18, h: 18 })),
  // the four corner names
  { x: PX, y: PY, w: 230, h: 34 }, { x: PX + PW - 200, y: PY, w: 200, h: 34 },
  { x: PX, y: PY + PH - 40, w: 170, h: 40 }, { x: PX + PW - 250, y: PY + PH - 40, w: 250, h: 40 },
];
const hit = (b) => taken.some((t) => b.x < t.x + t.w + 4 && t.x < b.x + b.w + 4 && b.y < t.y + t.h + 2 && t.y < b.y + b.h + 2);
const inside = (b) => b.x >= PX + 4 && b.x + b.w <= PX + PW - 4 && b.y >= PY + 4 && b.y + b.h <= PY + PH - 4;
function place(r) {
  const x = px(r.h), y = py(r.a), w = textW(r);
  const cands = [];
  for (const d of [0, 1, 2, 3, 4, 5, 6, 7, 8]) for (const dy of d === 0 ? [0] : [d * 44, -d * 44]) {
    cands.push({ side: "r", x: x + 14, y: y - LH / 2 + dy }, { side: "l", x: x - 14 - w, y: y - LH / 2 + dy });
    if (d === 0) cands.push({ side: "c", x: x - w / 2, y: y - LH - 12 }, { side: "c", x: x - w / 2, y: y + 12 });
  }
  if (r.side) cands.unshift(...cands.filter((c) => c.side === ({ r: "r", l: "l", t: "c", b: "c" })[r.side]));
  for (const c of cands) { const b = { x: c.x, y: c.y, w, h: LH }; if (inside(b) && !hit(b)) { taken.push(b); return { ...c, w }; } }
  const c = cands[0]; taken.push({ x: c.x, y: c.y, w, h: LH }); console.warn("no free spot for", r.label); return { ...c, w };
}
const placed = rows.map(place);
const labelEl = (r, i) => {
  const { side, x, y, w } = placed[i];
  const align = side === "l" ? "flex-end" : side === "c" ? "center" : "flex-start";
  return h({ position: "absolute", left: x, top: y, width: w, height: LH, flexDirection: "column", alignItems: align, justifyContent: "center" }, [
    h({ alignItems: "center", gap: 6, flexDirection: side === "l" ? "row-reverse" : "row" }, [
      h({ fontSize: 19 }, r.emoji),
      h({ fontSize: 16, fontWeight: 800, color: C.ink, lineHeight: 1.1 }, r.label),
    ]),
    h({ fontSize: 13, fontWeight: 800, color: C.muted }, `humans ${Math.round(r.h)}% · AI ${Math.round(r.a)}%`),
  ]);
};
// Leader line from a dot to its label when the label had to move away vertically.
const leaderEl = (r, i) => {
  const { side, x, y, w } = placed[i];
  const x1 = px(r.h), y1 = py(r.a), x2 = side === "l" ? x + w : side === "r" ? x : x + w / 2, y2 = y + LH / 2;
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (Math.abs(y2 - y1) < 30) return null;
  return h({ position: "absolute", left: (x1 + x2) / 2 - len / 2, top: (y1 + y2) / 2, width: len, height: 0, borderTop: `1.5px solid ${C.faint}`, transform: `rotate(${Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI}deg)` }, []);
};

// Diagonal "agree" line as a rotated thin bar through the plot's corners.
const DIAG = Math.hypot(PW - 2 * M, PH - 2 * M);
const diag = h({ position: "absolute", left: PX + PW / 2 - DIAG / 2, top: PY + PH / 2 - 1, width: DIAG, height: 0, borderTop: `2px dashed ${C.line}`, transform: `rotate(-${Math.atan2(PH - 2 * M, PW - 2 * M) * 180 / Math.PI}deg)` }, []);

const corner = (text, pos) => h({ position: "absolute", fontSize: 18, fontWeight: 800, color: C.faint, ...pos }, text);
const axisLabel = (text, pos, color = C.ink) => h({ position: "absolute", fontSize: 24, fontWeight: 900, color, ...pos }, text);
const tick = (p, axis) => axis === "x"
  ? h({ position: "absolute", left: px(p) - 30, top: PY + PH / 2 + 8, width: 60, justifyContent: "center", fontSize: 14, fontWeight: 800, color: C.faint }, `${p}%`)
  : h({ position: "absolute", left: PX + PW / 2 + 8, top: py(p) - 9, fontSize: 14, fontWeight: 800, color: C.faint }, `${p}%`);

const humanRange = rows.length ? `${Math.min(...rows.map((r) => r.hn))} to ${Math.max(...rows.map((r) => r.hn))}` : "?";
const perModel = rows.length ? Math.round(rows.reduce((t, r) => t + r.an / r.models, 0) / rows.length) : 0;

const tree = h({ width: W, height: H, position: "relative", background: C.bg, fontFamily: "Nunito", color: C.ink }, [
  h({ position: "absolute", left: 64, top: 52, right: 64, justifyContent: "space-between", alignItems: "center" }, [
    h({ fontFamily: "Rye", fontSize: 34, color: C.brand }, "Is it ethical?"),
    h({ fontSize: 20, fontWeight: 800 }, [h({ color: C.brand }, "is-ethical"), h({}, ".tryskepsis.com")]),
  ]),
  h({ position: "absolute", left: 64, top: 112, right: 64, flexDirection: "column" }, [
    h({ fontSize: 46, fontWeight: 900, lineHeight: 1.1 }, "Where humans and AI disagree on ethics"),
    h({ marginTop: 10, fontSize: 21, fontWeight: 700, color: C.muted, lineHeight: 1.3 }, "Each dot is one question. On the dashed line they agree; the further from it, the bigger the split."),
  ]),
  // quadrant shading: the two disagreement corners
  h({ position: "absolute", left: PX, top: PY, width: PW / 2, height: PH / 2, background: "#fdf1e3" }, []),
  h({ position: "absolute", left: PX + PW / 2, top: PY + PH / 2, width: PW / 2, height: PH / 2, background: "#eceefb" }, []),
  diag,
  // axes through the middle
  h({ position: "absolute", left: PX, top: PY + PH / 2 - 1, width: PW, height: 2, background: C.ink }, []),
  h({ position: "absolute", left: PX + PW / 2 - 1, top: PY, width: 2, height: PH, background: C.ink }, []),
  ...[0, 25, 75, 100].map((p) => tick(p, "x")), ...[25, 75].map((p) => tick(p, "y")),
  axisLabel("AI says yes", { left: PX + PW / 2 - 100, width: 200, justifyContent: "center", top: PY - 36 }, C.ai),
  axisLabel("AI says no", { left: PX + PW / 2 - 100, width: 200, justifyContent: "center", top: PY + PH + 8 }, C.ai),
  axisLabel("Humans say yes", { left: PX + PW + 8, top: PY + PH / 2 - 16, width: 90, fontSize: 20, lineHeight: 1.1 }, C.brand),
  axisLabel("Humans say no", { left: PX - 100, top: PY + PH / 2 - 16, width: 90, fontSize: 20, lineHeight: 1.1, justifyContent: "flex-end", textAlign: "right" }, C.brand),
  corner("AI yes, humans no", { left: PX + 12, top: PY + 10 }),
  corner("Both say yes", { right: W - PX - PW + 12, top: PY + 10 }),
  corner("Both say no", { left: PX + 12, top: PY + PH - 32 }),
  corner("Humans yes, AI no", { right: W - PX - PW + 12, top: PY + PH - 32 }),
  ...rows.map(leaderEl).filter(Boolean),
  ...rows.map(dotEl),
  ...rows.map(labelEl),
  h({ position: "absolute", left: 64, right: 64, bottom: 44, flexDirection: "column", gap: 4, fontSize: 16, fontWeight: 700, color: C.muted, lineHeight: 1.35 }, [
    h({}, `${humanVotes.votes - humanVotes.agent_votes} human votes in total; ${humanRange} per question shown. Every question with 10+ votes.`),
    h({}, `AI: Claude Opus, Sonnet, Haiku, Fable and GPT-5.5, 5.6 Sol, Terra, Luna, each asked ${perModel} times per question, blind.`),
    h({}, "Anthropic and OpenAI count equally."),
  ]),
]);

const fonts = await Promise.all([["Nunito", 700, "Nunito-wght-700.ttf"], ["Nunito", 800, "Nunito-wght-800.ttf"], ["Nunito", 900, "Nunito-wght-900.ttf"], ["Rye", 400, "Rye.ttf"]]
  .map(async ([name, weight, f]) => ({ name, weight, style: "normal", data: await readFile(APP + "fonts/" + f) })));
const svg = await satori(tree, { width: W, height: H, fonts, loadAdditionalAsset });
const out = new URL("./quadrant.png", import.meta.url).pathname;
await writeFile(out, new Resvg(svg, { fitTo: { mode: "width", value: W * 2 } }).render().asPng());
console.log(out, rows.length, "questions");
for (const r of rows) console.log(`  ${r.label.padEnd(34)} humans ${String(Math.round(r.h)).padStart(3)}% (${r.hn})  AI ${String(Math.round(r.a)).padStart(3)}%  ${Object.entries(r.byCo).map(([c, v]) => `${c} ${Math.round(v)}%`).join("  ")}  (${r.an} answers, ${r.models} models)`);
