// directory-here-mcp: public, read-only MCP server (Streamable HTTP, stateless) for directory.here.
// Hand-written JSON-RPC 2.0 handler, no dependencies, no database. Data comes from the site's public feed.

const SITE = "https://directory.here";
const FEED = SITE + "/directories.json";
const SERVER_NAME = "directory.here";
const SERVER_VERSION = "1.0.0";
const SUPPORTED = ["2025-06-18", "2025-03-26", "2024-11-05"];
const CACHE_TTL_MS = 3600 * 1000;
const MAX_BODY = 100000;

const INSTRUCTIONS =
  "directory.here is a directory of directories: about 900 curated lists, catalogs, marketplaces and registries " +
  "(startup lists, AI tool and agent directories, API and MCP registries, job boards, deals, travel, health, education and more). " +
  "Use search_directories to find directories on a topic, get_directory for the full record of one, list_categories to browse sections, " +
  "and random_directories for discovery. All tools are read-only. Every result includes the directory's own URL and its listing page on directory.here. " +
  "To suggest a new directory, call submit_directory_info (nothing is submitted by this server).";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version",
  "Access-Control-Max-Age": "86400",
};

// ---------- data ----------
let mem = null; // { at, data }

async function loadData() {
  const now = Date.now();
  if (mem && now - mem.at < CACHE_TTL_MS) return mem.data;
  const cache = caches.default;
  const key = new Request(FEED);
  try {
    const hit = await cache.match(key);
    if (hit) {
      const data = prep(await hit.json());
      mem = { at: now, data };
      return data;
    }
  } catch (e) { /* fall through to network */ }
  try {
    const res = await fetch(FEED, { headers: { "User-Agent": "directory-here-mcp/" + SERVER_VERSION }, cf: { cacheTtl: 300 } });
    if (!res.ok) throw new Error("feed status " + res.status);
    const text = await res.text();
    const raw = JSON.parse(text);
    try {
      await cache.put(key, new Response(text, { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" } }));
    } catch (e) { /* cache put is best effort */ }
    const data = prep(raw);
    mem = { at: now, data };
    return data;
  } catch (e) {
    if (mem) return mem.data; // serve stale rather than fail
    throw e;
  }
}

function norm(s) { return String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, ""); }
function tokens(s) { return norm(s).split(/[^a-z0-9]+/).filter((t) => t.length > 1 || /\d/.test(t)); }
function urlKey(u) {
  try {
    const x = new URL(/^[a-z]+:\/\//i.test(u) ? u : "https://" + u);
    return (x.hostname.replace(/^www\./, "") + x.pathname.replace(/\/+$/, "")).toLowerCase();
  } catch (e) { return norm(u).replace(/\/+$/, ""); }
}

function prep(raw) {
  const list = (raw.directories || []).map((d) => ({
    d,
    n: norm(d.name),
    nt: tokens(d.name),
    slug: norm(d.slug),
    desc: norm(d.description),
    cat: norm(d.category_name || d.category),
    uk: urlKey(d.url),
  }));
  const bySlug = new Map(list.map((e) => [e.d.slug, e]));
  const byUrl = new Map(list.map((e) => [e.uk, e]));
  const cats = new Map();
  for (const e of list) {
    const c = cats.get(e.d.category) || { slug: e.d.category, name: e.d.category_name || e.d.category, count: 0 };
    c.count++;
    cats.set(e.d.category, c);
  }
  return { list, bySlug, byUrl, cats: [...cats.values()], generated: raw.generated, count: list.length };
}

// ---------- shaping ----------
function summary(d) {
  const o = {
    slug: d.slug,
    name: d.name,
    url: d.url,
    description: d.description,
    category: d.category,
    category_name: d.category_name,
    audience: d.audience,
    has_api: d.has_api === true ? true : null,
    tier: d.tier,
    claimed: !!d.claimed,
    verified: !!d.claimed,
    listing_page: d.page || SITE + "/d/" + d.slug + "/",
  };
  return o;
}

// ---------- tools ----------
const TOOLS = [
  {
    name: "search_directories",
    description:
      "Search directory.here, a curated directory of directories, by keyword. Returns a ranked list of matching directories (name, URL, short description, category, listing page, flags). " +
      "Use it to find the best lists, catalogs, marketplaces or registries for a topic, for example 'MCP servers', 'startup launch sites', 'open data portals'. Optional filters narrow by category, audience and API availability.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keywords to search for in names, descriptions and categories. May be empty if you pass a filter." },
        category: { type: "string", description: "Category slug or name to restrict to, for example 'ai-agents'. Use list_categories to see all." },
        audience: { type: "string", enum: ["humans", "agents", "both"], description: "'agents' returns directories useful to AI agents (audience agents or both), 'humans' returns those for people (humans or both), 'both' returns only those serving both." },
        has_api: { type: "boolean", description: "If true, only directories known to offer an API. Most listings have no API flag recorded, so false/omitted does not filter." },
        tier: { type: "string", enum: ["featured", "premium", "free"], description: "Restrict to a listing tier. Featured and premium are paid placements, free is the default." },
        claimed: { type: "boolean", description: "If true, only listings whose owner has claimed and verified them." },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 10, description: "Maximum results, default 10, max 50." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_directory",
    description: "Get the full record for one directory listing, by its directory.here slug or by its website URL (or its listing page URL). Returns name, URL, description, category, audience, flags, last checked date and listing page.",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "The listing slug, for example 'launchitx'. The part after /d/ in a listing page URL." },
        url: { type: "string", description: "The directory's own website URL, or its directory.here listing page URL." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "list_categories",
    description: "List all directory.here categories with the number of directories in each, plus the human page URL and JSON feed URL for each category.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "random_directories",
    description: "Get a few random directories for discovery, optionally within one category. Paid featured and premium listings are included only if present. Results change on each call.",
    inputSchema: {
      type: "object",
      properties: {
        category: { type: "string", description: "Optional category slug or name." },
        count: { type: "integer", minimum: 1, maximum: 20, default: 5, description: "How many to return, default 5, max 20." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "submit_directory_info",
    description: "Explains how to submit a directory to directory.here. This tool does not submit anything. It returns the submission URL and the rules.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
].map((t) => ({ ...t, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: t.name !== "random_directories", openWorldHint: false, title: t.name } }));

function catMatch(data, q) {
  const k = norm(q).trim();
  if (!k) return null;
  const hit = data.cats.find((c) => norm(c.slug) === k || norm(c.name) === k)
    || data.cats.find((c) => norm(c.name).includes(k) || norm(c.slug).includes(k));
  return hit ? hit.slug : "__none__";
}

function audienceOk(a, want) {
  if (!want) return true;
  if (want === "both") return a === "both";
  return a === want || a === "both";
}

function filterEntries(data, args) {
  const cat = args.category ? catMatch(data, args.category) : null;
  return data.list.filter((e) => {
    const d = e.d;
    if (cat && d.category !== cat) return false;
    if (!audienceOk(d.audience, args.audience)) return false;
    if (args.has_api === true && d.has_api !== true) return false;
    if (args.tier && d.tier !== args.tier) return false;
    if (args.claimed === true && !d.claimed) return false;
    return true;
  });
}

function score(e, q, qt) {
  let s = 0;
  const nq = norm(q).trim();
  if (e.n === nq) s += 200;
  else if (e.n.startsWith(nq)) s += 80;
  else if (e.n.includes(nq)) s += 50;
  if (e.desc.includes(nq)) s += 15;
  let matched = 0;
  for (const t of qt) {
    let m = 0;
    if (e.nt.includes(t)) m += 25;
    else if (e.n.includes(t)) m += 12;
    if (e.slug.includes(t)) m += 5;
    if (e.cat.includes(t)) m += 8;
    const re = new RegExp("\\b" + t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    if (re.test(e.desc)) m += 6;
    if (m) matched++;
    s += m;
  }
  if (qt.length > 1 && matched === qt.length) s += 20;
  return { s, matched };
}

function clampInt(v, def, min, max) {
  const n = Number.isFinite(+v) && v !== null && v !== "" ? Math.floor(+v) : def;
  return Math.min(max, Math.max(min, n));
}

const handlers = {
  async search_directories(args) {
    const data = await loadData();
    const limit = clampInt(args.limit, 10, 1, 50);
    const q = typeof args.query === "string" ? args.query.trim() : "";
    const pool = filterEntries(data, args);
    let ranked;
    if (q) {
      const qt = tokens(q);
      ranked = pool
        .map((e, i) => ({ e, i, ...score(e, q, qt) }))
        .filter((r) => r.s > 0)
        .sort((a, b) => b.s - a.s || a.i - b.i);
    } else {
      ranked = pool.map((e, i) => ({ e, i, s: 0 }));
    }
    const out = {
      query: q,
      total_matches: ranked.length,
      returned: Math.min(limit, ranked.length),
      results: ranked.slice(0, limit).map((r) => summary(r.e.d)),
    };
    if (args.category && catMatch(data, args.category) === "__none__") out.note = "No category matches '" + args.category + "'. Call list_categories for valid slugs.";
    if (!ranked.length && !out.note) out.note = "No matches. Try fewer or broader keywords, or remove filters.";
    return out;
  },

  async get_directory(args) {
    const data = await loadData();
    let e = null;
    if (args.slug) {
      const s = String(args.slug).trim().toLowerCase().replace(/^\/?d\//, "").replace(/\/+$/, "");
      e = data.bySlug.get(s) || null;
    }
    if (!e && args.url) {
      const u = String(args.url).trim();
      const m = u.match(/directory\.here\/d\/([^\/?#]+)/i);
      e = (m && data.bySlug.get(m[1].toLowerCase())) || data.byUrl.get(urlKey(u)) || null;
    }
    if (!args.slug && !args.url) throw new ToolError("Provide either slug or url.");
    if (!e) {
      const hint = (args.slug || args.url || "") + "";
      const qt = tokens(hint.replace(/^https?:\/\//, "").replace(/\.[a-z]{2,}.*$/, ""));
      const near = qt.length ? data.list.map((x) => ({ x, ...score(x, qt.join(" "), qt) })).filter((r) => r.s > 0).sort((a, b) => b.s - a.s).slice(0, 5).map((r) => r.x.d.slug) : [];
      throw new ToolError("No listing found for " + JSON.stringify(hint) + "." + (near.length ? " Similar slugs: " + near.join(", ") + "." : " Try search_directories."));
    }
    const d = e.d;
    return { ...summary(d), last_checked: d.last_checked, ...(d.long_description ? { long_description: d.long_description } : {}), ...(d.logo ? { logo: d.logo } : {}), ...(d.badge ? { badge: d.badge } : {}), ...(d.featured_until ? { featured_until: d.featured_until } : {}) };
  },

  async list_categories() {
    const data = await loadData();
    return {
      total_directories: data.count,
      categories: data.cats.map((c) => ({ slug: c.slug, name: c.name, count: c.count, page: SITE + "/c/" + c.slug + "/", json: SITE + "/c/" + c.slug + ".json" })),
    };
  },

  async random_directories(args) {
    const data = await loadData();
    const count = clampInt(args.count, 5, 1, 20);
    const pool = filterEntries(data, { category: args.category }).slice();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    // Paid placements first if any exist, then random.
    pool.sort((a, b) => (b.d.tier !== "free") - (a.d.tier !== "free"));
    return { returned: Math.min(count, pool.length), results: pool.slice(0, count).map((e) => summary(e.d)) };
  },

  async submit_directory_info() {
    return {
      submit_url: SITE + "/submit/",
      note: "This server does not submit anything. A person (or an agent acting for one) can use the form at the URL above with: name, URL, category, short description and a contact email.",
      free: true,
      rules: [
        "Every submission is reviewed by hand before it is listed.",
        "Gambling and adult directories are not accepted.",
        "Duplicates of existing listings are skipped. Check with search_directories first.",
        "Listing is free. Owners can also claim a listing for free to get a Verified badge: " + SITE + "/claim/?listing=<slug>",
      ],
      paid_options: SITE + "/featured/",
      terms: SITE + "/terms/",
    };
  },
};

class ToolError extends Error {}

async function callTool(name, args) {
  const h = handlers[name];
  if (!h) return null;
  try {
    const result = await h(args && typeof args === "object" ? args : {});
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }], structuredContent: result, isError: false };
  } catch (e) {
    if (e instanceof ToolError) return { content: [{ type: "text", text: e.message }], isError: true };
    console.log("tool failure", name, String(e && e.message ? e.message : e));
    return { content: [{ type: "text", text: "The directory data is temporarily unavailable. Please try again shortly." }], isError: true };
  }
}

// ---------- JSON-RPC ----------
const ok = (id, result) => ({ jsonrpc: "2.0", id, result });
const err = (id, code, message) => ({ jsonrpc: "2.0", id: id === undefined ? null : id, error: { code, message } });

async function handleRpc(msg) {
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return err(msg && msg.id, -32600, "Invalid Request");
  }
  const isNote = msg.id === undefined || msg.id === null;
  const p = msg.params && typeof msg.params === "object" ? msg.params : {};
  switch (msg.method) {
    case "initialize": {
      const v = SUPPORTED.includes(p.protocolVersion) ? p.protocolVersion : SUPPORTED[0];
      return ok(msg.id, {
        protocolVersion: v,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, title: "directory.here, the directory of directories", version: SERVER_VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return isNote ? null : ok(msg.id, {});
    case "tools/list":
      return ok(msg.id, { tools: TOOLS });
    case "tools/call": {
      if (typeof p.name !== "string") return err(msg.id, -32602, "Missing tool name");
      const r = await callTool(p.name, p.arguments);
      if (!r) return err(msg.id, -32602, "Unknown tool: " + p.name);
      return ok(msg.id, r);
    }
    case "resources/list": return ok(msg.id, { resources: [] });
    case "resources/templates/list": return ok(msg.id, { resourceTemplates: [] });
    case "prompts/list": return ok(msg.id, { prompts: [] });
    case "logging/setLevel": return ok(msg.id, {});
    default:
      if (isNote) return null; // notifications (initialized, cancelled, ...) need no reply
      return err(msg.id, -32601, "Method not found: " + msg.method);
  }
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...CORS, ...extra } });
}

async function handleMcp(request) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method === "DELETE") return new Response(null, { status: 405, headers: { ...CORS, Allow: "POST, OPTIONS" } });
  if (request.method === "GET") {
    return json({ jsonrpc: "2.0", error: { code: -32000, message: "This server is stateless and does not offer a server-to-client stream. POST JSON-RPC messages to this URL." }, id: null }, 405, { Allow: "POST, OPTIONS" });
  }
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { ...CORS, Allow: "POST, OPTIONS" } });
  const len = Number(request.headers.get("Content-Length") || 0);
  if (len > MAX_BODY) return json(err(null, -32600, "Request too large"), 413);
  let text;
  try { text = await request.text(); } catch (e) { return json(err(null, -32700, "Parse error"), 400); }
  if (text.length > MAX_BODY) return json(err(null, -32600, "Request too large"), 413);
  let body;
  try { body = JSON.parse(text); } catch (e) { return json(err(null, -32700, "Parse error"), 400); }
  if (Array.isArray(body)) {
    if (!body.length) return json(err(null, -32600, "Empty batch"), 400);
    if (body.length > 20) return json(err(null, -32600, "Batch too large"), 400);
    const out = (await Promise.all(body.map(handleRpc))).filter((x) => x);
    return out.length ? json(out) : new Response(null, { status: 202, headers: CORS });
  }
  const res = await handleRpc(body);
  if (!res) return new Response(null, { status: 202, headers: CORS });
  return json(res, res.error && res.error.code === -32600 ? 400 : 200);
}

// ---------- landing page ----------
const ENDPOINT = "https://mcp.directory.here/mcp";
function info() {
  return {
    name: SERVER_NAME,
    version: SERVER_VERSION,
    description: "Public, read-only MCP server for directory.here, a directory of directories for people and AI agents.",
    transport: "streamable-http",
    endpoint: ENDPOINT,
    authentication: "none",
    tools: TOOLS.map((t) => t.name),
    docs: SITE + "/agents/",
    config: { mcpServers: { "directory-here": { url: ENDPOINT } } },
    data_feeds: { directories: SITE + "/directories.json", categories: SITE + "/categories.json", llms_txt: SITE + "/llms.txt" },
  };
}

function landing() {
  const rows = TOOLS.map((t) => `<li><code>${t.name}</code>: ${t.description.split(". ")[0].replace(/\.$/, "")}.</li>`).join("");
  const cfg = JSON.stringify(info().config, null, 2);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>directory.here MCP server</title>
<meta name="description" content="Public read-only MCP server for directory.here, a directory of directories for people and AI agents.">
<style>body{font:16px/1.6 Georgia,serif;max-width:42rem;margin:3rem auto;padding:0 1rem;color:#1d1a16;background:#faf6ee}code,pre{font-family:ui-monospace,Menlo,monospace;font-size:.9em}pre{background:#efe8d8;padding:1rem;overflow:auto}a{color:#b4451f}h1{font-weight:600}</style></head><body>
<h1>directory.here MCP server</h1>
<p>A public, read-only <a href="https://modelcontextprotocol.io">Model Context Protocol</a> server that lets AI agents search <a href="${SITE}/">directory.here</a>, a directory of directories. No key or sign-in needed.</p>
<p>Endpoint (Streamable HTTP): <code>${ENDPOINT}</code></p>
<p>Client config:</p><pre>${cfg}</pre>
<p>Tools:</p><ul>${rows}</ul>
<p>More: <a href="${SITE}/agents/">${SITE}/agents/</a>, <a href="${SITE}/directories.json">directories.json</a>, <a href="${SITE}/llms.txt">llms.txt</a>. Machine-readable info: <a href="/.well-known/mcp.json">/.well-known/mcp.json</a>.</p>
</body></html>`;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (path === "/mcp") return await handleMcp(request);
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
      if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { ...CORS, Allow: "GET, HEAD, OPTIONS" } });
      if (path === "/" ) {
        if ((request.headers.get("Accept") || "").includes("application/json") && !(request.headers.get("Accept") || "").includes("text/html")) return json(info());
        return new Response(request.method === "HEAD" ? null : landing(), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300", ...CORS } });
      }
      if (path === "/.well-known/mcp.json" || path === "/.well-known/mcp/server-card.json") return json(info(), 200, { "Cache-Control": "public, max-age=300" });
      if (path === "/healthz") return json({ ok: true, version: SERVER_VERSION });
      return json({ error: "Not found. The MCP endpoint is /mcp." }, 404);
    } catch (e) {
      console.log("unhandled", String(e && e.message ? e.message : e));
      return json(err(null, -32603, "Internal error"), 500);
    }
  },
};
