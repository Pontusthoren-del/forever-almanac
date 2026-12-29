// One checker per source kind. Each returns:
// { ok, httpStatus, note, fingerprint, changes: [changelog entries] }
// A checker must only report a change when it actually saw different data at the source.
import { fetchText, fetchJson, readJson, writeJson, sha, pageText, updatedLabel, today } from "../lib.mjs";
import { recipesFromClient, parseWikiRecipeTables, PROFESSIONS } from "./recipes.mjs";

const entry = (source, section, kind, title, url, detail) => ({
  date: today(),
  section,
  sourceId: source.id,
  sourceName: source.name,
  tier: source.tier,
  kind, // "auto" = applied automatically (structured official data) | "review" = source changed, needs human review
  title,
  url,
  detail: detail || null,
  reviewed: kind === "auto",
});

// ---------- Blizzard forums (Discourse): official hotfix / patch-note posts ----------
async function discourseSearch(source, prev) {
  const base = source.url.endsWith("/") ? source.url : source.url + "/";
  const store = await readJson("hotfixes.json", { posts: [] });
  const known = new Set(store.posts.map((p) => p.url));
  const found = [];
  let lastStatus = 0;
  const errors = [];
  for (const q of source.queries) {
    const r = await fetchJson(`${base}search.json?q=${encodeURIComponent(q)}`);
    lastStatus = r.status;
    if (!r.ok || !r.json) { errors.push(`${q}: HTTP ${r.status} ${r.error || ""}`.trim()); continue; }
    for (const t of r.json.topics || []) {
      const title = String(t.title || t.fancy_title || "");
      const lower = title.toLowerCase();
      if (!source.titleMustMatch.every((w) => lower.includes(w))) continue;
      if (!/hotfix|patch notes/i.test(title)) continue;
      found.push({ date: String(t.created_at || "").slice(0, 10), title, url: `${base}t/${t.slug}/${t.id}`, via: "Blizzard forums (official)", tier: "official", topicId: t.id });
    }
  }
  if (errors.length === source.queries.length) {
    return { ok: false, httpStatus: lastStatus, note: errors.join("; "), fingerprint: prev?.fingerprint ?? null, changes: [] };
  }
  const fresh = found.filter((p, i) => !known.has(p.url) && found.findIndex((x) => x.url === p.url) === i);
  if (fresh.length) {
    // An official post replaces any community mirror of the same day's hotfixes.
    const officialDays = new Set(fresh.map((p) => p.date));
    const kept = store.posts.filter((p) => p.tier === "official" || !officialDays.has(p.date));
    store.posts = [...fresh, ...kept].sort((a, b) => b.date.localeCompare(a.date));
    await writeJson("hotfixes.json", store);
  }
  return {
    ok: true,
    httpStatus: lastStatus,
    note: `${found.length} matching posts in search results, ${fresh.length} new` + (errors.length ? `; partial errors: ${errors.join("; ")}` : ""),
    fingerprint: sha(store.posts.map((p) => p.url).join("|")),
    changes: fresh.map((p) => entry(source, "updates", "auto", `New official post: ${p.title}`, p.url)),
  };
}

// ---------- Warcraft Wiki (MediaWiki API): revision ids of tracked pages ----------
async function mediawikiRevisions(source, prev) {
  const titles = source.pages.map((p) => p.title);
  const url = `${source.api}?action=query&prop=revisions&rvprop=ids|timestamp|comment&format=json&formatversion=2&titles=${encodeURIComponent(titles.join("|"))}`;
  const r = await fetchJson(url);
  if (!r.ok || !r.json?.query) {
    return { ok: false, httpStatus: r.status, note: `HTTP ${r.status} ${r.error || ""}`.trim(), fingerprint: prev?.fingerprint ?? null, changes: [] };
  }
  const prevRevs = prev?.state?.revs || {};
  const revs = {};
  const changes = [];
  const missing = [];
  for (const page of r.json.query.pages || []) {
    const rev = page.revisions?.[0];
    const key = String(page.title).replace(/ /g, "_");
    if (!rev) { missing.push(key); continue; }
    revs[key] = { revid: rev.revid, timestamp: rev.timestamp };
    const old = prevRevs[key];
    if (old && old.revid !== rev.revid) {
      const section = source.pages.find((p) => p.title === key)?.section || "guides";
      changes.push(entry(source, section, "review", `Wiki page edited: ${key.replace(/_/g, " ")}`,
        `https://warcraft.wiki.gg/index.php?title=${encodeURIComponent(key)}&diff=${rev.revid}&oldid=${old.revid}`,
        rev.comment ? `Edit summary: ${rev.comment.slice(0, 200)}` : null));
    }
  }
  const baseline = Object.keys(prevRevs).length === 0;
  return {
    ok: true,
    httpStatus: r.status,
    note: `${Object.keys(revs).length} pages checked` + (missing.length ? `, missing: ${missing.join(", ")}` : "") + (baseline ? " (baseline recorded)" : ""),
    fingerprint: sha(JSON.stringify(revs)),
    state: { revs },
    changes,
  };
}

