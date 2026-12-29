// Recipes from the WoW Forever game files (wago.tools DB2 exports) + recipe sources from Warcraft Wiki,
// and the leveling-route calculator. Pure functions so they can be tested offline.

export const PROFESSIONS = {
  alchemy: 171, blacksmithing: 164, enchanting: 333, engineering: 202, leatherworking: 165,
  tailoring: 197, cooking: 185, "first-aid": 129, mining: 186,
};

const col = (header, ...names) => {
  for (const n of names) { const i = header.indexOf(n); if (i >= 0) return i; }
  return -1;
};
function need(header, table, map) {
  const out = {}, missing = [];
  for (const [k, names] of Object.entries(map)) {
    const i = col(header, ...[].concat(names));
    if (i < 0) missing.push(`${k} (${[].concat(names).join("/")})`); else out[k] = i;
  }
  if (missing.length) throw new Error(`${table}: columns not found: ${missing.join(", ")}`);
  return out;
}

/**
 * tables: { SkillLineAbility, SpellName, SpellReagents, SpellEffect } as parsed CSV rows (header first).
 * itemNames: Map<itemId, [name, quality]>
 * Returns { [profession]: recipe[] }
 */
export function recipesFromClient(tables, itemNames) {
  const [slaH, ...sla] = tables.SkillLineAbility;
  const S = need(slaH, "SkillLineAbility", { skillLine: "SkillLine", spell: "Spell", min: "MinSkillLineRank", low: "TrivialSkillLineRankLow", high: "TrivialSkillLineRankHigh" });
  const [snH, ...sn] = tables.SpellName;
  const N = need(snH, "SpellName", { id: "ID", name: "Name_lang" });
  const names = new Map(sn.map((r) => [Number(r[N.id]), r[N.name]]));

  const [srH, ...sr] = tables.SpellReagents;
  const R = need(srH, "SpellReagents", { spell: "SpellID" });
  const reagentCols = [];
  for (let i = 0; i < 8; i++) {
    const a = col(srH, `Reagent_${i}`), b = col(srH, `ReagentCount_${i}`);
    if (a >= 0 && b >= 0) reagentCols.push([a, b]);
  }
  if (!reagentCols.length) throw new Error("SpellReagents: Reagent_N / ReagentCount_N columns not found");
  const reagents = new Map();
  for (const r of sr) {
    const list = reagentCols.map(([a, b]) => [Number(r[a]), Number(r[b])]).filter(([id, n]) => id > 0 && n > 0);
    reagents.set(Number(r[R.spell]), list);
  }

  const [seH, ...se] = tables.SpellEffect;
  const E = need(seH, "SpellEffect", { spell: "SpellID", effect: "Effect", item: "EffectItemType" });
  const creates = new Map();
  for (const r of se) if (Number(r[E.effect]) === 24 && Number(r[E.item]) > 0) creates.set(Number(r[E.spell]), Number(r[E.item]));

  const byLine = Object.fromEntries(Object.entries(PROFESSIONS).map(([k, v]) => [v, k]));
  const out = Object.fromEntries(Object.keys(PROFESSIONS).map((k) => [k, []]));
  const seen = new Set();
  for (const r of sla) {
    const prof = byLine[Number(r[S.skillLine])];
    if (!prof) continue;
    const spell = Number(r[S.spell]);
    const yellow = Number(r[S.low]), grey = Number(r[S.high]);
    if (!(grey > 0) || seen.has(prof + spell)) continue; // abilities without skill-up ranges are not recipes
    seen.add(prof + spell);
    const orange = Number(r[S.min]) || 1;
    const itemId = creates.get(spell) || null;
    out[prof].push({
      spellId: spell,
      name: names.get(spell) || (itemId && itemNames.get(itemId)?.[0]) || `Spell ${spell}`,
      itemId,
      quality: itemId ? itemNames.get(itemId)?.[1] ?? null : null,
      skill: { orange, yellow, green: Math.floor((yellow + grey) / 2), grey },
      reagents: (reagents.get(spell) || []).map(([id, n]) => ({ itemId: id, name: itemNames.get(id)?.[0] || `Item ${id}`, count: n })),
    });
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => a.skill.orange - b.skill.orange || a.name.localeCompare(b.name));
  return out;
}

