// web/src/race.ts
//
// Arithmetic for the race card on Standings. The card reads the rolled
// seasons from sim.ts and shows team records, a record filter and chances.
// A record counts from the start of the first remaining week to week 18, so
// a final from earlier in the current week is part of it.
import { finishedFirst, gameHome, type Rolled, type SimModel } from './sim.ts';

export type TeamRecords = {
  /** wins[s * nTeams + t]: wins of team t in season s, from the start week */
  wins: Uint8Array;
  /** games[t]: games of team t from the start week, finals included */
  games: Uint8Array;
  nTeams: number;
};

/** Team wins and games from the start of the first remaining week, for each season. */
export function teamRecords(m: SimModel, r: Rolled): TeamRecords {
  const nT = m.teams.length;
  const ti = new Map(m.teams.map((c, i) => [c, i]));
  const idx = (c: string) => {
    const i = ti.get(c);
    if (i === undefined) throw new Error(`unknown team ${c}`);
    return i;
  };
  const games = new Uint8Array(nT);
  const base = new Uint8Array(nT);
  const start = m.weeks.length > 0 ? m.weeks[0] : Infinity;
  for (const [wk, home, away, hw] of m.played) {
    if (wk < start) continue;
    const h = idx(home), a = idx(away);
    games[h]++; games[a]++;
    if (hw === 1) base[h]++;
    else if (hw === 0) base[a]++;
  }
  const gh = m.games.map((g) => idx(g[1]));
  const ga = m.games.map((g) => idx(g[2]));
  for (let g = 0; g < gh.length; g++) { games[gh[g]]++; games[ga[g]]++; }

  const wins = new Uint8Array(r.nSims * nT);
  for (let s = 0; s < r.nSims; s++) {
    const row = s * nT;
    wins.set(base, row);
    for (let g = 0; g < gh.length; g++) {
      wins[row + (gameHome(r.homeBits, r.stride, s, g) ? gh[g] : ga[g])]++;
    }
  }
  return { wins, games, nTeams: nT };
}

/** Team index to the wins that a member set for that team. */
export type RecordSet = Map<number, number>;

/** 1 for each season that matches every set record. An empty set matches all seasons. */
export function matchMask(tr: TeamRecords, nSims: number, set: RecordSet): Uint8Array {
  const mask = new Uint8Array(nSims).fill(1);
  if (set.size === 0) return mask;
  const want = [...set];
  for (let s = 0; s < nSims; s++) {
    const row = s * tr.nTeams;
    for (const [t, w] of want) {
      if (tr.wins[row + t] !== w) { mask[s] = 0; break; }
    }
  }
  return mask;
}

/** Count of matching seasons and each player's share of first place in them. */
export function chances(winner: Uint8Array, mask: Uint8Array, nPlayers: number): { n: number; pwin: number[] } {
  let n = 0;
  const won = new Array<number>(nPlayers).fill(0);
  for (let s = 0; s < winner.length; s++) {
    if (!mask[s]) continue;
    n++;
    for (let p = 0; p < nPlayers; p++) if (finishedFirst(winner, s, p)) won[p]++;
  }
  return { n, pwin: won.map((w) => (n ? w / n : 0)) };
}

/**
 * The most common wins of `team` in the matching seasons where player `pi`
 * finishes first. A tie goes to the higher win count. With no such season,
 * the result is null.
 */