// ---------- Community guide pages: detect changes, never copy content ----------
async function pageMonitor(source, prev) {
  const r = await fetchText(source.url);
  if (!r.ok) {
    const blocked = r.status === 403 || r.status === 429 || r.status === 503;
    return { ok: false, httpStatus: r.status, note: blocked ? `Site refused the automated check (HTTP ${r.status}); check manually.` : `HTTP ${r.status} ${r.error || ""}`.trim(), fingerprint: prev?.fingerprint ?? null, state: prev?.state, changes: [] };
  }
  const text = pageText(r.body);
  const label = updatedLabel(r.body);
  const fingerprint = sha(text);
  const old = prev?.state || null;
  const changes = [];
  if (old) {
    if (label && old.label && label !== old.label) {
      changes.push(entry(source, source.section, "review", `Source updated: ${source.name}`, source.url, `Page's "last updated" changed from ${old.label} to ${label}.`));
    } else if (fingerprint !== old.fingerprint) {
      changes.push(entry(source, source.section, "review", `Source content changed: ${source.name}`, source.url, `Page text changed (${old.length} → ${text.length} characters). May be minor; review before updating our pages.`));
    }
  }
  return {
    ok: true,
    httpStatus: r.status,
    note: (label ? `page says last updated ${label}` : "no 'last updated' label found") + (old ? "" : " (baseline recorded)"),
    fingerprint,
    state: { fingerprint, label, length: text.length },
    changes,
  };
}

// ---------- WoW Forever client data (DB2 tables exported by wago.tools) ----------
export function parseCsv(text) {
  const rows = [];
  let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.length > 1 || r[0] !== "");
}

function pickBuild(json, matchers) {
  // wago.tools /api/builds: { "<product>": [ { version, created_at, ... }, ... ], ... } (array form also tolerated)
  const groups = Array.isArray(json)
    ? json.reduce((acc, b) => ((acc[b.product] ||= []).push(b), acc), {})
    : json;
  const products = Object.keys(groups || {});
  const product = products.find((p) => matchers.some((m) => p.toLowerCase().includes(m)));
  if (!product) return { product: null, products };
  const builds = [...groups[product]].sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  return { product, build: builds[0]?.version, products };
}

export function itemsFromItemSparse(rows) {
  const [header, ...body] = rows;
  const col = (name) => header.indexOf(name);
  const need = { id: col("ID"), name: col("Display_lang"), quality: col("OverallQualityID"), ilvl: col("ItemLevel"), req: col("RequiredLevel"), inv: col("InventoryType") };
  const missing = Object.entries(need).filter(([, i]) => i < 0).map(([k]) => k);
  if (missing.length) throw new Error(`ItemSparse columns not found: ${missing.join(", ")} (schema may have changed)`);
  const statType = header.map((h, i) => [h.match(/^StatModifier_bonusStat_(\d+)$/)?.[1], i]).filter(([n]) => n != null);
  // The amount column name differs between builds; accept the known variants.
  const amountCol = (n) => ["StatModifier_bonusAmount_", "ItemStatValue_", "StatValue_"].map((p) => header.indexOf(p + n)).find((i) => i >= 0);
  const statPairs = statType.map(([n, i]) => [i, amountCol(n)]).filter(([, a]) => a != null);
  const classCol = col("AllowableClass");
  const items = body.map((r) => {
    const stats = [];
    for (const [ti, ai] of statPairs) {
      const t = Number(r[ti]), v = Number(r[ai]);
      if (t > 0 && v !== 0) stats.push([t, v]);
    }
    return [Number(r[need.id]), r[need.name], Number(r[need.quality]), Number(r[need.ilvl]), Number(r[need.req]), Number(r[need.inv]), classCol >= 0 ? Number(r[classCol]) : -1, stats];
  }).filter((it) => it[0] > 0 && it[1]);
  return { items, statColumnsFound: statPairs.length > 0 };
}

