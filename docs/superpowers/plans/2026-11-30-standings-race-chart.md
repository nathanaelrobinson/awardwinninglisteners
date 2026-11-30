# Standings Race Chart Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the "Win probability today" card on Standings with a race chart and a paths table. The chart shows simulated paths to week 18. In the table, a member can set team records.

**Architecture:** All work is in the browser. Pure functions in a new `web/src/race.ts` turn the existing `Rolled` result into team records, a season filter, likely records and chances. A new `web/src/rollCache.ts` fetches the sim-model one time per page load and rolls seasons one time per key. Standings and Simulations share it. A new `RaceCard` component draws the canvas chart and the table.

**Tech Stack:** React 19, TypeScript, Vite, 2D canvas, `node --test` with `--experimental-strip-types`.

**Spec:** `docs/superpowers/specs/2026-11-30-standings-race-chart-design.md`

## Global Constraints

- Work in `/Users/naterobinson/Projects/personal/awl-race` on branch `docs/race-tab-design`. Never push to `main`.
- Do not change the Simulations tab's behavior or look. Only its roll plumbing moves to `rollCache.ts`.
- Do not change the server or the model.
- No helper sentences. The card can show only these words: the card title, "Week", "Wins", player names, team codes, records and percentages. It can also show "out", "Clear", "No seasons" and the start-week control.
- Paint about 5,000 seasons. Compute every number from all matching seasons.
- Roll count and seed are the Simulations defaults: 100,000 seasons, seed 12345. If the roll takes more than 3 s on a phone-width screen, roll 20,000 on screens narrower than 600 px.
- Pool ties count as a win for every tied player (`finishedFirst`).
- Code comments use ASD-STE100 Simplified Technical English: active voice, simple tenses, at most 25 words for a descriptive sentence.
- Web checks: `cd web && npm test && npm run build && npx oxlint src` must pass after each task.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Mid-week (Thursday game final): a team's record counts that final, so "LA 3-3" stays six games. A set record that a final already rules out gives "No seasons". Test in Task 1.
2. Bye weeks: a team with five games left from the start week offers records 0-5 to 5-0 only. Test in Task 1.
3. A visitor who is not signed in, or a signed-in commissioner who is not a player: the highlight falls back to the player with the highest server P(win). Test in Task 3.
4. A set record on a team whose player becomes "out": the chip stays visible and can be cleared. Test in Task 3.
5. Sim-model 404 or a worker error: the card does not render, and the rest of Standings works as before. Test in Task 2.

---

### Task 1: Pure race functions

**Files:**
- Create: `web/src/race.ts`
- Create: `web/src/race.test.ts`
- Modify: `web/package.json` (test script runs both test files: `node --experimental-strip-types --test src/sim.test.ts src/race.test.ts`)

**Interfaces:**
- Consumes: `SimModel`, `Rolled`, `gameHome`, `finishedFirst` from `web/src/sim.ts`.
- Produces:
  - `type TeamRecords = { wins: Uint8Array; games: Uint8Array; nTeams: number }`. `wins[s * nTeams + t]` is team `t`'s wins from the start of the first remaining week to week 18 in season `s`. `games[t]` is the count of those games. Team index follows `model.teams`.
  - `teamRecords(m: SimModel, r: Rolled): TeamRecords`. A final in `m.played` from week `m.weeks[0]` or later counts in `games` for every season. When the team won that final, it also counts in `wins`. A tie counts as a game and not as a win.
  - `type RecordSet = Map<number, number>` (team index to wins).
  - `matchMask(tr: TeamRecords, nSims: number, set: RecordSet): Uint8Array`. If the season matches every entry, its value is 1. An empty set gives all 1.
  - `chances(winner: Uint8Array, mask: Uint8Array, nPlayers: number): { n: number; pwin: number[] }`.
  - `likelyRecord(tr: TeamRecords, winner: Uint8Array, mask: Uint8Array, team: number, pi: number): number | null`. It gives the most common wins in the matching seasons where `pi` finishes first. With no such season, it gives null. A tie goes to the higher win count.
  - `medianFinal(r: Rolled, mask: Uint8Array, pi: number): number | null` gives the median of the last path point over the matching seasons.
  - `sampleSeasons(mask: Uint8Array, k: number): number[]` gives at most `k` matching indices. The indices are evenly spaced and the same for each call.
  - `recordLabel(wins: number, games: number): string` returns the wins, a hyphen, and the losses (`recordLabel(4, 6)` is `'4-2'`).

