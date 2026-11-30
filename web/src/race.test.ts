// web/src/race.test.ts
//
// The race card on Standings reads team records, a record filter and chances
// from the rolled seasons. These tests pin that arithmetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rollAll, type Rolled, type SimModel } from './sim.ts';
import {
  chances,
  defaultHighlight,
  fanAlpha,
  finalLabel,
  hasRemaining,
  likelyRecords,
  likelyRecord,
  matchMask,
  medianFinal,
  quantilePath,
  recordLabel,
  sampleSeasons,
  teamRecords,
  teamSeason,
  type TeamRecords,
  visibleChips,
} from './race.ts';

function toy(over: Partial<SimModel> = {}): SimModel {
  return {
    week: 1,
    computed_at: 0,
    ratings_fetched_at: null,
    hfa: 0,
    scale: 13.5,
    players: ['Nate', 'Evan'],
    rosters: { Nate: ['BUF'], Evan: ['NYJ'] },
    teams: ['BUF', 'NYJ'],
    sources: ['kalshi', 'epa'],
    weights: [0.5, 0.5],
    strength: [[7, -7], [-7, 7]],
    sigma: [0, 0],
    banked: [0, 0],
    weeks: [1],
    games: [[1, 'BUF', 'NYJ', 0.8]],
    played: [],
    ...over,
  };
}

// A week-2 model where BUF already beat NYJ on Thursday and one game is left.
const midWeek = () => toy({
  week: 2,
  weeks: [2],
  banked: [1, 0],
  played: [[2, 'BUF', 'NYJ', 1, 20, 10]],
  games: [[2, 'NYJ', 'BUF', null]],
});

const BUF = 0, NYJ = 1;

test('teamRecords counts current-week finals', () => {
  const m = midWeek();
  const r = rollAll(m, 50, 1);
  const tr = teamRecords(m, r);
  assert.equal(tr.games[BUF], 2);
  assert.equal(tr.games[NYJ], 2);
  for (let s = 0; s < r.nSims; s++) assert.ok(tr.wins[s * tr.nTeams + BUF] >= 1);
});

test('teamRecords ignores finals from earlier weeks', () => {
  const m = toy({
    week: 2, weeks: [2], banked: [1, 0],
    played: [[1, 'BUF', 'NYJ', 1, 20, 10]],
    games: [[2, 'NYJ', 'BUF', null]],
  });
  const tr = teamRecords(m, rollAll(m, 10, 1));
  assert.equal(tr.games[BUF], 1);
  assert.equal(tr.games[NYJ], 1);
});

test('a tie is a game and not a win', () => {
  const m = toy({
    week: 2, weeks: [2],
    played: [[2, 'BUF', 'NYJ', -1, 17, 17]],
    games: [[2, 'NYJ', 'BUF', null]],
  });
  const r = rollAll(m, 20, 1);
  const tr = teamRecords(m, r);
  assert.equal(tr.games[BUF], 2);
  for (let s = 0; s < r.nSims; s++) {
    const total = tr.wins[s * tr.nTeams + BUF] + tr.wins[s * tr.nTeams + NYJ];
    assert.equal(total, 1);    // only the game left can give a win
  }
});

test('bye week gives fewer games', () => {
  const m = toy({
    week: 13, weeks: [13, 14],
    players: ['Nate', 'Evan'],
    rosters: { Nate: ['BUF', 'MIA'], Evan: ['NYJ', 'NE'] },
    teams: ['BUF', 'NYJ', 'MIA', 'NE'],
    strength: [[1, 0, 0, -1], [0, 1, -1, 0]],
    sigma: [0, 0, 0, 0],
    banked: [0, 0, 0, 0],
    games: [[13, 'BUF', 'NYJ', null], [13, 'MIA', 'NE', null], [14, 'BUF', 'MIA', null]],
  });
  const tr = teamRecords(m, rollAll(m, 10, 1));
  assert.deepEqual(Array.from(tr.games), [2, 1, 2, 1]);
});

test('matchMask with an empty set matches every season', () => {
  const m = midWeek();
  const r = rollAll(m, 40, 1);
  const mask = matchMask(teamRecords(m, r), r.nSims, new Map());
  assert.equal(mask.reduce((a, b) => a + b, 0), 40);
});

test('matchMask rules out a record a final makes impossible', () => {
  const m = midWeek();
  const r = rollAll(m, 40, 1);
  const mask = matchMask(teamRecords(m, r), r.nSims, new Map([[BUF, 0]]));
  assert.equal(mask.reduce((a, b) => a + b, 0), 0);
});

test('chances divides wins by matching seasons and counts co-champions', () => {
  const out = chances(Uint8Array.of(0b11, 0b01, 0b10), Uint8Array.of(1, 1, 0), 2);
  assert.equal(out.n, 2);
  assert.deepEqual(out.pwin, [1, 0.5]);
});

