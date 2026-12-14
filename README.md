# Civilization Zero

Civilization Zero starts with a deterministic, headless survival engine. One hundred autonomous founders explore a seeded mainland and try to stay alive on an island of 128, 256 or 512 squares. Food and water are finite, needs accrue every simulated hour, and the engine accounts for every unit gained, transferred, consumed, stolen or lost. People form households, open small stalls, fall ill, fight over scarce supplies, choose leaders, hold the faiths they arrived with and invent new ones. There are no scripted events or hidden supplies.

## Human Nature

Advance a few days and choose **Bonds**. **Find trust** and **Find a rivalry** jump to the strongest positive or negative tie between living people that meets the threshold. **View profile** opens the selected person's traits, standing, recent memories and contacts. Click a contact to see the other side. Trust can be one-sided. A gray button means no qualifying connection exists yet.

**Moving a world from Generations:** use **Download file** in the old site and **Open a file** in Human Nature. Browser libraries are local to each site. The version 10 checksum is verified before migration. Existing decisions and family history remain intact. Social traits are seeded by person ID and island seed, and personal histories begin after the last saved hour. New saves use version 11. Keep the original file for the older site.

## Generations and the living atlas

Use **New island** to choose a living population limit from 100 to 1024 (default 512). Select **Generations** to compare cohorts. Under **Follow a person**, select a generation to find a living representative, or an archived member if none survive. Follow family links across five generations. A dagger marks a deceased relative. Children can learn up to four resource locations from their parents.

Choose **Settlements** for claimed land, tap unoccupied land to zoom and inspect local stocks, and use **Centre** to return to the island. The Weather button toggles decorative clouds, rain and snow. Seasonal terrain, elevation, paths and settlement claims come from the engine. Cosmetic weather never changes resources. The **Rain** intervention still affects real water stocks.

Schema and rules 11 accept new worlds and checkpoints from versions 10 and 11. Use a version 9 release for version 9 saves. The archive grows with population history and portable saves are limited to 16 MiB. Survival over many generations depends on the island and its people.

## Run it

Tap **Run** in FreeMilk to open **Survival Lab**. Pick **Small**, **Large** or **Huge** for the island, press Play, tap a dot or use the person picker to follow someone, and switch to **Food**, **Water** or **Faiths**. The year turns through spring, summer, autumn and winter: winter slows regrowth, stops timber regrowth and freezes water sources until fire is discovered, and makes every step harder. The land is alive — forests regrow timber, tired soil recovers slowly, coasts refill water faster, worn paths make travel cheaper (and show as brown roads on the map), settlements claim the land around them, and herds of game wander and can be hunted. A settlement of six residents chooses a leader, adopts a rule and takes a name, shown beside its ring. **What happened to them** is the chronicle: follow a person, read their settlement and their life story, and slide the day to read back through the log. **Go back in time** rewinds the *view* to an earlier day from the moments the engine kept, without changing the live world, and **Return to now** brings today back. **Keep an island** saves a named world on this device, lists saved worlds to reopen them, and can download or open a checkpoint file. **God's hand** lets you choose **Rain**, **Bounty**, **Blight** or **Omen** and tap the map; each act waits a week, moves real stock, and is not forced on anyone. People write their own plan at dawn, and a sign can draw pilgrims or split a faith. **Who is sick, who died** lists people by name; **What do they believe?** lists each faith with its followers. The map darkens at night, shows recent trails, paths, herds and settlement land. Founders arrive as Christians, Muslims, Hindus, Buddhists, Jews or with no faith. People take one or more partners only with consent, open stalls, buy or rob them, fall ill and fight when desperate or wronged. A sharp-minded person at a finished shelter can work out toolmaking, medicine or fire, and a settlement of six residents chooses a leader and a rule. Time can also jump by an hour, a day, 30 days, or one year. **For researchers** offers a fingerprint check that also replays your signs; long runs can use the CLI. It does not autosave or run in the background. Portable checkpoints and full event exports are available through the CLI.

Use Node.js 24 to run the CLI. The CLI and Node tests use native TypeScript stripping and require no installed packages. Install the pinned development tools for the browser build and type check.

```sh
node apps/cli/main.mjs run --seed 42 --population 512 --ticks 720 --inspect 1
node apps/cli/main.mjs run --seed 42 --ticks 100 --save world.cz0.json
node apps/cli/main.mjs replay --load world.cz0.json
node apps/cli/main.mjs run --load world.cz0.json --ticks 620
node apps/cli/main.mjs run --seed 42 --ticks 720 --events > world.jsonl
npm install
npm run dev
```

`run --load` continues for the requested number of *additional* ticks. `replay --load` re-executes from the initial seed, re-applies the logged signs at the ticks they happened, and compares the resulting canonical SHA-256 state digest at the saved tick. `--events` writes ordered JSON Lines before the final manifest; no past events are reconstructed when merely continuing. See `node apps/cli/main.mjs --help` for terrain and scarcity knobs, including `--replenishment 0` for no stock regeneration. Saves are portable checksummed files, not signatures or full event archives. An original seed is reproducible only with the same resolved config and rules/generator/PRNG versions.

## Verification

```sh
npm test             # Unit/invariant and CLI integration checks
npm run calibrate    # 5 fixed baseline seeds and 20 held-out seeds at day 30
npm run soak         # Two 10,000-tick invariant runs
npm run bench        # Tick timing, living workload and process RSS
npm run verify       # Typecheck, tests, and calibration gate
npm run build        # Verify, bundle, write dist/calibration.json, and run the short soak
```

The baseline gate is at least 60 founders alive at tick 720 per fixed seed. It is not a survival promise for arbitrary seeds or settings. The preview build writes the full per-seed report to `/calibration.json`. Long-run active soak results and cross-browser parity are separate from the build gate. See [the rules](docs/survival-rules.md) for rationale and model limits.

- `packages/sim-core`: seeded geography, agents, decisions, ticks and resource accounting.
- `packages/sim-format`: canonical hashing and validation of checkpoint files.
- `apps/cli`: headless generation, batch execution, JSON Lines and replay.
- `apps/diagnostics`: a small Worker-backed browser view using the same engine.

People are born women or men. They form households by consent, can take more than one partner if everyone agrees, build shelters, rescue their children with supplies, open and inherit stalls, fall ill, fight over supplies, discover toolmaking, medicine and fire, choose leaders, hold or invent faiths, split over a sign, and die of deprivation, wounds, illness, or old age. Each adult also writes a daily plan that nudges what they already want to do. The year turns through four seasons, the land regrows and tires, paths wear where people walk, settlements claim their surroundings, and wild herds wander and can be hunted. Births, discoveries, faiths and governments depend on local conditions and are not guaranteed. Islands come in three sizes (128, 256 or 512 squares wide). Deaths free population slots. IDs and ancestry persist in the archive. Stone, predators and fishing are not modelled yet. This version uses a new save schema and ruleset; retain the previous release to open its older checkpoints. No agriculture, states beyond a settlement leader, or AI narratives yet.
