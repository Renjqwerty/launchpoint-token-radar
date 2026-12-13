# Launchpoint — token launch radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Renjqwerty/launchpoint-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Renjqwerty/launchpoint-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Entry for the [Build the best token launch radar](https://make.fun/bounty/token-radar-01) bounty.

Ranks DeFi protocols that record no token yet by an implied launch value, with a costed farm plan for each.

- `main.ts` (Node 22, standard library only) reads the sealed protocol snapshot and writes `board.json`, the page's data, the dashboard, screenshots and the dossier.
- `dashboard/model.js` is the whole model. The page runs the same file in the browser, refits the board from the raw snapshot and checks it against `board.json` (the 6 self-checks in the header).

**Implied value = value if launched × launch odds**

- *Value if launched*: Huber-weighted ridge regression of ln market cap on TVL and the terms that survive a 5-fold held-out test, fitted on protocols whose token trades.
- *Launch odds*: ridge logistic regression — does a look-alike protocol (size, days tracked with no token, category, 7-day growth) record a token? Held-out AUC and calibration are on the Model tab.
- 120 bootstrap refits give every row a p10–p90 value band and rank range.
- Farm plan: expected airdrop on your deposit vs gas on the cheapest listed chain and a yearly risk hurdle per category family → Farm / Marginal / Watch.

Run: `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input snapshot.json`, then open `out/dashboard/index.html`.

Not advice. A protocol here *records* no token in DefiLlama's index; it may still have one.
