// Daily update job. Run by .github/workflows/daily-update.yml (or `npm run update` locally).
// Checks every source in data/sources.json, stores what it saw in data/status.json,
// and appends real changes to data/changelog.json. It never edits dates on its own:
// lastUpdate only moves when a checker reported a change it actually observed.
import { readJson, writeJson } from "./lib.mjs";
import { checkers } from "./sources/checkers.mjs";
import { mergeRecipes } from "./merge-recipes.mjs";

const { sources } = await readJson("sources.json", { sources: [] });
const status = await readJson("status.json", { sources: {}, runs: [] });
const changelog = await readJson("changelog.json", []);

const now = new Date().toISOString();
const allChanges = [];
const results = [];

for (const source of sources) {
  const check = checkers[source.kind];
  const prev = status.sources[source.id];
  let res;
  try {
    res = check ? await check(source, prev) : { ok: false, note: `Unknown source kind "${source.kind}"`, changes: [] };
  } catch (e) {
    res = { ok: false, note: `Checker crashed: ${e.message}`, fingerprint: prev?.fingerprint ?? null, state: prev?.state, changes: [] };
  }
  const changed = res.changes.length > 0;
  status.sources[source.id] = {
    name: source.name,
    tier: source.tier,
    url: source.url,
    lastChecked: now,
    lastChanged: changed ? now : prev?.lastChanged ?? null,
    lastOk: res.ok ? now : prev?.lastOk ?? null,
    ok: res.ok,
    httpStatus: res.httpStatus ?? null,
    note: res.note,
    fingerprint: res.fingerprint ?? null,
    state: res.state ?? prev?.state ?? null,
  };
  allChanges.push(...res.changes);
  results.push({ id: source.id, ok: res.ok, changes: res.changes.length, note: res.note });
  console.log(`${res.ok ? "OK  " : "FAIL"} ${source.id}: ${res.note}${changed ? `  [${res.changes.length} change(s)]` : ""}`);
}

try {
  const merged = await mergeRecipes();
  if (merged.length) console.log("Recipes merged: " + merged.join("; "));
} catch (e) {
  console.log("Recipe merge failed: " + e.message);
}

const sections = [...new Set(allChanges.map((c) => c.section))];
status.lastCheck = now;
if (allChanges.length) status.lastUpdate = now;
status.runs = [
  { at: now, sourcesChecked: results.length, sourcesOk: results.filter((r) => r.ok).length, changes: allChanges.length, sectionsChanged: sections, failed: results.filter((r) => !r.ok).map((r) => r.id) },
  ...(status.runs || []),
].slice(0, 90);

let n = changelog.length ? Math.max(...changelog.map((c) => c.id || 0)) : 0;
const withIds = allChanges.map((c) => ({ id: ++n, ...c }));
await writeJson("changelog.json", [...withIds, ...changelog].slice(0, 1000));
await writeJson("status.json", status);

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} sources OK, ${allChanges.length} change(s)${sections.length ? " in " + sections.join(", ") : ""}.`);
