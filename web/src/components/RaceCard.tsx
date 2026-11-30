// web/src/components/RaceCard.tsx
//
// The race card on Standings. A chart shows each player's simulated paths
// from a start week to week 18. A table shows each player's chance and the
// likely record of each team in the seasons where that player wins. A tap on
// a record sets it, and the chart and the chances then use only the seasons
// with that record.
import { useEffect, useMemo, useRef, useState } from 'react';
import { playerColor } from '../colors';
import {
  chances, defaultHighlight, fanAlpha, hasRemaining, likelyRecords, matchMask, medianFinal,
  finalLabel, quantilePath, sampleSeasons, teamRecords, teamSeason, visibleChips, type RecordSet,
} from '../race';
import { DEFAULT_SEED, DEFAULT_SIMS, getRolled, loadSimModel } from '../rollCache';
import { playedHistory, type Rolled, type SimModel } from '../sim';

const SAMPLE = 5000;
const CLOUD = 1500;            // seasons drawn for the highlighted player
const MIN_SEASONS = 1000;
const LANE = 76;               // right-side space for the end labels
const PAD = { l: 34, r: LANE, t: 10, b: 34 };

type Props = {
  me: string | null;
  serverPwin: Record<string, number>;
  currentWins: Record<string, number>;
};

const firstName = (p: string) => p.trim().split(/\s+/)[0] ?? p;

/** Spread y positions so that consecutive labels are `gap` apart, inside [lo, hi]. */
function dodgeY(ys: number[], gap: number, lo: number, hi: number): number[] {
  if (ys.length === 0) return [];
  const order = ys.map((_, i) => i).sort((a, b) => ys[a] - ys[b] || a - b);
  const out = ys.slice();
  for (let k = 1; k < order.length; k++) {
    const i = order[k], prev = order[k - 1];
    if (out[i] < out[prev] + gap) out[i] = out[prev] + gap;
  }
  const last = order[order.length - 1];
  if (out[last] > hi) { const d = out[last] - hi; for (const i of order) out[i] -= d; }
  if (out[order[0]] < lo) { const d = lo - out[order[0]]; for (const i of order) out[i] += d; }
  return out;
}

/** A small offset for each season, so seasons with equal totals do not draw as one line. */
const jitter = (s: number) => (((s * 2654435761) >>> 0) / 4294967296 - 0.5) * 1.0;