function hand(wins: number[]): TeamRecords {
  return { wins: Uint8Array.from(wins), games: Uint8Array.of(4), nTeams: 1 };
}

test('likelyRecord picks the most common wins and breaks ties high', () => {
  const tr = hand([2, 3, 3, 2]);
  const winner = Uint8Array.of(1, 1, 1, 1);
  assert.equal(likelyRecord(tr, winner, Uint8Array.of(1, 1, 1, 1), 0, 0), 3);
  // 2 and 3 each appear once in the matching seasons: the tie goes high.
  assert.equal(likelyRecord(tr, winner, Uint8Array.of(1, 1, 0, 0), 0, 0), 3);
});

test('likelyRecord is null when the player wins no matching season', () => {
  const tr = hand([2, 3]);
  assert.equal(likelyRecord(tr, Uint8Array.of(0b10, 0b10), Uint8Array.of(1, 1), 0, 0), null);
});

test('medianFinal over matching seasons', () => {
  // Two remaining weeks, three seasons. Last-week totals are 10, 30, 20.
  const r = { nSims: 3, nWeeks: 2, paths: [Int16Array.of(5, 10, 6, 30, 7, 20)] } as unknown as Rolled;
  assert.equal(medianFinal(r, Uint8Array.of(1, 1, 1), 0), 20);
  assert.equal(medianFinal(r, Uint8Array.of(1, 0, 1), 0), 15);
  assert.equal(medianFinal(r, Uint8Array.of(0, 0, 0), 0), null);
});

test('sampleSeasons returns at most k matching indices in order', () => {
  const mask = Uint8Array.of(1, 0, 1, 1, 0, 1, 1);
  assert.deepEqual(sampleSeasons(mask, 10), [0, 2, 3, 5, 6]);
  const two = sampleSeasons(mask, 2);
  assert.equal(two.length, 2);
  assert.ok(two.every((s) => mask[s] === 1));
  assert.ok(two[0] < two[1]);
});

test('recordLabel gives wins and losses', () => {
  assert.equal(recordLabel(4, 6), '4-2');
});

test('getRolled returns one promise for one key', async () => {
  const { getRolled } = await import('./rollCache.ts');
  assert.equal(typeof (globalThis as { Worker?: unknown }).Worker, 'undefined');
  const m = toy({ computed_at: 101 });
  const p1 = getRolled(m, 10, 7);
  const p2 = getRolled(m, 10, 7);
  assert.equal(p1, p2);
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.nSims, 10);
  assert.equal(r1, r2);
});

test('loadSimModel does not keep a failed fetch', async () => {
  const { loadSimModel } = await import('./rollCache.ts');
  const real = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    if (calls === 1) return new Response('', { status: 404 });
    return new Response(JSON.stringify(toy({ computed_at: 202 })), { status: 200 });
  }) as typeof fetch;
  try {
    await assert.rejects(loadSimModel());
    const m = await loadSimModel();
    assert.equal(m.computed_at, 202);
    assert.equal(await loadSimModel(), m);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = real;
  }
});

test('defaultHighlight picks the signed-in player', () => {
  assert.equal(defaultHighlight(['Nate', 'Evan'], 'Evan', { Nate: 0.8, Evan: 0.2 }), 'Evan');
});

test('defaultHighlight falls back to the highest P(win) for a visitor or a non-player', () => {
  const pw = { Nate: 0.2, Evan: 0.7, Eric: 0.1 };
  assert.equal(defaultHighlight(['Nate', 'Evan', 'Eric'], null, pw), 'Evan');
  assert.equal(defaultHighlight(['Nate', 'Evan', 'Eric'], 'Commish', pw), 'Evan');
  assert.equal(defaultHighlight(['Nate', 'Evan'], null, {}), 'Nate');
});

test('visibleChips keeps a set chip for a player who is out', () => {
  assert.equal(visibleChips(null, true), true);
  assert.equal(visibleChips(null, false), false);
  assert.equal(visibleChips(3, false), true);
});

test('likelyRecords matches likelyRecord for every player and team', () => {
  const m = toy({
    week: 13, weeks: [13, 14],
    players: ['Nate', 'Evan'],
    rosters: { Nate: ['BUF', 'MIA'], Evan: ['NYJ', 'NE'] },
    teams: ['BUF', 'NYJ', 'MIA', 'NE'],
    strength: [[1, 0, 0, -1], [0, 1, -1, 0]],
    sigma: [1, 1, 1, 1],
    banked: [0, 0, 0, 0],
    games: [[13, 'BUF', 'NYJ', null], [13, 'MIA', 'NE', null], [14, 'BUF', 'MIA', null], [14, 'NYJ', 'NE', null]],
  });
  const r = rollAll(m, 500, 3);
  const tr = teamRecords(m, r);
  const mask = matchMask(tr, r.nSims, new Map([[0, 1]]));
  const teams = [[0, 2], [1, 3]];
  const got = likelyRecords(tr, r.winner, mask, teams);
  teams.forEach((ts, pi) => ts.forEach((t, k) =>
    assert.equal(got[pi][k], likelyRecord(tr, r.winner, mask, t, pi))));
});

