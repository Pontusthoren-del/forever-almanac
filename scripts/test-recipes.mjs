// Offline tests for recipe parsing and the leveling-route calculator (made-up test data, never shipped).
import assert from "node:assert/strict";
import { parseCsv } from "./sources/checkers.mjs";
import { recipesFromClient, parseWikiRecipeTables, levelingRoute, skillUpChance } from "./sources/recipes.mjs";

const csv = (s) => parseCsv(s.trim());
const tables = {
  SkillLineAbility: csv(`
ID,SkillLine,Spell,MinSkillLineRank,TrivialSkillLineRankHigh,TrivialSkillLineRankLow
1,171,100,1,60,20
2,171,101,50,110,80
3,171,102,100,200,150
4,171,103,1,0,0
5,164,200,1,40,15`),
  SpellName: csv(`
ID,Name_lang
100,Test Potion A
101,Test Potion B
102,"Test Potion C, Strong"
103,Not A Recipe
200,Test Bar`),
  SpellReagents: csv(`
ID,SpellID,Reagent_0,Reagent_1,ReagentCount_0,ReagentCount_1
1,100,9001,9002,1,1
2,101,9001,0,2,0
3,102,9003,9002,3,1
4,200,9004,0,1,0`),
  SpellEffect: csv(`
ID,SpellID,Effect,EffectItemType
1,100,24,8001
2,101,24,8002
3,102,24,8003
4,103,6,0
5,200,24,8004`),
};
const itemNames = new Map([[9001, ["Herb", 1]], [9002, ["Vial", 1]], [9003, ["Rare Herb", 1]], [8003, ["Test Potion C, Strong", 2]]]);
const byProf = recipesFromClient(tables, itemNames);
assert.equal(byProf.alchemy.length, 3, "abilities without skill range are not recipes");
assert.equal(byProf.blacksmithing.length, 1);
const c = byProf.alchemy.find((r) => r.spellId === 102);
assert.deepEqual(c.skill, { orange: 100, yellow: 150, green: 175, grey: 200 }, "green is the midpoint of yellow and grey");
assert.deepEqual(c.reagents, [{ itemId: 9003, name: "Rare Herb", count: 3 }, { itemId: 9002, name: "Vial", count: 1 }]);
assert.equal(c.quality, 2);

assert.throws(() => recipesFromClient({ ...tables, SkillLineAbility: csv("ID,SkillLine,Spell\n1,171,100") }, itemNames), /columns not found/, "schema changes fail loudly");

// Skill-up chance
const a = byProf.alchemy[0];
assert.equal(skillUpChance(a, 10), 1);
assert.equal(skillUpChance(a, 40), 0.5);
assert.equal(skillUpChance(a, 60), 0);

// Wiki tables
const html = `<table class="wikitable"><tr><th>Item</th><th>Skill</th><th>Type</th><th>New?</th><th>Source</th></tr>
<tr><td><a href="/x">[Test Potion A]</a></td><td>1</td><td>Potion</td><td>NEW</td><td>Trainer</td></tr>
<tr><td>Test Potion B</td><td>50</td><td>Potion</td><td>Old</td><td>Automatic</td></tr>
<tr><td>Test Potion C, Strong</td><td>100</td><td>Elixir</td><td>Old</td><td>Drop</td></tr></table>`;
const rows = parseWikiRecipeTables(html);
assert.equal(rows.length, 3);
assert.deepEqual(rows[0], { name: "Test Potion A", skill: 1, type: "Potion", isNew: true, source: "Trainer" });

// Route: only trainer recipes when wiki info exists; C (drop) must be excluded, so the route stops at B's grey (110).
const wikiSource = new Map(rows.map((r) => [r.name.toLowerCase(), r.source]));
const route = levelingRoute(byProf.alchemy, { max: 300, wikiSource });
assert.ok(route.steps.every((s) => s.spellId !== 102), "drop-only recipe not used");
assert.equal(route.reached, 110);
assert.equal(route.complete, false, "incomplete routes are reported as incomplete");
assert.equal(route.steps[0].from, 1);
assert.ok(route.materials.find((m) => m.name === "Herb").count > 0);
// Without wiki info every recipe is allowed and the route continues further.
const open = levelingRoute(byProf.alchemy, { max: 300 });
assert.ok(open.reached > 110);
console.log("All recipe tests passed.");
