// Joins recipe data from the game files (data/recipes-client) with where-to-learn info from Warcraft Wiki
// (data/recipes-wiki) and computes a leveling route. Output: data/recipes/<profession>.json
// Called at the end of every daily run; can also be run alone: node scripts/merge-recipes.mjs
import { readJson, writeJson } from "./lib.mjs";
import { PROFESSIONS, levelingRoute } from "./sources/recipes.mjs";
import { fileURLToPath } from "node:url";

export async function mergeRecipes() {
  const done = [];
  for (const prof of Object.keys(PROFESSIONS)) {
    const client = await readJson(`recipes-client/${prof}.json`, null);
    const wiki = await readJson(`recipes-wiki/${prof}.json`, null);
    if (!client && !wiki) continue;
    const wikiBy = new Map((wiki?.rows || []).map((r) => [r.name.toLowerCase(), r]));
    const recipes = (client?.recipes || []).map((r) => {
      const w = wikiBy.get(r.name.toLowerCase());
      return { ...r, learnedFrom: w?.source || null, isNew: w ? w.isNew : null, type: w?.type || null };
    });
    // Wiki-only rows (no game data yet): list them without reagents so nothing silently disappears.
    const clientNames = new Set(recipes.map((r) => r.name.toLowerCase()));
    const wikiOnly = (wiki?.rows || []).filter((r) => !clientNames.has(r.name.toLowerCase()))
      .map((r) => ({ name: r.name, skill: r.skill ? { orange: r.skill } : null, reagents: [], learnedFrom: r.source, isNew: r.isNew, type: r.type, wikiOnly: true }));
    const wikiSource = new Map(recipes.filter((r) => r.learnedFrom).map((r) => [r.name.toLowerCase(), r.learnedFrom]));
    const route = recipes.length ? levelingRoute(recipes, { wikiSource: wiki ? wikiSource : new Map() }) : null;
    await writeJson(`recipes/${prof}.json`, {
      profession: prof,
      generated: new Date().toISOString().slice(0, 10),
      clientBuild: client?.build || null,
      wiki: wiki ? { url: wiki.url, revid: wiki.revid, license: wiki.license } : null,
      recipes: [...recipes, ...wikiOnly],
      leveling: route && {
        ...route,
        method: wiki
          ? "Calculated by Forever Almanac from the game files: at each skill point the trainer recipe with the fewest expected materials per skill-up. Recipe sources from Warcraft Wiki."
          : "Calculated by Forever Almanac from the game files. Recipe sources not available yet, so the route may use recipes that are not sold by trainers.",
      },
    });
    done.push(`${prof}: ${recipes.length} game + ${wikiOnly.length} wiki-only${route ? `, route to ${route.reached}` : ""}`);
  }
  return done;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log((await mergeRecipes()).join("\n") || "no recipe data yet");
