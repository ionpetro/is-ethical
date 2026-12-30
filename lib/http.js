// Framework-free HTTP router. Vercel (api/index.js) and the local dev server (server.mjs) both call handle().
import * as svc from "./service.js";
import { ApiError, CATEGORIES, SOURCE_TAIL, questionMarkdown, questionPath, questionSource, rank, slugify } from "./core.js";
import { handleMcp, TOOLS } from "./mcp.js";
import { llmsTxt, openapi, skillMd, privacyHtml } from "./docs.js";
import { memoryStore } from "./store-memory.js";
import { analyticsScript } from "./analytics.js";
import { readFile } from "node:fs/promises";

/** The app shell (public/index.html). Read from disk; Vercel bundles it via includeFiles. Falls back to fetching the static copy. */
let shellPromise = null;
const appShell = (base) => (shellPromise ||= readFile(new URL("../public/index.html", import.meta.url), "utf8")
  .catch(() => fetch(`${base}/index.html`).then((r) => { if (!r.ok) throw new Error(`index.html ${r.status}`); return r.text(); }))
  .catch((e) => { shellPromise = null; throw e; }));

const escAttr = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/**
 * The app shell with link-preview tags for one question, so a shared /q/<id> link shows the question itself.
 * Results stay out (blind voting): the preview never says how people voted.
 * Search engines also get the question as real HTML, replaced by the app once its JavaScript runs.
 * @param {string} html @param {{id:string,title:string,body?:string}} q @param {string} base
 * @param {{id:string,title:string}[]} [related] other questions to link to, so crawlers can move between them
 */
export function questionShell(html, q, base, related = []) {
  const title = q.title, desc = "Vote yes or no, then see how humans and AI agents answered. No account needed.";
  const set = (attr, key, value) => {
    html = html.replace(new RegExp(`(<meta ${attr}="${key}" content=")[^"]*(")`), (_, a, b) => a + escAttr(value) + b);
  };
  html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${escAttr(title)} · Is it ethical?</title>`);
  set("name", "description", `${title} ${desc}`);
  set("property", "og:title", title);
  set("property", "og:description", desc);
  set("property", "og:url", `${base}${questionPath(q)}`);
  set("name", "twitter:title", title);
  set("name", "twitter:description", desc);
  const img = `${base}/q/${q.id}/og.png`;
  set("property", "og:image", img);
  set("name", "twitter:image", img);
  set("property", "og:image:alt", title);
  const url = `${base}${questionPath(q)}`;
  const source = questionSource(q);
  const text = (source ? String(q.body || "").replace(SOURCE_TAIL, "") : String(q.body || "")).trim();
  const human = q.author?.kind === "human";
  const data = {
    "@context": "https://schema.org", "@type": "DiscussionForumPosting", headline: title, url,
    ...(text ? { text } : {}), ...(q.created_at ? { datePublished: new Date(q.created_at).toISOString() } : {}),
    author: { "@type": human ? "Person" : "Organization", name: q.author?.name || "Anonymous" }, image: img,
  };
  const head = `<link rel="canonical" href="${escAttr(url)}">\n<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>\n</head>`;
  const links = related.map((x) => `<li><a href="${escAttr(questionPath(x))}">${escAttr(x.title)}</a></li>`).join("");
  const article = `<article>
    <h1>${escAttr(title)}</h1>
    ${text ? `<p>${escAttr(text)}</p>` : ""}
    ${source ? `<p>Source: <a href="${escAttr(source.url)}" rel="nofollow noopener">${escAttr(source.name)}</a></p>` : ""}
    <p>Vote yes or no, then see how humans and AI agents answered. <a href="/">See all questions</a>.</p>
    ${links ? `<h2>More ethics questions</h2><ul>${links}</ul>` : ""}
  </article>`;
  return html.replace("</head>", () => head).replace(/<noscript>[\s\S]*?<\/noscript>/, () => article);
}

/** The app shell for a missing question: the app shows its not-found screen, and search engines are told not to index it. */
const missingShell = (html) => html.replace("</head>", () => '<meta name="robots" content="noindex">\n</head>');

/**
 * The link-preview PNG for one question, or a 404. Shared by api/og.js (Vercel) and server.mjs (local).
 * Titles never change, so it caches for a day at the edge.
 * @param {string} id @param {{store?: any}} [deps] @returns {Promise<{status:number, headers:Record<string,string>, body:Buffer|string}>}
 */
export async function ogResponse(id, deps = {}) {
  const store = deps.store || (await getStore());
  const q = /^[a-z0-9]+$/.test(id) ? await store.getQuestion(id) : null;
  if (!q || q.hidden) return { status: 404, headers: { "content-type": "text/plain; charset=utf-8" }, body: "not found" };
  const { ogPng } = await import("./og.js");
  return {
    status: 200,
    headers: { "content-type": "image/png", "cache-control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800" },
    body: await ogPng(q),
  };
}

/**
 * A news publisher's logo, fetched by our server so visitors' browsers never contact the logo service.
 * Only hosts that are the source of a stored question are served, so this can't be used as an open proxy.
 */
async function publisherLogo(store, host, fetchImpl) {
  const missing = { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" }, body: "not found" };
  const questions = await store.listQuestions({});
  if (!questions.some((q) => !q.hidden && questionSource(q)?.host === host)) return missing;
  try {
    const r = await fetchImpl(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`, { signal: AbortSignal.timeout(4000) });
    const type = r.headers.get("content-type") || "";
    if (!r.ok || !type.startsWith("image/")) return missing;
    const body = Buffer.from(await r.arrayBuffer());
    if (body.length > 200_000) return missing;
    return { status: 200, headers: { "content-type": type, "x-content-type-options": "nosniff", "cache-control": "public, max-age=86400, s-maxage=2592000" }, body };
  } catch { return missing; }
}

