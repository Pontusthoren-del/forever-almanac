// Global search index, built at build time from all data.
import { load, guides, allPicks } from "../lib/data";
export function GET() {
  const docs: any[] = [];
  let n = 0;
  const add = (type: string, title: string, href: string, sub = "", text = "", q?: number) => docs.push({ id: ++n, type, title, href, sub, text, q });
  const { classes } = load("classes.json");
  for (const c of classes) {
    add("Class", c.name, `/classes/${c.id}/`, c.roles.join(", "));
    for (const s of c.specs) {
      add("Spec", `${s.name} ${c.name}`, `/classes/${c.id}/`, s.role);
      add("BIS", `${s.name} ${c.name} BiS`, `/bis/${c.id}/${s.id}/`, "Best in slot");
    }
  }
  const P = load("professions.json");
  for (const p of P.professions) add("Profession", p.name, `/professions/${p.id}/`, p.type.replace("primary-", ""));
  for (const g of guides()) add("Guide", g.title, `/guides/${g.slug}/`, g.category, g.summary);
  const R = load("raids.json");
  for (const r of R.raids) add("Raid", r.name, `/raids/#${r.id}`, `${r.size}-player`);
  for (const p of load("hotfixes.json", { posts: [] }).posts) add("Update", p.title, p.url, p.date);
  for (const p of P.professions) {
    const rec = load(`recipes/${p.id}.json`, null);
    for (const r of rec?.recipes || []) add("Recipe", r.name, `/professions/${p.id}/`, p.name);
  }
  // BiS items: one entry per item, linked to the first spec list that picks it.
  const seen = new Map<string, any>();
  for (const c of classes) for (const s of c.specs) for (const pk of allPicks(load(`specs/${c.id}-${s.id}.json`, null))) {
    const k = pk.name.toLowerCase(); const e = seen.get(k);
    if (e) e.n++; else seen.set(k, { name: pk.name, loc: pk.location, href: `/bis/${c.id}/${s.id}/${pk.phase === "raid" ? "#raid" : ""}`, phase: pk.phase, n: 1 });
  }
  for (const e of seen.values()) add("BiS item", e.name, e.href, e.loc || "", `${e.phase === "raid" ? "Phase 1 raid" : "Pre-raid"} · in ${e.n} lists`);
  add("Guide", "Farming locations", "/guides/farming/", "Farming", "leather cloth farm spots");
  for (const m of load("farming.json", { materials: [] }).materials) add("Farming", m.name, `/guides/farming/#${m.id}`, "Farming spots", m.spots.map((x: any) => x[0]).join(", "));
  const items = load("items/items.json", { items: [] });
  for (const it of items.items) add("Item", it[1], `https://www.wowhead.com/forever/item=${it[0]}`, `ilvl ${it[3]}`, "", it[2]);
  return new Response(JSON.stringify(docs), { headers: { "Content-Type": "application/json" } });
}