export default function RaceCard({ me, serverPwin, currentWins }: Props) {
  const [model, setModel] = useState<SimModel | null>(null);
  const [rolled, setRolled] = useState<Rolled | null>(null);
  const [set, setSet] = useState<RecordSet>(new Map());
  const [picker, setPicker] = useState<number | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [startWeek, setStartWeek] = useState<number | null>(null);
  const [width, setWidth] = useState(360);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let alive = true;
    loadSimModel()
      .then((m) => getRolled(m, DEFAULT_SIMS, DEFAULT_SEED).then((r) => {
        if (alive) { setModel(m); setRolled(r); }
      }))
      .catch(() => { /* no card without a model or a roll */ });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(280, el.clientWidth)));
    ro.observe(el);
    setWidth(Math.max(280, el.clientWidth));
    return () => ro.disconnect();
  }, [rolled]);

  const live = !!model && hasRemaining(model);
  const tr = useMemo(() => (model && rolled && live ? teamRecords(model, rolled) : null),
    [model, rolled, live]);
  const mask = useMemo(() => (tr && rolled ? matchMask(tr, rolled.nSims, set) : null), [tr, rolled, set]);
  const sim = useMemo(() => (rolled && mask ? chances(rolled.winner, mask, rolled.nPlayers) : null),
    [rolled, mask]);
  const history = useMemo(() => (model ? playedHistory(model) : null), [model]);
  const season = useMemo(() => (model ? teamSeason(model) : null), [model]);

  const players = useMemo(() => model?.players ?? [], [model]);
  const lastDone = model && model.weeks.length > 0 ? model.weeks[0] - 1 : 0;
  const start = Math.min(startWeek ?? lastDone, lastDone);
  const hl = highlight ?? defaultHighlight(players, me, serverPwin);
  const filtered = set.size > 0;
  const enough = !filtered || (sim?.n ?? 0) >= MIN_SEASONS;

  const chanceOf = (p: string, pi: number): number | null => {
    if (!filtered) return serverPwin[p] ?? null;
    return enough && sim ? sim.pwin[pi] : null;
  };

  const medians = useMemo(() => (rolled && mask
    ? players.map((_, pi) => medianFinal(rolled, mask, pi)) : []), [rolled, mask, players]);

  // One pass over the seasons for every chip. It runs again only when the roll or the set records change.
  const likely = useMemo(() => (model && rolled && tr && mask
    ? likelyRecords(tr, rolled.winner, mask,
      model.players.map((p) => model.rosters[p].map((c) => model.teams.indexOf(c))))
    : null), [model, rolled, tr, mask]);

  const H = width < 500 ? 260 : 320;
  // The draw step keeps the y scale here. The end labels read it on the next render.
  const labelScale = useRef<{ Y: (v: number) => number; lo: number; hi: number } | null>(null);
  const [, redraw] = useState(0);

  // Draw the chart. Real totals come first, then the simulated seasons.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !rolled || !mask || !history || !model) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(width * dpr); c.height = Math.round(H * dpr);
    c.style.width = `${width}px`; c.style.height = `${H}px`;
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, H);

    const hiIdx = history.weeks.indexOf(start);
    const startTotals = players.map((_, pi) => (hiIdx >= 0 ? history.totals[pi][hiIdx] : 0));
    const sample = sampleSeasons(mask, SAMPLE);
    const lastW = rolled.nWeeks - 1;
    let lo = Math.min(...startTotals), hi = Math.max(...startTotals);
    for (let pi = 0; pi < players.length; pi++) {
      for (const s of sample) hi = Math.max(hi, rolled.paths[pi][s * rolled.nWeeks + lastW]);
    }
    lo = Math.floor(lo / 5) * 5; hi = Math.ceil((hi + 1) / 5) * 5;
    const endWeek = rolled.weeks[lastW] ?? lastDone;
    const span = Math.max(1, endWeek - start);
    const X = (w: number) => PAD.l + ((w - start) / span) * (width - PAD.l - PAD.r);
    const Y = (v: number) => PAD.t + (1 - (v - lo) / Math.max(1, hi - lo)) * (H - PAD.t - PAD.b);

    // Axes with short ticks. No grid lines cross the plot.
    g.strokeStyle = '#c9ced6'; g.fillStyle = '#626c80'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(PAD.l, PAD.t); g.lineTo(PAD.l, H - PAD.b); g.lineTo(width - PAD.r, H - PAD.b); g.stroke();
    g.font = '10px system-ui, sans-serif'; g.textAlign = 'right'; g.textBaseline = 'middle';
    const step = hi - lo > 40 ? 10 : 5;
    for (let v = lo; v <= hi; v += step) {
      g.beginPath(); g.moveTo(PAD.l - 4, Y(v)); g.lineTo(PAD.l, Y(v)); g.stroke();
      g.fillText(String(v), PAD.l - 6, Y(v));
    }
    g.textAlign = 'center'; g.textBaseline = 'top';
    const every = Math.ceil(span / Math.max(1, Math.floor((width - PAD.l - PAD.r) / 28)));
    for (let w = start; w <= endWeek; w++) {
      if ((w - start) % every === 0 || w === endWeek) g.fillText(String(w), X(w), H - PAD.b + 6);
    }
    g.fillText('Week', (PAD.l + width - PAD.r) / 2, H - 13);
    g.save(); g.translate(9, (PAD.t + H - PAD.b) / 2); g.rotate(-Math.PI / 2);
    g.textBaseline = 'middle'; g.fillText('Wins', 0, 0); g.restore();

    const order = players.map((_, i) => i).filter((i) => players[i] !== hl);
    const hlIdx = players.indexOf(hl);
    if (hlIdx >= 0) order.push(hlIdx);

    // Line from the start week to the latest completed week, then a line along `ys` for the remaining weeks.
    const trace = (pi: number, ys: number[], from: number) => {
      g.beginPath();
      for (let w = from; w <= lastDone; w++) {
        const i = history.weeks.indexOf(w);
        const v = i >= 0 ? history.totals[pi][i] : 0;
        if (w === from) g.moveTo(X(w), Y(v)); else g.lineTo(X(w), Y(v));
      }
      for (let k = 0; k <= lastW; k++) g.lineTo(X(rolled.weeks[k]), Y(ys[k]));
      g.stroke();
    };

    const base = (pi: number) => history.totals[pi]?.[history.weeks.length - 1] ?? 0;
    const mids = players.map((_, pi) => quantilePath(rolled, mask, pi, 0.5));

    // 1. The highlighted player's cloud of seasons shows the range of outcomes.
    if (hlIdx >= 0) {
      const cloud = sampleSeasons(mask, CLOUD);
      g.strokeStyle = playerColor(players[hlIdx]).bg;
      g.globalAlpha = fanAlpha(cloud.length); g.lineWidth = 1;
      for (const s of cloud) {
        const j = jitter(s);
        g.beginPath();
        g.moveTo(X(lastDone), Y(base(hlIdx)));
        for (let k = 0; k <= lastW; k++) g.lineTo(X(rolled.weeks[k]), Y(rolled.paths[hlIdx][s * rolled.nWeeks + k] + j));
        g.stroke();
      }
    }
    // 2. The other players: real totals and the median path only, on top of the cloud.
    for (const pi of order) {
      if (pi === hlIdx) continue;
      const color = playerColor(players[pi]).bg;
      g.strokeStyle = color; g.fillStyle = color;
      g.globalAlpha = 0.6; g.lineWidth = 2;
      const mid = mids[pi];
      if (mid) trace(pi, mid, start);
      g.beginPath(); g.arc(X(lastDone), Y(base(pi)), 3, 0, Math.PI * 2); g.fill();
    }
    // 3. The highlighted player: the 10th and 90th percentile edges, then the median path.
    if (hlIdx >= 0) {
      const color = playerColor(players[hlIdx]).bg;
      g.strokeStyle = color; g.fillStyle = color;
      g.globalAlpha = 0.8; g.lineWidth = 1; g.setLineDash([4, 4]);
      for (const q of [0.1, 0.9]) {
        const edge = quantilePath(rolled, mask, hlIdx, q);
        if (edge) trace(hlIdx, edge, lastDone);
      }
      g.setLineDash([]);
      g.globalAlpha = 1; g.lineWidth = 3;
      const mid = mids[hlIdx];
      if (mid) trace(hlIdx, mid, start);
      g.beginPath(); g.arc(X(lastDone), Y(base(hlIdx)), 4, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
    // Keep the scale for the labels.
    labelScale.current = { Y, lo: PAD.t + 6, hi: H - PAD.b - 6 };
    redraw((n) => n + 1);
  }, [rolled, mask, history, model, width, H, start, hl, players, lastDone]);


  if (!model || !rolled || !tr || !mask || !sim || !likely || !season || players.length === 0) return null;

  const scale = labelScale.current;
  const labelYs = scale
    ? dodgeY(players.map((_, pi) => scale.Y(medians[pi] ?? 0)), 16, scale.lo, scale.hi)
    : [];

  const rows = players.map((p, pi) => ({ p, pi, chance: chanceOf(p, pi) }))
    .sort((a, b) => (b.chance ?? -1) - (a.chance ?? -1) || a.pi - b.pi);

  const setRecord = (t: number, w: number | null) => {
    setSet((old) => {
      const next = new Map(old);
      if (w === null) next.delete(t); else next.set(t, w);
      return next;
    });
    setPicker(null);
  };

  return (
    <div className="card race-card">
      <div className="card-head">
        <span className="eyebrow">Estimated final scores</span>
        <div className="race-controls">
          {filtered && (
            <span className="race-count">
              {sim.n === 0 ? 'No seasons' : `${sim.n.toLocaleString()} / ${rolled.nSims.toLocaleString()}`}
            </span>
          )}
          {filtered && (
            <button type="button" className="race-clear" onClick={() => { setSet(new Map()); setPicker(null); }}>
              Clear
            </button>
          )}
          {lastDone > 1 && (
            <select className="lens" value={start} aria-label="Week"
                    onChange={(e) => setStartWeek(Number(e.target.value))}>
              {Array.from({ length: lastDone }, (_, i) => i + 1).map((w) => (
                <option key={w} value={w}>Week {w}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div ref={box} className="race-chart">
        <canvas ref={canvas} role="img" aria-label="Simulated wins for each player by week" />
        {labelYs.map((y, pi) => {
          const p = players[pi];
          const m = medians[pi];
          return (
            <button key={p} type="button"
                    className={`race-label${p === hl ? ' on' : ''}`}
                    style={{ top: y, color: playerColor(p).bg }}
                    onClick={() => setHighlight(p)}>
              {firstName(p)} {m === null ? '' : Math.round(m)}
            </button>
          );
        })}
      </div>

      <div className="race-table">
        <div className="race-head">Predicted final record</div>
        {rows.map(({ p, pi, chance }) => {
          const color = playerColor(p).bg;
          // A player who finishes first in no matching season is out.
          const out = sim.n > 0 && sim.pwin[pi] === 0;
          const teams = model.rosters[p].map((code) => model.teams.indexOf(code));
          return (
            <div key={p} className={`race-row${p === hl ? '' : ' dim'}`} onClick={() => setHighlight(p)}>
              <div className="race-who">
                <b style={{ color }}>{firstName(p)}</b>
                <span>{currentWins[p] ?? ''}</span>
                <span>{chance === null ? '' : out ? 'out' : `${Math.round(chance * 100)}%`}</span>
              </div>
              <div className="race-chips">
                {teams.map((t) => {
                  const fixed = set.get(t);
                  const best = likely[pi][teams.indexOf(t)];
                  if (!visibleChips(best, fixed !== undefined)) return null;
                  const shown = fixed ?? best!;
                  return (
                    <button key={t} type="button"
                            className={`race-chip${fixed !== undefined ? ' set' : ''}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (fixed === undefined) setRecord(t, shown);
                              else setPicker(picker === t ? null : t);
                            }}>
                      {model.teams[t]} {finalLabel(season.w[t], season.l[t], season.t[t], shown, tr.games[t])}
                    </button>
                  );
                })}
              </div>
              {picker !== null && teams.includes(picker) && (
                <div className="race-picker" onClick={(e) => e.stopPropagation()}>
                  <button type="button" onClick={() => setRecord(picker, null)}>Clear</button>
                  {Array.from({ length: tr.games[picker] + 1 }, (_, w) => w).map((w) => (
                    <button key={w} type="button"
                            className={set.get(picker) === w ? 'on' : ''}
                            onClick={() => setRecord(picker, w)}>
                      {finalLabel(season.w[picker], season.l[picker], season.t[picker], w, tr.games[picker])}
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
