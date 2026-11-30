// web/src/rollCache.ts
//
// One sim-model fetch for each page load, and one roll for each model, count
// and seed. Standings and Simulations both read from here, so a member who
// opens both tabs rolls the seasons one time.
import { getSimModel } from './league.ts';
import { rollAll, type Rolled, type SimModel } from './sim.ts';
import type { RollRequest, RollResponse } from './sim.worker.ts';

export const DEFAULT_SIMS = 100000;
export const DEFAULT_SEED = 12345;

// A model older than this is fetched again. The server rebuilds it about
// every 15 minutes on game days.
const MODEL_TTL_MS = 5 * 60_000;
let modelPromise: Promise<SimModel> | null = null;
let modelAt = 0;

/** The sim-model. A failed fetch is not kept, so the next call tries again. */
export function loadSimModel(): Promise<SimModel> {
  if (!modelPromise || Date.now() - modelAt > MODEL_TTL_MS) {
    modelAt = Date.now();
    const p = getSimModel();
    modelPromise = p;
    p.catch(() => { if (modelPromise === p) modelPromise = null; });
  }
  return modelPromise;
}

/** Forget the kept model. Tests use this. */
export function resetSimModel(): void { modelPromise = null; modelAt = 0; }

// One roll is about 11 MB. Keep the default roll of the newest model and the
// two newest other rolls, so Resimulate does not grow memory without a limit.
const KEEP_OTHERS = 2;

const rolls = new Map<string, Promise<Rolled>>();
const listeners = new Map<string, Set<(done: number) => void>>();
let worker: Worker | null | undefined;
let nextId = 0;

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = typeof Worker === 'undefined'
      ? null
      : new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    worker = null;            // roll on this thread
  }
  return worker;
}

/**
 * The rolled seasons for this model, count and seed. A second call with the
 * same key gets the same promise. `onProgress` gets progress only while the
 * roll runs.
 */
export function getRolled(m: SimModel, nSims: number, seed: number,
                          onProgress?: (done: number) => void): Promise<Rolled> {
  const key = `${m.computed_at}|${nSims}|${seed}`;
  const hit = rolls.get(key);
  if (hit) {
    rolls.delete(key); rolls.set(key, hit);        // mark it as the newest
    // A roll that still runs keeps its listeners. A finished roll has none.
    if (onProgress) listeners.get(key)?.add(onProgress);
    return hit;
  }
  if (onProgress) listeners.set(key, new Set([onProgress]));

  const progress = (done: number) => listeners.get(key)?.forEach((f) => f(done));
  const w = getWorker();
  const p = new Promise<Rolled>((resolve, reject) => {
    if (!w) {
      setTimeout(() => {
        try { resolve(rollAll(m, nSims, seed)); } catch (e) { reject(e); }
      }, 16);
      return;
    }
    const id = ++nextId;
    const onMsg = (e: MessageEvent<RollResponse>) => {
      if (e.data.id !== id) return;
      if (e.data.type === 'progress') { progress(e.data.done); return; }
      w.removeEventListener('message', onMsg);
      if (e.data.type === 'done') resolve(e.data.rolled);
      else reject(new Error(e.data.message));
    };
    w.addEventListener('message', onMsg);
    const req: RollRequest = { id, model: m, nSims, seed };
    w.postMessage(req);
  });
  rolls.set(key, p);
  evict(`${m.computed_at}|${DEFAULT_SIMS}|${DEFAULT_SEED}`);
  // Keep a good roll. Forget a failed roll, so the next call tries again.
  p.then(() => listeners.delete(key), () => { rolls.delete(key); listeners.delete(key); });
  return p;
}

/**
 * Keep the default roll of the newest model and the KEEP_OTHERS newest other
 * rolls. Drop all other rolls, which includes the default rolls of older models.
 */
function evict(defaultKey: string): void {
  const defaultSuffix = defaultKey.slice(defaultKey.indexOf('|'));
  for (const k of [...rolls.keys()]) {
    if (k.endsWith(defaultSuffix) && k !== defaultKey) rolls.delete(k);
  }
  const others = [...rolls.keys()].filter((k) => k !== defaultKey);
  for (const k of others.slice(0, Math.max(0, others.length - KEEP_OTHERS))) rolls.delete(k);
}