export function likelyRecord(
  tr: TeamRecords, winner: Uint8Array, mask: Uint8Array, team: number, pi: number,
): number | null {
  const counts = new Map<number, number>();
  for (let s = 0; s < winner.length; s++) {
    if (!mask[s] || !finishedFirst(winner, s, pi)) continue;
    const w = tr.wins[s * tr.nTeams + team];
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  let best: number | null = null, bestN = 0;
  for (const [w, c] of counts) {
    if (c > bestN || (c === bestN && best !== null && w > best)) { best = w; bestN = c; }
  }
  return best;
}

/** Median final total of player `pi` over the matching seasons, or null for none. */
export function medianFinal(r: Rolled, mask: Uint8Array, pi: number): number | null {
  if (r.nWeeks === 0) return null;
  const last = r.nWeeks - 1;
  // Totals are small whole numbers, so count them and walk the counts.
  const counts = new Map<number, number>();
  let n = 0;
  for (let s = 0; s < r.nSims; s++) {
    if (!mask[s]) continue;
    const v = r.paths[pi][s * r.nWeeks + last];
    counts.set(v, (counts.get(v) ?? 0) + 1);
    n++;
  }
  if (n === 0) return null;
  const keys = [...counts.keys()].sort((a, b) => a - b);
  const at = (k: number) => {          // the value at sorted position k
    let seen = 0;
    for (const v of keys) { seen += counts.get(v)!; if (seen > k) return v; }
    return keys[keys.length - 1];
  };
  const mid = n >> 1;
  return n % 2 ? at(mid) : (at(mid - 1) + at(mid)) / 2;
}

/** At most k matching season indices, evenly spaced and in order. */
export function sampleSeasons(mask: Uint8Array, k: number): number[] {
  const all: number[] = [];
  for (let s = 0; s < mask.length; s++) if (mask[s]) all.push(s);
  if (all.length <= k) return all;
  const out: number[] = [];
  for (let i = 0; i < k; i++) out.push(all[Math.floor((i * all.length) / k)]);
  return out;
}

/** A record as wins, a hyphen and losses. A tie counts as a loss here. */
export function recordLabel(wins: number, games: number): string {
  return `${wins}-${games - wins}`;
}

/**
 * The player to highlight first. If `me` is a player, it is `me`. Otherwise it
 * is the player with the highest server P(win), or the first player.
 */
export function defaultHighlight(players: string[], me: string | null,
                                 serverPwin: Record<string, number>): string {
  if (me && players.includes(me)) return me;
  let best = players[0];
  for (const p of players) if ((serverPwin[p] ?? -1) > (serverPwin[best] ?? -1)) best = p;
  return best;
}

/** Show a chip when it has a likely record or when the member set it. */
export function visibleChips(likely: number | null, isSet: boolean): boolean {
  return likely !== null || isSet;
}

/**
 * likelyRecord for each player and each of their teams, in one pass over the
 * seasons. `teams[pi]` holds the team indexes of player pi.
 */
export function likelyRecords(tr: TeamRecords, winner: Uint8Array, mask: Uint8Array,
                              teams: number[][]): (number | null)[][] {
  const maxGames = Math.max(0, ...Array.from(tr.games));
  const hist = teams.map((ts) => ts.map(() => new Uint32Array(maxGames + 1)));
  for (let s = 0; s < winner.length; s++) {
    if (!mask[s] || winner[s] === 0) continue;
    const row = s * tr.nTeams;
    for (let pi = 0; pi < teams.length; pi++) {
      if (!finishedFirst(winner, s, pi)) continue;
      const ts = teams[pi];
      for (let k = 0; k < ts.length; k++) hist[pi][k][tr.wins[row + ts[k]]]++;
    }
  }
  return hist.map((byTeam) => byTeam.map((h) => {
    let best: number | null = null, bestN = 0;
    for (let w = h.length - 1; w >= 0; w--) if (h[w] > bestN) { best = w; bestN = h[w]; }
    return best;
  }));
}

/** False once every game of the season is final. The card shows nothing then. */
export function hasRemaining(m: SimModel): boolean {
  return m.weeks.length > 0 && m.games.length > 0;
}

/** Line opacity for a cloud of n seasons. A canvas ignores a value above 1. */
export function fanAlpha(n: number): number {
  if (n <= 0) return 1;
  return Math.min(1, 60 / n);
}

/**
 * The q quantile of player `pi`'s total at each remaining week, over the
 * matching seasons. The rank is floor(q * n), with a maximum of n - 1.
 * With no matching season, the result is null.
 */
export function quantilePath(r: Rolled, mask: Uint8Array, pi: number, q: number): number[] | null {
  const out: number[] = [];
  for (let w = 0; w < r.nWeeks; w++) {
    const counts = new Map<number, number>();
    let n = 0;
    for (let s = 0; s < r.nSims; s++) {
      if (!mask[s]) continue;
      const v = r.paths[pi][s * r.nWeeks + w];
      counts.set(v, (counts.get(v) ?? 0) + 1);
      n++;
    }
    if (n === 0) return null;
    const rank = Math.min(n - 1, Math.floor(q * n));
    let seen = 0;
    for (const v of [...counts.keys()].sort((a, b) => a - b)) {
      seen += counts.get(v)!;
      if (seen > rank) { out.push(v); break; }
    }
  }
  return out;
}

/** Wins, losses and ties of each team before the start week. Team index follows `m.teams`. */
export function teamSeason(m: SimModel): { w: Uint8Array; l: Uint8Array; t: Uint8Array } {
  const n = m.teams.length;
  const ti = new Map(m.teams.map((c, i) => [c, i]));
  const w = new Uint8Array(n), l = new Uint8Array(n), t = new Uint8Array(n);
  const start = m.weeks.length > 0 ? m.weeks[0] : Infinity;
  for (const [wk, home, away, hw] of m.played) {
    if (wk >= start) continue;
    const h = ti.get(home), a = ti.get(away);
    if (h === undefined || a === undefined) continue;
    if (hw === 1) { w[h]++; l[a]++; } else if (hw === 0) { w[a]++; l[h]++; } else { t[h]++; t[a]++; }
  }
  return { w, l, t };
}

/**
 * A final season record: the record before the start week plus `wins` of the
 * `games` from the start week. A tie in the season so far shows as a third number.
 */
export function finalLabel(w: number, l: number, t: number, wins: number, games: number): string {
  const rec = `${w + wins}-${l + games - wins}`;
  return t > 0 ? `${rec}-${t}` : rec;
}
