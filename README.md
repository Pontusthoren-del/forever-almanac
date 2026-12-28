# Forever Almanac – WoW Forever database & guide hub

Fan site for World of Warcraft: Forever (EU): BiS lists, class guides, professions, guides, raids, an item database and global search.
Every fact carries a source and a label (Official / Community data / Community guide / Our recommendation), and a job checks all sources every night.

Free to run: GitHub stores the code and data, GitHub Actions runs the daily check, GitHub Pages hosts the site.

## Put it online (about 10 minutes, free)

1. Create a free account on https://github.com and a new **public** repository, e.g. `wowforever-hub`.
2. Upload all files from this folder to it (on the repo page: *Add file → Upload files*, drag the folder contents in, *Commit*).
   Make sure the hidden `.github` folder is included.
3. In the repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. **Actions** tab → *Daily data check & deploy* → **Run workflow**.
   The first run checks every source and publishes the site at `https://<your-username>.github.io/wowforever-hub/`.

After that it runs by itself every day at 04:17 UTC. You can follow every run in the Actions tab, and on the site's **Updates** page.

## How the daily check works (`scripts/update.mjs`)

| Source | What it does | Applied |
|---|---|---|
| Blizzard forums | Finds new *WoW: Forever* hotfix / patch-note posts (title, date, link) | automatically |
| WoW Forever game files (via wago.tools) | Detects a new client build and re-imports items and recipes (reagents, skill-up colours) | automatically |
| Warcraft Wiki recipe tables | Where each recipe is learned (trainer, drop, vendor…); combined with game data into recipe tables and leveling routes | automatically |
| Warcraft Wiki | Compares revision ids of tracked pages; links the exact diff | flagged for review |
| Community guides (BiS sources, rotations, consumables…) | Detects a changed page or "last updated" date; never copies text | flagged for review |

- `data/status.json` – when each source was last checked, last changed, and whether it failed.
- `data/changelog.json` – every observed change. Set `"reviewed": true` once you have handled a flagged one.
- "Last data check" moves on every run; "Last content change" only when a source actually changed.
- Failing sources are shown as failed on the Updates page, never hidden.

`npm run test:update` runs the job offline against fake responses and checks that baselines, no-change runs, real changes and failures are all handled correctly. It runs before every daily check.

## Adding content

- **Guides:** add a Markdown file to `src/content/guides/` (copy an existing one; keep `sources`, `tier`, `verified`).
- **BiS lists:** add or edit a source file in `data/bis-sources/`. Header lines: `# source: Name – description`, `# tier: …`, and `# phase: raid` for raid lists (default is pre-raid). `npm run build` re-merges them (or run `npm run build:bis` alone). Current sources: pre-raid = gamingcy, rankedboost, timesaver; raid = raid-skycoach, raid-kovarel, raid-epiccarry.
- **Rotation notes:** `data/class-notes/method.json` and `data/class-notes/conquestcapped.json` (the class page shows both when a spec has both).
- **Profession routes, trainers, notes:** `data/profession-guides/wow-professions.json`. **Farming spots:** `data/farming.json`. **Consumables:** `data/consumables.json`.
- **New source to monitor:** add it to `data/sources.json`.

Pages without verified data show a clear "No verified data yet" notice. Don't replace that with guesses.

## Local development

```
npm install
npm run dev        # http://localhost:4321
npm run update     # run the real source check (needs internet)
npm run build
```

Node 22.12 or newer. Not affiliated with Blizzard Entertainment.