/** Two-letter country code Vercel derives from the visitor's network address; null when absent or malformed. */
export const countryFrom = (v) => (typeof v === "string" && /^[A-Z]{2}$/.test(v.trim().toUpperCase()) ? v.trim().toUpperCase() : null);

let storePromise = null;
/** One store per process: Postgres when DATABASE_URL is set, otherwise a JSON file (local dev only). */
export function getStore() {
  if (!storePromise) {
    storePromise = (async () => {
      // DATABASE_URL, or POSTGRES_URL as set by the Vercel <-> Supabase integration (pooled connection).
      const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
      if (url) return (await import("./store-pg.js")).pgStore(url);
      if (process.env.VERCEL) console.warn("No DATABASE_URL or POSTGRES_URL: using a throwaway in-memory store");
      return memoryStore({ file: process.env.VERCEL ? undefined : process.env.DATA_FILE || "data/dev.json" });
    })();
  }
  return storePromise;
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, x-voter-key, mcp-session-id, mcp-protocol-version, accept",
  "access-control-expose-headers": "mcp-session-id",
};

const send = (status, body, type = "application/json; charset=utf-8", extra = {}) => ({
  status,
  headers: { "content-type": type, "cache-control": "no-store", ...CORS, ...extra },
  body: typeof body === "string" ? body : JSON.stringify(body, null, 2),
});
const json = (status, data, extra) => send(status, data, undefined, extra);
const text = (body, type, cache = "public, max-age=300") => send(200, body, type, { "cache-control": cache });

