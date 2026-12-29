// Offline test of the daily job: runs it twice against fake responses in a temp copy of data/.
// Run 1 must only record baselines; run 2 must detect exactly the changes we planted.
// Nothing here touches the real data/ folder.
import { mkdtemp, cp, writeFile, mkdir, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { ROOT, fixtureKey } from "./lib.mjs";

const tmp = await mkdtemp(path.join(tmpdir(), "wfh-test-"));
const dataDir = path.join(tmp, "data");
await cp(path.join(ROOT, "data"), dataDir, { recursive: true });
const { sources } = JSON.parse(await readFile(path.join(dataDir, "sources.json"), "utf8"));
const src = Object.fromEntries(sources.map((s) => [s.id, s]));

async function fixtures(dir, map) {
  await mkdir(dir, { recursive: true });
  for (const [url, body] of Object.entries(map)) await writeFile(path.join(dir, fixtureKey(url) + ".txt"), typeof body === "string" ? body : JSON.stringify(body));
}
function run(fx) {
  return execFileSync("node", [path.join(ROOT, "scripts/update.mjs")], { env: { ...process.env, FIXTURES: fx, DATA_DIR: dataDir }, encoding: "utf8" });
}

const hot = src["blizzard-forever-hotfixes"];
const qUrl = (q) => `${hot.url}search.json?q=${encodeURIComponent(q)}`;
const wiki = src["warcraft-wiki-forever"];
const wikiUrl = `${wiki.api}?action=query&prop=revisions&rvprop=ids|timestamp|comment&format=json&formatversion=2&titles=${encodeURIComponent(wiki.pages.map((p) => p.title).join("|"))}`;
const wikiJson = (rev1) => ({ query: { pages: wiki.pages.map((p, i) => ({ title: p.title.replace(/_/g, " "), revisions: [{ revid: i === 1 ? rev1 : 1000 + i, timestamp: "2026-12-20T10:00:00Z", comment: i === 1 ? "added new recipes" : "" }] })) } });
const page = (label, body) => `<html><body><main><p>Last updated: ${label}</p><p>${body}</p><script>var x=1</script></main></body></html>`;
const builds = (v) => ({ wow_classic_forever: [{ version: v, created_at: "2026-12-20 10:00:00" }], wow: [{ version: "12.1.7.1", created_at: "2026-12-20" }] });
const csv = (rows) => ["ID,Display_lang,OverallQualityID,ItemLevel,RequiredLevel,InventoryType,AllowableClass,StatModifier_bonusStat_0,StatModifier_bonusAmount_0", ...rows].join("\n");

const base = {
  [qUrl(hot.queries[0])]: { topics: [{ id: 1, slug: "wow-forever-hotfixes-december-17-2026", title: "WoW: Forever Hotfixes - December 17, 2026", created_at: "2026-12-17T20:00:00Z" }, { id: 2, slug: "midnight-hotfixes", title: "Midnight Hotfixes - December 17", created_at: "2026-12-17T20:00:00Z" }] },
  [qUrl(hot.queries[1])]: { topics: [] },
  [wikiUrl]: wikiJson(5000),
  "https://wago.tools/api/builds": builds("1.60.1.70205"),
  ["https://wago.tools/db2/ItemSparse/csv?build=1.60.1.70205"]: csv(['1,"Test Sword, Sharp",2,20,15,13,-1,4,5', "2,Test Cloak,3,30,25,16,-1,0,0"]),
};
for (const s of sources.filter((s) => s.kind === "page-monitor")) base[s.url] = page("Dec 1, 2026", "Original content " + s.id);

// Run 1: baselines.
await fixtures(path.join(tmp, "fx1"), base);
console.log(run(path.join(tmp, "fx1")));
let changelog = JSON.parse(await readFile(path.join(dataDir, "changelog.json"), "utf8"));
const auto1 = changelog.filter((c) => c.kind === "auto");
assert.equal(changelog.filter((c) => c.kind === "review").length, 0, "run 1 must not flag reviews (baseline only)");
assert.ok(auto1.some((c) => c.title.includes("December 17")), "new official hotfix post recorded");
assert.ok(!auto1.some((c) => c.title.includes("Midnight")), "non-Forever posts filtered out");
const hotStore = JSON.parse(await readFile(path.join(dataDir, "hotfixes.json"), "utf8"));
assert.equal(hotStore.posts.filter((p) => p.date === "2026-12-17").length, 1, "official post replaces the community mirror of the same day");
assert.ok(auto1.some((c) => c.section === "database"), "item import recorded");
let items = JSON.parse(await readFile(path.join(dataDir, "items/items.json"), "utf8"));
assert.equal(items.count, 2);
assert.deepEqual(items.items[0], [1, "Test Sword, Sharp", 2, 20, 15, 13, -1, [[4, 5]]], "CSV quoting and stats parsed");

// Run 2: nothing changed -> no changes, but lastCheck still moves.
const s1 = JSON.parse(await readFile(path.join(dataDir, "status.json"), "utf8"));
await new Promise((r) => setTimeout(r, 20));
console.log(run(path.join(tmp, "fx1")));
const s2 = JSON.parse(await readFile(path.join(dataDir, "status.json"), "utf8"));
assert.equal(s2.runs[0].changes, 0, "unchanged sources must report no changes");
assert.notEqual(s2.lastCheck, s1.lastCheck, "lastCheck advances on every run");
assert.equal(s2.lastUpdate, s1.lastUpdate, "lastUpdate must NOT advance when nothing changed");

// Run 3: planted changes.
const changed = { ...base, [wikiUrl]: wikiJson(5001), "https://wago.tools/api/builds": builds("1.60.2.71000"),
  ["https://wago.tools/db2/ItemSparse/csv?build=1.60.2.71000"]: csv(['1,"Test Sword, Sharp",2,21,15,13,-1,4,6', "3,Test Ring,4,40,35,11,-1,0,0"]) };
const bisMon = sources.find((s) => s.section === "bis" && s.kind === "page-monitor");
changed[bisMon.url] = page("Dec 20, 2026", "New BiS content");
const profMon = sources.find((s) => s.section === "professions" && s.kind === "page-monitor");
changed[profMon.url] = page("Dec 1, 2026", "Slightly edited content");
const blocked = sources.filter((s) => s.kind === "page-monitor").at(-1);
delete changed[blocked.url];
await fixtures(path.join(tmp, "fx3"), changed);
console.log(run(path.join(tmp, "fx3")));
changelog = JSON.parse(await readFile(path.join(dataDir, "changelog.json"), "utf8"));
const s3 = JSON.parse(await readFile(path.join(dataDir, "status.json"), "utf8"));
const latest = changelog.filter((c) => c.id > Math.max(...auto1.map((c) => c.id)));
assert.ok(latest.some((c) => c.sourceId === "warcraft-wiki-forever" && c.kind === "review" && c.url.includes("oldid=5000")), "wiki edit flagged with diff link");
assert.ok(latest.some((c) => c.sourceId === bisMon.id && c.detail.includes("Dec 20, 2026")), "BiS source 'last updated' change flagged");
assert.ok(latest.some((c) => c.sourceId === profMon.id && c.detail.includes("text changed")), "content-only change flagged as weaker signal");
assert.ok(latest.some((c) => c.detail?.includes("1 added, 1 changed, 1 removed")), "item diff counted");
assert.equal(s3.sources[blocked.id].ok, false, "failed source reported as failed, not silently ok");
assert.ok(s3.runs[0].failed.includes(blocked.id));
assert.ok(s3.runs[0].sectionsChanged.includes("bis") && s3.runs[0].sectionsChanged.includes("professions"));
console.log("\nAll pipeline tests passed.\nTest data left in: " + dataDir);