async function wagoClientData(source, prev) {
  const b = await fetchJson("https://wago.tools/api/builds");
  if (!b.ok || !b.json) return { ok: false, httpStatus: b.status, note: `Build list: HTTP ${b.status} ${b.error || ""}`.trim(), fingerprint: prev?.fingerprint ?? null, changes: [] };
  const { product, build, products } = pickBuild(b.json, source.productMatch);
  if (!product || !build) {
    return { ok: false, httpStatus: b.status, note: `No WoW Forever product in wago.tools build list (products seen: ${products.slice(0, 30).join(", ")})`, fingerprint: prev?.fingerprint ?? null, changes: [] };
  }
  const current = await readJson("items/items.json", null);
  const recipesMeta = await readJson("recipes-client/_meta.json", null);
  if (prev?.fingerprint === build && current?.build === build && recipesMeta?.build === build) {
    return { ok: true, httpStatus: 200, note: `Build ${build} (${product}) unchanged`, fingerprint: build, changes: [] };
  }
  const notes = [], changes = [];
  let items = current?.items || [];
  if (current?.build !== build) {
    const csv = await fetchText(db2Url("ItemSparse", build), { timeoutMs: 120000 });
    if (!csv.ok) return { ok: false, httpStatus: csv.status, note: `New build ${build} found but ItemSparse download failed: HTTP ${csv.status}`, fingerprint: prev?.fingerprint ?? null, changes: [] };
    const parsed = itemsFromItemSparse(parseCsv(csv.body));
    items = parsed.items;
    const before = new Map((current?.items || []).map((it) => [it[0], JSON.stringify(it)]));
    let added = 0, changed = 0;
    for (const it of items) {
      const old = before.get(it[0]);
      if (old == null) added++; else if (old !== JSON.stringify(it)) changed++;
      before.delete(it[0]);
    }
    const removed = before.size;
    await writeJson("items/items.json", { build, product, fetched: today(), source: "wago.tools ItemSparse export of the WoW Forever client", statColumnsFound: parsed.statColumnsFound, count: items.length, items });
    notes.push(`items: ${items.length} (+${added} / ~${changed} / −${removed})` + (parsed.statColumnsFound ? "" : ", stat amount columns not found"));
    changes.push(entry(source, "database", "auto", `Item database updated to client build ${build}`, `https://wago.tools/db2/ItemSparse?build=${encodeURIComponent(build)}`, `${items.length} items: ${added} added, ${changed} changed, ${removed} removed.`));
  }
  // Recipes: four more tables from the same build.
  try {
    const tables = {};
    for (const name of ["SkillLineAbility", "SpellName", "SpellReagents", "SpellEffect"]) {
      const r = await fetchText(db2Url(name, build), { timeoutMs: 180000 });
      if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
      tables[name] = parseCsv(r.body);
    }
    const itemNames = new Map(items.map((it) => [it[0], [it[1], it[2]]]));
    const byProf = recipesFromClient(tables, itemNames);
    let total = 0;
    for (const [prof, list] of Object.entries(byProf)) { total += list.length; await writeJson(`recipes-client/${prof}.json`, { build, fetched: today(), recipes: list }); }
    await writeJson("recipes-client/_meta.json", { build, fetched: today(), counts: Object.fromEntries(Object.entries(byProf).map(([k, v]) => [k, v.length])) });
    notes.push(`recipes: ${total}`);
    changes.push(entry(source, "professions", "auto", `Recipe data updated to client build ${build}`, null, `${total} recipes with reagents and skill-up ranges.`));
  } catch (e) {
    notes.push(`recipes not imported: ${e.message}`);
  }
  return { ok: true, httpStatus: 200, note: `Build ${build}: ` + notes.join("; "), fingerprint: build, changes };
}

const db2Url = (table, build) => `https://wago.tools/db2/${table}/csv?build=${encodeURIComponent(build)}`;

// ---------- Warcraft Wiki recipe tables (CC BY-SA): where each recipe is learned ----------
async function mediawikiRecipeTables(source, prev) {
  const changes = [], notes = [], state = { ...(prev?.state || {}) };
  let ok = 0, lastStatus = 0;
  for (const [prof, title] of Object.entries(source.pages)) {
    const r = await fetchJson(`${source.api}?action=parse&page=${encodeURIComponent(title)}&prop=text|revid&format=json&formatversion=2`);
    lastStatus = r.status;
    if (!r.ok || !r.json?.parse) { notes.push(`${prof}: ${r.json?.error?.code || "HTTP " + r.status}`); continue; }
    ok++;
    const revid = r.json.parse.revid;
    if (state[prof] === revid) continue;
    const rows = parseWikiRecipeTables(r.json.parse.text);
    if (!rows.length) { notes.push(`${prof}: no recipe table found`); continue; }
    await writeJson(`recipes-wiki/${prof}.json`, { title, revid, fetched: today(), license: "CC BY-SA 4.0", url: `https://warcraft.wiki.gg/wiki/${title}`, rows });
    if (state[prof] != null) changes.push(entry(source, "professions", "auto", `Recipe sources updated: ${title.replace(/_/g, " ")}`, `https://warcraft.wiki.gg/index.php?title=${encodeURIComponent(title)}&diff=${revid}&oldid=${state[prof]}`, `${rows.length} recipes listed.`));
    state[prof] = revid;
    notes.push(`${prof}: ${rows.length} rows`);
  }
  return { ok: ok > 0, httpStatus: lastStatus, note: `${ok}/${Object.keys(source.pages).length} pages read` + (notes.length ? `; ${notes.join("; ")}` : ""), fingerprint: sha(JSON.stringify(state)), state, changes };
}

export const checkers = {
  "discourse-search": discourseSearch,
  "mediawiki-revisions": mediawikiRevisions,
  "page-monitor": pageMonitor,
  "wago-client-data": wagoClientData,
  "mediawiki-recipe-tables": mediawikiRecipeTables,
};