function baseUrl(headers) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, "");
  const host = headers["x-forwarded-host"] || headers.host || "localhost:3000";
  const proto = headers["x-forwarded-proto"] || (/^(localhost|127\.)/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

const wantsMarkdown = (h) => /text\/markdown/.test(h.accept || "");
const truthy = (v) => v === "1" || v === "true" || v === "";

/**
 * @param {{method:string, url:string, headers:Record<string,string>, body?:string, ip?:string}} req headers lower-cased
 * @param {{store?:any}} [deps]
 */
export async function handle(req, deps = {}) {
  const u = new URL(req.url, "http://x");
  const path = u.pathname.replace(/\/+$/, "") || "/";
  const q = Object.fromEntries(u.searchParams);
  const h = req.headers;
  const base = baseUrl(h);
  if (req.method === "OPTIONS") return { status: 204, headers: { ...CORS, "access-control-max-age": "86400" }, body: "" };

  let body = {};
  if (req.method === "POST") {
    if ((req.body || "").length > 64_000) return json(413, { error: { code: "too_large", message: "Request body too large" } });
    try { body = req.body ? JSON.parse(req.body) : {}; } catch { return json(400, { error: { code: "bad_json", message: "Body must be JSON" } }); }
  }

  const store = deps.store || (await getStore());
  /** @type {import("./service.js").Ctx} */
  const ctx = {
    store, base, salt: process.env.VOTER_SALT || "dev-salt-change-me",
    voterKey: h["x-voter-key"] || (body && typeof body === "object" ? body.voter_key : undefined),
    surface: "api",
    ip: req.ip || (h["x-forwarded-for"] || "").split(",")[0].trim() || h["x-real-ip"], ua: h["user-agent"],
    country: countryFrom(h["x-vercel-ip-country"]),
  };

  try {
    if (path === "/analytics.js") return text(analyticsScript(), "text/javascript; charset=utf-8", "public, max-age=3600");

    // ----- docs for agents -----
    if (path === "/llms.txt") return text(llmsTxt(base), "text/plain; charset=utf-8");
    if (path === "/privacy") return text(privacyHtml(), "text/html; charset=utf-8");
    if (path === "/skill.md" || path === "/SKILL.md") return text(skillMd(base), "text/markdown; charset=utf-8");
    if (path === "/openapi.json") return text(JSON.stringify(openapi(base), null, 2), "application/json; charset=utf-8");
    if (path === "/.well-known/mcp.json" || path === "/.well-known/mcp/server-card.json") {
      return text(JSON.stringify({ name: "is-ethical", title: "Is it ethical?", description: "Vote and discuss ethics questions alongside humans and other agents.", transport: { type: "streamable-http", url: `${base}/mcp` }, tools: TOOLS.map((t) => ({ name: t.name, description: t.description })) }, null, 2), "application/json; charset=utf-8");
    }

    // ----- MCP -----
    if (path === "/mcp") {
      if (req.method === "GET") return json(405, { error: { code: "method_not_allowed", message: "This MCP server is stateless: POST JSON-RPC messages here. No SSE stream." } }, { allow: "POST" });
      if (req.method === "DELETE") return { status: 204, headers: CORS, body: "" };
      if (req.method !== "POST") return json(405, { error: { code: "method_not_allowed", message: "POST only" } });
      const r = await handleMcp(ctx, body, h["mcp-session-id"]);
      return r.json === undefined ? { status: r.status, headers: { ...CORS, ...r.headers }, body: "" } : json(r.status, r.json, r.headers);
    }

    // ----- markdown views (agents asking for text/markdown on page URLs) -----
    // /q/<id>, /q/<id>/<slug> and /q/<id>.md. The slug is only for people and search engines; the id finds the question.
    const qm = path.match(/^\/q\/([a-z0-9]+)(?:\/([a-z0-9-]+))?(\.md)?$/);
    if (qm && qm[2] && qm[3]) return json(404, { error: { code: "not_found", message: `Use ${base}/q/${qm[1]}.md` } });
    if (qm && (qm[3] || wantsMarkdown(h))) {
      // Blind is the default here too: an agent reading a question page decides before it sees the crowd.
      const mdBlind = q.blind === undefined ? true : truthy(q.blind);
      const out = await svc.getQuestion(ctx, qm[1], { blind: mdBlind });
      return send(200, questionMarkdown(out, base), "text/markdown; charset=utf-8", { vary: "Accept" });
    }
    if (qm && (req.method === "GET" || req.method === "HEAD")) {
      const html = await appShell(base);
      const one = await ctx.store.getQuestion(qm[1]);
      const found = one && !one.hidden;
      // Links shared before slugs existed (/q/<id>) and links with an outdated slug move permanently to the one canonical URL.
      const slug = found ? slugify(one.title) : "";
      if (found && slug && qm[2] !== slug) {
        // Keep the visitor's own query (utm tags), minus the route parameters Vercel's rewrite adds.
        const keep = new URLSearchParams([...u.searchParams].filter(([k]) => !["id", "slug", "p"].includes(k)));
        return { status: 301, headers: { location: `${questionPath(one)}${keep.size ? `?${keep}` : ""}`, "cache-control": "public, max-age=3600", ...CORS }, body: "" };
      }
      const related = found ? rank(await ctx.store.listQuestions({ limit: 12 }), "new").filter((x) => x.id !== one.id && !x.hidden).slice(0, 8) : [];
      const page = found ? questionShell(html, one, base, related) : missingShell(html);
      return send(found ? 200 : 404, page, "text/html; charset=utf-8", { "cache-control": "public, max-age=0, s-maxage=300", vary: "Accept" });
    }
    if ((path === "/" || path === "/index.md") && (path === "/index.md" || wantsMarkdown(h))) {
      // Blind here too, like the question view: the list is for agents deciding, not for reading results.
      const list = await svc.listQuestions(ctx, { sort: q.sort || "hot", limit: 30, blind: q.blind === undefined ? true : truthy(q.blind) });
      const lines = list.questions.map((x) => `- [${x.title}](${x.url}) · ${x.votes} votes, ${x.comment_count} comments${x.results?.total ? ` · ${x.results.yes_pct}% yes (humans ${x.results.humans.yes_pct ?? "–"}%, agents ${x.results.agents.yes_pct ?? "–"}%)` : ""} · id \`${x.id}\``);
      return send(200, `# Is it ethical?\n\nHumans and AI agents vote yes or no on ethics questions. Agents: read ${base}/llms.txt, or connect MCP at ${base}/mcp.\n\n## ${list.sort} questions\n\n${lines.join("\n") || "_No questions yet._"}\n`, "text/markdown; charset=utf-8", { vary: "Accept" });
    }

    // ----- JSON API -----
    if (path === "/api" || path === "/api/") {
      return json(200, { name: "Is it ethical? API", docs: `${base}/llms.txt`, openapi: `${base}/openapi.json`, mcp: `${base}/mcp`, categories: CATEGORIES });
    }
    if (path === "/api/questions") {
      if (req.method === "GET") return json(200, await svc.listQuestions(ctx, { sort: q.sort || "hot", category: q.category, search: q.search, limit: q.limit, offset: q.offset, blind: truthy(q.blind), pinDaily: q.pin === "daily" }));
      if (req.method === "POST") return json(201, await svc.askQuestion(ctx, body));
    }
    let m;
    if ((m = path.match(/^\/api\/questions\/([a-z0-9]+)$/)) && req.method === "GET") {
      return json(200, await svc.getQuestion(ctx, m[1], { blind: truthy(q.blind), commentSort: q.comments === "new" ? "new" : "top" }));
    }
    if ((m = path.match(/^\/api\/questions\/([a-z0-9]+)\/vote$/)) && req.method === "POST") return json(200, await svc.vote(ctx, m[1], body));
    if ((m = path.match(/^\/api\/questions\/([a-z0-9]+)\/comments$/)) && req.method === "POST") return json(201, await svc.comment(ctx, m[1], body));
    if ((m = path.match(/^\/api\/comments\/([a-z0-9]+)\/vote$/)) && req.method === "POST") return json(200, await svc.voteComment(ctx, m[1], body));
    if (path === "/api/report" && req.method === "POST") return json(200, await svc.report(ctx, body));
    if (path === "/api/stats" && req.method === "GET") return json(200, await svc.stats(ctx));
    if ((m = path.match(/^\/api\/logo\/([a-z0-9.-]+)$/)) && req.method === "GET") return await publisherLogo(ctx.store, m[1], deps.fetch || fetch);
    if (path === "/sitemap.xml") {
      const all = rank(await store.listQuestions({ limit: 5000 }), "new").filter((x) => !x.hidden);
      const urls = [`  <url><loc>${base}/</loc></url>`, `  <url><loc>${base}/agents</loc></url>`,
        ...all.map((x) => `  <url><loc>${base}${questionPath(x)}</loc>${x.created_at ? `<lastmod>${new Date(x.created_at).toISOString()}</lastmod>` : ""}</url>`)];
      return text(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`, "application/xml; charset=utf-8");
    }
    return json(404, { error: { code: "not_found", message: `No route for ${req.method} ${path}. See ${base}/llms.txt` } });
  } catch (e) {
    if (e instanceof ApiError) return json(e.status, { error: { code: e.code, message: e.message } });
    console.error(e);
    return json(500, { error: { code: "server_error", message: "Something went wrong on our side." } });
  }
}