- [ ] **Step 1: Write the failing tests** in `web/src/race.test.ts`. Copy the `toy()` fixture from `sim.test.ts`. Tests and assertions:
  - `teamRecords counts current-week finals`: model with `weeks: [2]`, `played: [[2,'BUF','NYJ',1,20,10]]`, `games: [[2,'NYJ','BUF',null]]` (a second week-2 game, bye-free toy). After `rollAll(m, 50, 1)`, `games` for BUF and NYJ is 2, and every season has BUF wins >= 1.
  - `teamRecords ignores finals from earlier weeks`: a week-1 final with `weeks: [2]` adds nothing to `games`.
  - `a tie is a game and not a win`: final with result -1 gives `games` 1 and `wins` 0 for both teams.
  - `bye week gives fewer games`: a team with no game in one remaining week has `games` one lower than a team that plays every week.
  - `matchMask with an empty set matches every season`: sum of mask equals `nSims`.
  - `matchMask rules out a record a final makes impossible`: with the BUF final won, `set = {BUF: 0}` gives sum 0.
  - `chances divides wins by matching seasons and counts co-champions`: hand-built `winner = [0b11, 0b01, 0b10]` and mask `[1,1,0]` give `n = 2`, `pwin = [1, 0.5]`.
  - `likelyRecord picks the most common wins and breaks ties high`: hand-built `TeamRecords` with wins 2,3,3,2 in four winning seasons returns 3.
  - `likelyRecord is null when the player wins no matching season`.
  - `medianFinal over matching seasons`: hand-built `paths` give the expected median.
  - `sampleSeasons returns at most k matching indices in order`.
  - `recordLabel(4, 6)` is `'4-2'`.

- [ ] **Step 2: Run** `cd web && npm test`. Expected: FAIL, `race.ts` not found.

- [ ] **Step 3: Implement** the functions in `web/src/race.ts` with the signatures above. Build `wins` in one pass over seasons and games with `gameHome`, starting each season from the finals' wins.

- [ ] **Step 4: Run** `cd web && npm test`. Expected: all tests in both files PASS.

- [ ] **Step 5: Commit** `web/src/race.ts web/src/race.test.ts web/package.json` with message "Add the record, filter and chance functions for the race chart."

### Task 2: Shared model and roll cache

**Files:**
- Create: `web/src/rollCache.ts`
- Modify: `web/src/components/Simulations.tsx:92-150` (replace its model fetch, worker and `cohorts` map with the cache. Keep its busy state and progress display.)

**Interfaces:**
- Consumes: `getSimModel` from `web/src/league.ts`, `RollRequest` and `RollResponse` from `web/src/sim.worker.ts`, and `rollAll` from `web/src/sim.ts`.
- Produces:
  - `loadSimModel(): Promise<SimModel>`. One fetch for each page load. A rejected fetch is not cached, so a later call tries again.
  - `getRolled(m: SimModel, nSims: number, seed: number, onProgress?: (done: number) => void): Promise<Rolled>`. Key `` `${m.computed_at}|${nSims}|${seed}` ``. A second call with the same key returns the same promise. One module-level worker. Without a worker, roll on the main thread after a 16 ms timeout, the same as Simulations today.
  - `DEFAULT_SIMS = 100000`, `DEFAULT_SEED = 12345`.

- [ ] **Step 1: Write the failing test** in `web/src/race.test.ts` for the cache key only, because `node --test` has no `Worker`: `getRolled returns one promise for one key` with `globalThis.Worker` undefined, two calls with the same toy model, `assert.equal(p1, p2)`, and both resolve to a `Rolled` with `nSims` 10. Add `loadSimModel does not keep a failed fetch`: stub the fetch to reject one time and then resolve. The first call rejects and the second call resolves.
- [ ] **Step 2: Run** `cd web && npm test`. Expected: FAIL, `rollCache.ts` not found.
- [ ] **Step 3: Implement** `rollCache.ts`. Then change `Simulations.tsx` to call `loadSimModel()` and `getRolled(model, nSims, seed, setDone)`. Keep its `Resimulate`, sim-count and seed controls working: a new seed or count is a new key.
- [ ] **Step 4: Run** `cd web && npm test && npm run build && npx oxlint src`. Expected: PASS. Then `npm run dev`, open Simulations, and check that Resimulate, the views and the game grid work as before.
- [ ] **Step 5: Commit** with message "Share one sim-model fetch and one roll for each seed between tabs."

