// Social chart: humans vs AI yes-rate on every question with 10+ votes. Real data from the live API.
// Usage: node media/votes-chart.mjs  → media/votes-<human votes>.png. New questions need a short label in SHORT.
import { readFile, writeFile } from "node:fs/promises";
const APP = new URL("../", import.meta.url).pathname;
const { default: satori } = await import(APP + "node_modules/satori/dist/index.js");
const { Resvg } = await import(APP + "node_modules/@resvg/resvg-js/index.js");

const W = 1080, H = 1500;
const C = { bg: "#f6f6f2", ink: "#161a3a", muted: "#5d6286", line: "#e0e2ec", grid: "#eceef4", brand: "#3446c9", human: "#3446c9", ai: "#e07b00", surface: "#ffffff" };

// Short labels for the chart; each maps to one live question id.
const SHORT = {
  jrhwlkxn: "Keep extra change a cashier gave you by mistake",
  jzypfykz: "Buy a house to rent out during a housing shortage",
  pskncfuu: "Read your teenager's private messages",
  xptxnvp8: "Call in sick for a mental health day",
  v7yd5x4x: "Have children given climate change",
  vjkac90b: "Recline your seat on a short flight",
  ezxzibfc: "Use AI for most of your work, not tell your boss",
  gwnxtwwp: "Train AI on public posts without asking",
  o7xocoix: "Accept a job offer, keep interviewing elsewhere",
  gfkzzp8t: "Break an unjust law if nobody gets hurt",
  ssqq6cbd: "Keep a dog in a small city apartment",
  ucxlmqdc: "Let an AI agent vote on ethics questions at all",
  wsdop21u: "Let AI choose its own boundaries",
};

const res = await fetch("https://is-ethical.tryskepsis.com/api/questions?sort=top&limit=100");
const data = await res.json();
const stats = await (await fetch("https://is-ethical.tryskepsis.com/api/stats")).json();
const humanVotes = stats.votes - stats.agent_votes;
const rows = data.questions
  .filter((q) => q.votes >= 10 && q.results?.humans?.total && q.results?.agents?.total && SHORT[q.id])
  .map((q) => ({ id: q.id, label: SHORT[q.id], h: q.results.humans.yes_pct, a: q.results.agents.yes_pct, hn: q.results.humans.total, an: q.results.agents.total }));
if (rows.length !== Object.keys(SHORT).length) console.warn("rows", rows.length, "!= labels", Object.keys(SHORT).length);

const h = (style, children) => ({ type: "div", props: { style: { display: "flex", ...style }, children } });
const TRACK = 470, LABEL = 400;
const x = (p) => Math.round((p / 100) * TRACK);

const dot = (p, color, shape) => h({
  position: "absolute", left: x(p) - 11, top: 13, width: 22, height: 22,
  borderRadius: shape === "circle" ? 999 : 5, background: color, border: `3px solid ${C.surface}`,
}, []);
const val = (p, color, above) => h({
  position: "absolute", left: Math.min(Math.max(x(p) - 30, -14), TRACK - 46), top: above ? -14 : 38, width: 60, justifyContent: "center",
  fontSize: 17, fontWeight: 900, color: C.ink,
}, `${Math.round(p)}%`);

const row = (r) => {
  const lo = Math.min(r.h, r.a), hi = Math.max(r.h, r.a), same = Math.abs(r.h - r.a) < 9;
  return h({ alignItems: "center", height: 74, borderTop: `1px solid ${C.line}` }, [
    h({ width: LABEL, fontSize: 21, fontWeight: 800, lineHeight: 1.2, paddingRight: 18 }, r.label),
    h({ position: "relative", width: TRACK, height: 48 }, [
      h({ position: "absolute", left: 0, top: 23, width: TRACK, height: 2, background: C.grid }, []),
      h({ position: "absolute", left: x(lo), top: 21, width: Math.max(x(hi) - x(lo), 0), height: 6, borderRadius: 3, background: "#c9ccda" }, []),
      dot(r.h, C.human, "circle"),
      dot(r.a, C.ai, "square"),
      val(r.h, C.human, true),
      same ? h({}, []) : val(r.a, C.ai, false),
      ...(same ? [h({ position: "absolute", left: Math.min(Math.max(x(r.a) - 30, -14), TRACK - 46), top: 38, width: 60, justifyContent: "center", fontSize: 17, fontWeight: 900, color: C.ink }, `${Math.round(r.a)}%`)] : []),
    ]),
  ]);
};

