// Merges the per-source BiS lists in data/bis-sources/*.txt into one file per spec:
// data/specs/<class>-<spec>.json. Each build has phases (pre-raid, raid); each phase lists, per slot,
// every pick with the sources that chose it, so the site can show where sources agree.
// File header lines: "# source: <name> – <description>", "# tier: <tier>", "# phase: pre-raid|raid".
// Run: npm run build:bis
import { readFile, readdir, writeFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./lib.mjs";

const SRC_DIR = path.join(ROOT, "data/bis-sources");
const OUT_DIR = path.join(ROOT, "data/specs");
export const SLOTS = ["Head", "Neck", "Shoulder", "Back", "Chest", "Wrist", "Hands", "Waist", "Legs", "Feet", "Finger", "Trinket", "MainHand", "OffHand", "TwoHand", "Ranged"];
const SLOT_LABEL = { MainHand: "Main hand", OffHand: "Off hand", TwoHand: "Two-hand", Finger: "Rings", Trinket: "Trinkets", Back: "Back (cloak)", Ranged: "Ranged / relic" };
const PHASES = { "pre-raid": "Pre-raid", raid: "Phase 1 raid" };

export function parseSource(text, fileId) {
  const meta = { id: fileId, name: fileId, description: "", tier: "community-guide", phase: "pre-raid" };
  const lists = [];
  let cur = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const h = line.match(/^#\s*(source|tier|phase):\s*(.*)$/);
    if (h && !cur) {
      if (h[1] === "source") { const [n, ...d] = h[2].split(" – "); meta.name = n.trim(); meta.description = d.join(" – ").trim(); }
      else meta[h[1]] = h[2].trim();
      continue;
    }
    if (line.startsWith("## ")) {
      const [key, ...m] = line.slice(3).split("|").map((s) => s.trim());
      const kv = Object.fromEntries(m.map((x) => x.split("=")).map(([k, ...v]) => [k, v.join("=")]));
      const [clsSpec, build = "default"] = key.split("#");
      cur = { key: clsSpec, build, src: meta.id, updated: kv.updated, url: kv.url, items: [], extra: {} };
      lists.push(cur);
      continue;
    }
    if (line.startsWith("#") || !cur) continue;
    const kv = line.match(/^(stats|statnote|talents|enchants):\s*(.*)$/);
    if (kv) { cur.extra[kv[1]] = kv[2]; continue; }
    const [slot, item, source = ""] = line.split("|").map((s) => s.trim());
    if (!SLOTS.includes(slot)) throw new Error(`${fileId} ${cur.key}: unknown slot "${slot}"`);
    if (!item || /^(empty|none)/i.test(item)) continue;
    const option = /– (two-hand|one-hand|dual-wield) option/.exec(source)?.[1] || null;
    cur.items.push({ slot, name: item, source: source.replace(/\s*–\s*(two-hand|one-hand|dual-wield) option.*$/, "").trim(), option });
  }
  return { meta, lists };
}

const norm = (s) => s.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
const detailed = (s) => s && s.length > 12 && !/^(crafted|quest|dungeon|vendor)$/i.test(s);

export function mergePhase(lists, sources, location) {
  const slots = [];
  let agree = 0, compared = 0;
  const n = lists.length;
  for (const slot of SLOTS) {
    const per = lists.map((l) => ({ src: l.src, items: l.items.filter((i) => i.slot === slot) })).filter((p) => p.items.length);
    if (!per.length) continue;
    const names = new Map();
    for (const p of per) for (const i of p.items) {
      const k = norm(i.name);
      const e = names.get(k) || { name: i.name, location: location.get(k) || i.source, sources: [], option: i.option };
      if (!e.sources.includes(p.src)) e.sources.push(p.src);
      names.set(k, e);
    }
    const picks = [...names.values()].sort((a, b) => b.sources.length - a.sources.length || a.name.localeCompare(b.name));
    const want = Math.max(...per.map((p) => p.items.length)); // 2 for rings/trinkets
    const top = picks.slice(0, want);
    let status = "single";
    if (per.length > 1) {
      compared += want;
      const shared = picks.filter((p) => p.sources.length > 1).length;
      agree += Math.min(shared, want);
      if (top.every((p) => p.sources.length === per.length)) status = per.length === n ? "agree" : "agree-partial";
      else if (top.some((p) => p.sources.length > 1)) status = top.every((p) => p.sources.length > 1) ? "majority" : "partial";
      else status = "differ";
    }
    slots.push({ slot, label: SLOT_LABEL[slot] || slot, status, coveredBy: per.length, picks });
  }
  return { sourceCount: n, agreement: compared ? Math.round((agree / compared) * 100) : null, slots };
}

async function main() {
  const files = (await readdir(SRC_DIR)).filter((f) => f.endsWith(".txt"));
  const parsed = [];
  for (const f of files) parsed.push(parseSource(await readFile(path.join(SRC_DIR, f), "utf8"), f.replace(/\.txt$/, "")));
  const srcMeta = Object.fromEntries(parsed.map((p) => [p.meta.id, p.meta]));

  // Best known location per item across all sources and phases.
  const location = new Map();
  for (const { lists } of parsed) for (const l of lists) for (const it of l.items) {
    const k = norm(it.name);
    if (!location.has(k) || (detailed(it.source) && !detailed(location.get(k)))) location.set(k, it.source);
  }

  const { classes } = JSON.parse(await readFile(path.join(ROOT, "data/classes.json"), "utf8"));
  await rm(OUT_DIR, { recursive: true, force: true });
  await mkdir(OUT_DIR, { recursive: true });
  const summary = [];
  for (const c of classes) for (const s of c.specs) {
    const key = `${c.id}/${s.id}`;
    const all = parsed.flatMap(({ meta, lists }) => lists.filter((l) => l.key === key).map((l) => ({ ...l, phase: meta.phase })));
    if (!all.length) { summary.push(`${key}: no source`); continue; }
    const builds = [...new Set(all.map((l) => l.build))].sort((a, b) => (a === "default" ? -1 : a.localeCompare(b)));
    const out = { class: c.id, spec: s.id, generated: new Date().toISOString().slice(0, 10), builds: [] };
    for (const b of builds) {
      const bl = all.filter((l) => l.build === b);
      const phases = {};
      for (const ph of Object.keys(PHASES)) {
        const pl = bl.filter((l) => l.phase === ph);
        if (!pl.length) continue;
        const merged = mergePhase(pl, pl.map((l) => l.src), location);
        phases[ph] = {
          name: PHASES[ph],
          sources: pl.map((l) => ({ id: l.src, name: srcMeta[l.src].name, description: srcMeta[l.src].description, tier: srcMeta[l.src].tier, url: l.url, updated: l.updated })),
          ...merged,
        };
        summary.push(`${key}${b !== "default" ? "#" + b : ""} ${ph}: ${pl.map((l) => l.src).join("+")} → ${merged.agreement ?? "n/a"}%`);
      }
      const rb = bl.find((l) => l.src === "rankedboost");
      out.builds.push({
        id: b,
        name: b === "default" ? s.name : `${s.name} (${b})`,
        phases,
        stats: rb?.extra.stats || null,
        statnote: rb?.extra.statnote || null,
        talents: rb?.extra.talents || null,
        enchants: rb?.extra.enchants || null,
        statsSource: rb ? { name: "RankedBoost", url: rb.url, updated: rb.updated, tier: "community-guide" } : null,
      });
    }
    await writeFile(path.join(OUT_DIR, `${c.id}-${s.id}.json`), JSON.stringify(out, null, 2) + "\n");
  }
  console.log(summary.join("\n"));
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) main();