// ---------- Warcraft Wiki recipe tables (rendered HTML from the MediaWiki parse API) ----------
const strip = (h) => h.replace(/<[^>]+>/g, " ").replace(/&#160;|&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();

export function parseWikiRecipeTables(html) {
  const rows = [];
  for (const table of html.match(/<table[\s\S]*?<\/table>/gi) || []) {
    const trs = table.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    let header = null;
    for (const tr of trs) {
      const cells = (tr.match(/<t[hd][^>]*>[\s\S]*?<\/t[hd]>/gi) || []).map(strip);
      if (!header) {
        if (/<th/i.test(tr) && cells.some((c) => /^item$/i.test(c)) && cells.some((c) => /^source$/i.test(c))) header = cells.map((c) => c.toLowerCase());
        continue;
      }
      if (cells.length < header.length) continue;
      const get = (h) => cells[header.indexOf(h)] ?? "";
      const name = get("item").replace(/^\[|\]$/g, "").trim();
      if (!name) continue;
      rows.push({ name, skill: Number(get("skill")) || null, type: get("type") || null, isNew: /new/i.test(get("new?")), source: get("source") || null });
    }
  }
  return rows;
}

// ---------- Leveling route ----------
// Skill-up chance in Classic-style professions: 100% while orange, (grey - s) / (grey - yellow) while yellow/green, 0 at grey.
export function skillUpChance(r, s) {
  const { yellow, grey } = r.skill;
  if (s >= grey) return 0;
  if (s < yellow) return 1;
  return (grey - s) / (grey - yellow);
}

const TRAINABLE = /trainer|automatic|taught/i;

/**
 * Greedy route: at each skill point pick the learnable recipe with the lowest expected material count per skill point.
 * Only recipes the wiki marks as trainer/automatic are used when `wikiSource` info exists; others are listed as optional.
 */
export function levelingRoute(recipes, { max = 300, wikiSource = new Map() } = {}) {
  const usable = recipes.filter((r) => r.reagents.length && r.skill.grey > r.skill.orange && (!wikiSource.size || TRAINABLE.test(wikiSource.get(r.name.toLowerCase()) || "")));
  const steps = [];
  let s = 1, guard = 0;
  while (s < max && guard++ < 2000) {
    let best = null;
    for (const r of usable) {
      if (r.skill.orange > s) continue;
      const p = skillUpChance(r, s);
      if (p <= 0) continue;
      const mats = r.reagents.reduce((n, x) => n + x.count, 0);
      const cost = mats / p;
      if (!best || cost < best.cost || (cost === best.cost && r.skill.yellow > best.r.skill.yellow)) best = { r, p, cost };
    }
    if (!best) break;
    const last = steps.at(-1);
    if (last && last.spellId === best.r.spellId) { last.to = s + 1; last.crafts += 1 / best.p; }
    else steps.push({ from: s, to: s + 1, spellId: best.r.spellId, name: best.r.name, itemId: best.r.itemId, reagents: best.r.reagents, crafts: 1 / best.p });
    s++;
  }
  const totals = new Map();
  for (const st of steps) {
    st.crafts = Math.ceil(st.crafts);
    for (const x of st.reagents) {
      const t = totals.get(x.itemId) || { itemId: x.itemId, name: x.name, count: 0 };
      t.count += x.count * st.crafts;
      totals.set(x.itemId, t);
    }
  }
  return { reached: s, complete: s >= max, steps, materials: [...totals.values()].sort((a, b) => b.count - a.count) };
}