test('hasRemaining is false after the last week is final', () => {
  assert.equal(hasRemaining(toy()), true);
  assert.equal(hasRemaining(toy({ weeks: [], games: [] })), false);
});

test('fanAlpha stays inside 0 to 1 and fades a large cloud', () => {
  assert.equal(fanAlpha(30), 1);
  assert.equal(fanAlpha(1500), 0.04);
  assert.equal(fanAlpha(0), 1);
});

test('the roll cache keeps the default roll and the two newest others', async () => {
  const { getRolled, DEFAULT_SIMS, DEFAULT_SEED } = await import('./rollCache.ts');
  const m = toy({ computed_at: 303 });
  const def = getRolled(m, DEFAULT_SIMS, DEFAULT_SEED);
  const a = getRolled(m, 10, 1);
  getRolled(m, 10, 2);
  getRolled(m, 10, 3);
  await Promise.all([def, a]);
  assert.notEqual(getRolled(m, 10, 1), a);          // evicted, so a new roll
  assert.equal(getRolled(m, DEFAULT_SIMS, DEFAULT_SEED), def);
});

test('loadSimModel fetches again after five minutes', async () => {
  const mod = await import('./rollCache.ts');
  const realFetch = globalThis.fetch, realNow = Date.now;
  let t = 1_000_000_000, calls = 0;
  Date.now = () => t;
  globalThis.fetch = (async () => {
    calls++;
    return new Response(JSON.stringify(toy({ computed_at: 400 + calls })), { status: 200 });
  }) as typeof fetch;
  try {
    mod.resetSimModel();
    const a = await mod.loadSimModel();
    t += 60_000;
    assert.equal(await mod.loadSimModel(), a);
    t += 5 * 60_000;
    const b = await mod.loadSimModel();
    assert.notEqual(b.computed_at, a.computed_at);
    assert.equal(calls, 2);
  } finally {
    globalThis.fetch = realFetch; Date.now = realNow;
  }
});

test('the roll cache drops the default roll of an older model', async () => {
  const { getRolled, DEFAULT_SIMS, DEFAULT_SEED } = await import('./rollCache.ts');
  const old = getRolled(toy({ computed_at: 501 }), DEFAULT_SIMS, DEFAULT_SEED);
  await old;
  await getRolled(toy({ computed_at: 502 }), DEFAULT_SIMS, DEFAULT_SEED);
  assert.notEqual(getRolled(toy({ computed_at: 501 }), DEFAULT_SIMS, DEFAULT_SEED), old);
});

test('quantilePath gives a quantile of each remaining week over matching seasons', () => {
  // Two remaining weeks, four seasons.
  const r = { nSims: 4, nWeeks: 2, paths: [Int16Array.of(1, 10, 2, 20, 3, 30, 4, 40)] } as unknown as Rolled;
  const all = Uint8Array.of(1, 1, 1, 1);
  assert.deepEqual(quantilePath(r, all, 0, 0.5), [3, 30]);
  assert.deepEqual(quantilePath(r, all, 0, 0), [1, 10]);
  assert.deepEqual(quantilePath(r, all, 0, 1), [4, 40]);
  assert.deepEqual(quantilePath(r, Uint8Array.of(1, 1, 0, 0), 0, 0.9), [2, 20]);
  assert.equal(quantilePath(r, Uint8Array.of(0, 0, 0, 0), 0, 0.5), null);
});

test('teamSeason counts wins, losses and ties before the start week', () => {
  const m = toy({
    week: 3, weeks: [3],
    played: [
      [1, 'BUF', 'NYJ', 1, 20, 10],
      [2, 'NYJ', 'BUF', -1, 17, 17],
      [3, 'BUF', 'NYJ', 0, 3, 7],          // current week: not before the start
    ],
    games: [[3, 'NYJ', 'BUF', null]],
  });
  const t = teamSeason(m);
  assert.deepEqual([t.w[BUF], t.l[BUF], t.t[BUF]], [1, 0, 1]);
  assert.deepEqual([t.w[NYJ], t.l[NYJ], t.t[NYJ]], [0, 1, 1]);
});

test('finalLabel adds the window record to the season so far', () => {
  assert.equal(finalLabel(7, 4, 0, 4, 6), '11-6');
  assert.equal(finalLabel(7, 3, 1, 2, 6), '9-7-1');
});