### Task 3: Race card on Standings

**Files:**
- Create: `web/src/components/RaceCard.tsx`
- Modify: `web/src/components/Standings.tsx` (render `<RaceCard>` in place of `<TickSpark>`. Delete `TickSpark`. If nothing else uses `thinAxis` and `dodgeY`, delete them.)
- Modify: `web/src/live.css` (card styles that reuse `.card` and `.eyebrow`)
- Test: `web/src/race.test.ts`

**Interfaces:**
- Consumes: Task 1 functions, Task 2 `loadSimModel`, `getRolled`, `DEFAULT_SIMS` and `DEFAULT_SEED`. Also `playedHistory` and `finishedFirst` from `sim.ts`, and `playerColor` from `colors.ts`.
- Produces:
  - `RaceCard(props: { me: string | null; serverPwin: Record<string, number>; currentWins: Record<string, number> })`. Standings passes `pwinBy` from its default view (`live.views.blend ?? live.rows`, not the lens), and each player's total from its standings data, which includes overrides.
  - `defaultHighlight(players: string[], me: string | null, serverPwin: Record<string, number>): string` in `race.ts`. If `me` is a player, it returns `me`. Otherwise it returns the player with the highest server P(win).
  - `visibleChips(likely: number | null, isSet: boolean): boolean` in `race.ts`. If there is a likely record or the chip is set, it returns true.

- [ ] **Step 1: Write the failing tests** in `web/src/race.test.ts`:
  - `defaultHighlight picks the signed-in player`.
  - `defaultHighlight falls back to the highest P(win) for a visitor or a non-player`.
  - `visibleChips keeps a set chip for a player who is out`: `visibleChips(null, true)` is true and `visibleChips(null, false)` is false.
- [ ] **Step 2: Run** `cd web && npm test`. Expected: FAIL.
- [ ] **Step 3: Implement** `defaultHighlight` and `visibleChips` in `race.ts`, then `RaceCard.tsx`:
  - Card title "Race". Render nothing until the model and roll resolve, and nothing on a model or roll error.
  - Start-week control: a `<select>` from week 1 to the latest completed week (`m.weeks[0] - 1`), default the latest completed week.
  - Canvas chart: solid real lines from `playedHistory` for the start week to the latest completed week. Fans from `rolled.paths` for the remaining weeks, drawn from `sampleSeasons(mask, 5000)`. X labels are week numbers with the axis title "Week". Y axis title "Wins". End labels: name and `medianFinal`, in `playerColor(p).bg`, clickable. The highlighted player draws last with stronger alpha. Other players fade.
  - Paths table: rows in order of chance. Each row has the name in player color, `currentWins[p]`, and the chance. If no record is set, the chance is `serverPwin[p]`. Otherwise it is `chances(...).pwin` from the mask. If the chance is 0, show "out". Chips use `likelyRecord` and `recordLabel`. If `visibleChips` is true, show the chip. A tap on a row highlights that player.
  - Chips: a tap on an unset chip sets the shown record. A tap on a set chip opens a picker with "Clear" first, then every record from `0-n` to `n-0` for that team's `games`. Set chips use a filled style. If any record is set, show a "Clear" control.
  - When the mask matches fewer than 1,000 seasons, show the match count in place of chances. When it matches none, show "No seasons".
  - At 390 px wide, the card must not scroll sideways. Chips wrap.
- [ ] **Step 4: Run** `cd web && npm test && npm run build && npx oxlint src`. Expected: PASS. Then `npm run dev`. On Standings at 390 px and at desktop width, do these checks:
  - Highlight a player by label and by row.
  - Set and clear a record, and use the picker.
  - Pick an earlier start week.
  - Make sure that the old "Win probability today" card is gone.
  - Note the roll time in a 390 px window, for the 3 s rule in Global Constraints.
- [ ] **Step 5: Commit** with message "Replace the Win probability today card with the race chart and paths table."

### Task 4: Pull request

- [ ] **Step 1:** `git push -u origin docs/race-tab-design`.
- [ ] **Step 2:** `gh pr create --base main` with a plain-prose body. Say what the card shows and list the decisions marked "my call" in the spec. Give the test counts and the measured roll time. Say that a merge deploys to the Pi. End with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
