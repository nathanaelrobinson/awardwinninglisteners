# Standings race chart design

## Intent

With six weeks left (week 13 of 18), league members start to work out what must happen for them to win. For example: "if the Rams go 3-3, I win." The Simulations tab rolls whole seasons, but the first 12 weeks are already decided. Members want to see where each player can still finish, and what each player's teams must do.

A race chart on the Standings tab looks only forward from a chosen week. It shows each player's possible finishes as simulated seasons, and the team records that lead to a win. A member can set a team's record to test a scenario.

## Goals

- One chart shows every player's possible paths to week 18, from today's standings.
- One player at a time is highlighted. The other players fade.
- A table shows, for each player, their chance to win and the record each of their teams usually has in the seasons that player wins.
- A member can set one or more team records. The chart and every number then use only the seasons with those records.
- A member can move the start of the chart to an earlier week. Weeks before the latest completed week show real totals.

## Non-goals

- Do not change the Simulations tab. Members like it as it is, including "Single margin", the game grid and Resimulate.
- Do not show a list of the remaining games that swing the pool. Nate considered it and cut it.
- Do not rebuild the model as of a past week. The start-week control changes only the view (see Decisions).
- Do not change the model or the server-side simulation.

## Anti-goals

- Explanatory text. The card follows the site rule that every string must justify itself. Use clear numbers, column headers and states instead of sentences.
- A crowded phone layout. Most members use phones at about 390 px wide.
- A chart that loses the Monte Carlo look. Members love the translucent simulated-season lines on the Simulations tab.

## Constraints

- The site is React and TypeScript in `web/`, served by the FastAPI app on a Raspberry Pi. A merge to `main` deploys.
- The browser already rolls 100,000 seasons in a Web Worker from `GET /api/league/sim-model` (`web/src/sim.ts`, `web/src/sim.worker.ts`). `Rolled` holds a running win total for each player and remaining week (`paths`). It also holds a co-champion bitmask for each season (`winner`). It also holds home-win bits for every remaining game (`homeBits`, `stride`, `nGames`). Team records for a season come from `homeBits` and `model.games`.
- Real weekly totals for played weeks come from `playedHistory(model)` in `sim.ts`.
- The Simulations tab paints a 5,000-season sample on a canvas and computes every percentage from all 100,000 seasons. Reuse that rule.
- Standings is the landing page for most visits. Today the Simulations tab rolls seasons only when a member opens it. The race chart makes Standings roll seasons on every visit.
- Standings already shows each player's P(win) from the server (`/api/league/live`) and a "Win probability by week" movement chart (`MovementChart`).
- `playerColor(p)` in the web code gives each player's color.
- Pool ties count as a win for every tied player, so the chances can add up to more than 100%.

## Approaches considered

A. Read-only paths: the chart and the paths table, with no controls. This is the simplest, but members cannot test their own scenarios.

B. Full what-if: a record picker for every team and a winner picker for every game. This is the most flexible, but it puts too many controls on a phone.

C. Paths with one control: the same layout as A, but a member can tap a team's record to set it. This covers "the Rams must go 3-3" with one kind of control.

Nate picked C. For the chart, Nate picked one race chart with all players together over one small panel per player.

## Decisions

### Placement

- Nate does not want a new tab. The race chart and the paths table go in one card on the Standings tab, in place of the "Win probability today" card (`TickSpark` in `web/src/components/Standings.tsx`). Remove `TickSpark`.
- When the draft status is `done`, the card appears.
- It uses the same model and rolled seasons as Simulations. If a member opens both tabs in one session, share the rolled result so the worker does not roll twice. This is my call. The builder can share it in a simpler way.
- The rest of Standings does not change.
- Fetch the sim-model one time for each page load. Do not poll it. Roll the seasons in the worker when Standings opens, and show the card when the roll is done. The rest of Standings must not wait for the roll. This is my call.
- Keep the rolled seasons in one cache above both Standings and Simulations (in `App.tsx` or at module level), with `model.computed_at` as the key. Then a member who opens both tabs rolls one time. This is my call.
- Roll the same count as Simulations. If that is too slow on a phone, roll fewer seasons on small screens. The builder measures and decides.
- The card ignores the Standings "Score lens" select. The card always uses the sim-model. When no record is set, its chances come from the default view of `/api/league/live`. This is my call.
- The "current wins" in the paths table come from the Standings data (`/api/standings`), which includes commissioner overrides. Thus the table agrees with the cards above it. This is my call.
- The Standings table keeps the server's P(win). When no record is set, the paths table shows the same server value, so the page shows one number for each player. When a record is set, the paths table shows the chance from the matching seasons. This is my call.

### Race chart

- The x-axis is the week number, labeled "Week". The y-axis is total pool wins, labeled "Wins".
- The chart starts at the latest completed week by default. A control lets the member pick an earlier start week, down to week 1. The end is always week 18.
- From the start week to the latest completed week, each player has one solid line of real totals. From the latest completed week to week 18, each player has a fan of simulated seasons in their color.
- Each line is one simulated season. Paint a sample of about 5,000 seasons, the same as Simulations.
- Each player has a label at the right end of the chart with their name and median final total, in their color.
- One player is highlighted. Their lines are stronger and drawn on top. Other players' lines, labels and table rows fade. A tap on a chart label or a table row changes the highlighted player.
- The default highlight is the signed-in player. For a visitor who is not signed in, it is the player with the highest chance to win.

### Paths table

- One row for each player, in order of chance to win: name in their color, current wins, chance to win.
- Then one chip for each of their teams with a record from the latest completed week to week 18, for example "LA 4-2".
- That record includes games of the current week that are already final (`model.played`), and the simulated results for the games left (`model.games`). Thus a chip does not change from "3-3" to "3-2" during the week. A set record that conflicts with a final result matches no seasons. This is my call. The record is the most common remaining record of that team in the seasons where that player finishes first (co-champions count).
- A player who finishes first in no season shows "out" in place of a chance, and no chips.

### Setting a record

- A tap on a chip that is not set sets that team's remaining record to the record shown.
- A member can set more than one record. The set records apply together.
- When any record is set, the chart and every number in the table use only the seasons that match all set records. A "Clear" control shows while any record is set.
- Set chips have a distinct filled style.
- A tap on a set chip opens a small picker of the possible records (0 wins through all wins), with "Clear" first. Thus a member can also set a record other than the one shown. This is my call.
- A set chip stays visible when its player becomes "out", so the member can clear it. This is my call.
- If the set records match fewer than 1,000 seasons, show the count of matching seasons in place of the chances. If they match none, say "No seasons" and keep the chips so the member can clear them.

### Text

- No helper sentences. The only words are the card title, the axis labels, player names, team codes, records, percentages, "out", "Clear", "No seasons", and the start-week control.

## Left to the builder

- Colors for players: if the site has player colors, use them. Otherwise, pick a set that reads in light and dark themes.
- Line opacity values, so that the highlighted player stands out and the faded players stay visible as context.
- The form of the start-week control (select, stepper or slider). It must fit the phone layout.
- How to compute the most common record per team per player fast enough on a phone. Compute it once per roll and once per change in set records.
- Tests: for the pure functions, follow `web/src/sim.test.ts`. The pure functions are the record per team per season, the record filter, and the most common record when a player wins.