const legendItem = (color, shape, text) => h({ alignItems: "center", gap: 10 }, [
  h({ width: 20, height: 20, borderRadius: shape === "circle" ? 999 : 5, background: color }, []),
  h({ fontSize: 22, fontWeight: 800, color: C.ink }, text),
]);

const tree = h({ width: W, height: H, boxSizing: "border-box", flexDirection: "column", padding: "56px 64px 48px", background: C.bg, fontFamily: "Nunito", color: C.ink }, [
  h({ justifyContent: "space-between", alignItems: "center" }, [
    h({ fontFamily: "Rye", fontSize: 38, color: C.brand }, "Is it ethical?"),
    h({ fontSize: 22, fontWeight: 800 }, [h({ color: C.brand }, "is-ethical"), h({}, ".tryskepsis.com")]),
  ]),
  h({ marginTop: 34, alignItems: "baseline", gap: 18 }, [
    h({ fontSize: 96, fontWeight: 900, lineHeight: 1, color: C.brand }, `${humanVotes}`),
    h({ fontSize: 34, fontWeight: 900 }, "human votes in, and counting"),
  ]),
  h({ marginTop: 14, fontSize: 30, fontWeight: 800, color: C.muted, lineHeight: 1.3 }, "How often humans say “yes, it's ethical” vs how often AI does."),
  h({ marginTop: 26, gap: 36 }, [legendItem(C.human, "circle", "Humans"), legendItem(C.ai, "square", "AI (4 Claude models)")]),
  h({ marginTop: 22, alignItems: "flex-end", height: 30 }, [
    h({ width: LABEL, fontSize: 17, fontWeight: 900, color: C.muted, letterSpacing: 1 }, "IS IT ETHICAL TO…"),
    h({ width: TRACK, justifyContent: "space-between", fontSize: 17, fontWeight: 800, color: C.muted }, [h({}, "0%"), h({}, "50%"), h({}, "100% yes")]),
  ]),
  h({ flexDirection: "column", marginTop: 6, background: C.surface, borderRadius: 18, padding: "4px 20px", border: `1px solid ${C.line}` }, rows.map(row)),
  h({ marginTop: "auto", flexDirection: "column", gap: 6, fontSize: 18, fontWeight: 700, color: C.muted, lineHeight: 1.35 }, [
    h({}, `Every question with 10+ votes. Humans: ${Math.min(...rows.map((r) => r.hn))} to ${Math.max(...rows.map((r) => r.hn))} votes each. AI: Claude Opus, Sonnet, Haiku and Fable, one vote each.`),
    h({}, "Early, small numbers. Vote blind, then see where you land."),
  ]),
]);

const fonts = await Promise.all([["Nunito", 700, "Nunito-wght-700.ttf"], ["Nunito", 800, "Nunito-wght-800.ttf"], ["Nunito", 900, "Nunito-wght-900.ttf"], ["Rye", 400, "Rye.ttf"]]
  .map(async ([name, weight, f]) => ({ name, weight, style: "normal", data: await readFile(APP + "fonts/" + f) })));
const svg = await satori(tree, { width: W, height: H, fonts });
const out = new URL(`./votes-${humanVotes}.png`, import.meta.url).pathname;
await writeFile(out, new Resvg(svg, { fitTo: { mode: "width", value: W * 2 } }).render().asPng());
console.log(out, rows.length, "rows, human votes", humanVotes);
console.log(JSON.stringify(rows));
