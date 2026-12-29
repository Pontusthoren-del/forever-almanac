// Build-time access to the JSON data store in /data.
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.resolve(process.cwd(), "data");

export function load<T = any>(rel: string, fallback: T | null = null): T {
  const f = path.join(DATA, rel);
  if (!existsSync(f)) return fallback as T;
  return JSON.parse(readFileSync(f, "utf8"));
}

export const url = (p: string) => {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  return base + (p.startsWith("/") ? p : "/" + p);
};

export type Tier = "official" | "community-data" | "community-guide" | "own";
export const TIERS: Record<Tier, { label: string; help: string }> = {
  official: { label: "Official", help: "From Blizzard: game files, official forum posts or blizzard.com." },
  "community-data": { label: "Community data", help: "Data collected by the community (wikis, databases built from the game files). Usually reliable, not official." },
  "community-guide": { label: "Community guide", help: "Opinions and recommendations by community writers. We link to these and never copy them." },
  own: { label: "Our recommendation", help: "Written by this site from the cited data. Check the sources listed." },
};

export const SECTIONS: Record<string, string> = {
  bis: "BIS Lists",
  classes: "Classes",
  professions: "Professions",
  guides: "Guides",
  raids: "Raids & Dungeons",
  database: "Database",
  updates: "Updates",
};

export function fmtDate(iso: string | null | undefined, withTime = false) {
  if (!iso) return "never";
  const d = new Date(iso);
  if (isNaN(+d)) return iso;
  const opts: Intl.DateTimeFormatOptions = withTime
    ? { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC", timeZoneName: "short" }
    : { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" };
  return d.toLocaleString("en-GB", opts);
}

export const QUALITY = ["Poor", "Common", "Uncommon", "Rare", "Epic", "Legendary", "Artifact", "Heirloom"];
export const INVTYPE: Record<number, string> = {
  0: "—", 1: "Head", 2: "Neck", 3: "Shoulder", 4: "Shirt", 5: "Chest", 6: "Waist", 7: "Legs", 8: "Feet", 9: "Wrist", 10: "Hands",
  11: "Finger", 12: "Trinket", 13: "One-Hand", 14: "Off Hand (Shield)", 15: "Ranged", 16: "Back", 17: "Two-Hand", 18: "Bag", 19: "Tabard",
  20: "Chest (Robe)", 21: "Main Hand", 22: "Off Hand", 23: "Held In Off-hand", 24: "Ammo", 25: "Thrown", 26: "Ranged (Wand/Gun)", 27: "Quiver", 28: "Relic",
};

// Guides: markdown files in src/content/guides with frontmatter.
export function guides() {
  const mods = import.meta.glob("../content/guides/*.md", { eager: true }) as Record<string, any>;
  return Object.entries(mods)
    .map(([file, m]) => ({ slug: file.split("/").pop()!.replace(/\.md$/, ""), ...m.frontmatter, Content: m.Content }))
    .sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
}

// BiS helpers for data/specs/*.json (builds → phases → slots → picks).
export const BIS_SHORT: Record<string, string> = { rankedboost: "RB", timesaver: "TS", gamingcy: "GC", "raid-skycoach": "SC", "raid-kovarel": "KV", "raid-epiccarry": "EC" };
export function phaseOf(b: any, ph: "pre-raid" | "raid") { return b?.phases?.[ph] || null; }
export function allPicks(data: any, phases: string[] = ["pre-raid", "raid"]) {
  const out: any[] = [];
  for (const b of data?.builds || []) for (const ph of phases) for (const sl of b.phases?.[ph]?.slots || []) for (const p of sl.picks) out.push({ ...p, phase: ph, slot: sl.slot });
  return out;
}
