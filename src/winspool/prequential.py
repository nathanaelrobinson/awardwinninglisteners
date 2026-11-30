"""Voice weights from out-of-sample scores.

The BMA weight of a voice is prior * exp(log likelihood of the played games).
The old code scored the current ratings of each voice on every played game.
Some voices (epa_adj, espn_fpi) use those same results to make their ratings,
so that score rewards hindsight and not prediction.

This module scores each week with the ratings that the store held before the
first kickoff of that week. The `ratings` table is append-only with
`fetched_at`, so `gameprobs.AsOfStore` gives that view.
"""
import hashlib

import numpy as np
import pandas as pd

from . import live as _live
from .ratings import to_common_scale

# The ratings for a week are the ratings at this many seconds before its
# first kickoff.
LEAD_S = 3600

# Week scores never change after the week is played, so the process keeps them
# and the store keeps them (`week_scores`) through a restart. The key includes
# the ids of the rating rows, so a new row makes a new key.
_WEEK_CACHE: dict = {}
_WEEK_CACHE_MAX = 256


def _stored(store) -> dict:
    """The saved week scores, or {} for a store that cannot save them."""
    get = getattr(store, "get_week_scores", None)
    return get() if get is not None else {}


def _save(store, digest: str, out) -> None:
    get = getattr(store, "get_week_scores", None)
    put = getattr(store, "put_week_scores", None)
    if get is None or put is None:
        return
    doc = get()
    doc[digest] = out
    put(doc)


def week_cutoffs(sched_df: pd.DataFrame) -> dict[int, float]:
    """{week: as_of} for each regular-season week that has a decisive result."""
    from .gameprobs import kickoff_utc
    played, _ = _live.split_schedule(sched_df)
    reg = _live._reg(sched_df)
    out = {}
    for week in sorted(int(w) for w in played["week"].unique()):
        kos = [kickoff_utc(r) for r in reg[reg["week"] == week].itertuples(index=False)]
        kos = [k for k in kos if k is not None]
        if kos:
            out[week] = min(kos).timestamp() - LEAD_S
    return out


def week_loglik(store, sched_df: pd.DataFrame, week: int, as_of: float):
    """{voice: log P(decisive games of `week` | ratings at `as_of`)}.

    Returns None when the store had no usable ratings at `as_of`."""
    from .gameprobs import AsOfStore, schedule_as_of
    from .recommend import _assemble_sources
    view = AsOfStore(store, as_of)
    latest = view.latest_ratings()
    if not latest:
        return None
    played_all, _ = _live.split_schedule(sched_df)
    games = played_all[played_all["week"] == week]
    gh, ga, gw = _live.played_outcomes(games)
    if len(gh) == 0:
        return None
    key = (week, float(as_of), tuple(sorted((s, str(r.get("id"))) for s, r in latest.items())),
           tuple(int(x) for x in gh), tuple(int(x) for x in ga), tuple(bool(x) for x in gw))
    if key in _WEEK_CACHE:
        return _WEEK_CACHE[key]
    digest = hashlib.sha256(repr(key).encode()).hexdigest()[:32]
    saved = _stored(store)
    if digest in saved:
        _WEEK_CACHE[key] = saved[digest]
        return saved[digest]
    then = schedule_as_of(sched_df, as_of)
    played, remaining = _live.split_schedule(then)
    rh, ra = _live.remaining_matchups(remaining)
    sources, _ = _assemble_sources(None, None, rh, ra, None, store=view,
                                   banked=_live.banked_wins(played))
    if not sources:
        out = None
    else:
        names = list(sources)
        ll = _live.bma_loglik(to_common_scale(sources), gh, ga, gw)
        out = {n: float(ll[j]) for j, n in enumerate(names)}
    if len(_WEEK_CACHE) >= _WEEK_CACHE_MAX:
        _WEEK_CACHE.pop(next(iter(_WEEK_CACHE)))
    _WEEK_CACHE[key] = out
    _save(store, digest, out)
    return out


def loglik(store, sched_df: pd.DataFrame, names) -> np.ndarray:
    """Out-of-sample log likelihood per voice in `names`, summed over weeks.

    A voice with no rating before a week gets the mean score of the other
    voices for that week. Thus a new voice starts at its prior weight."""
    names = list(names)
    total = np.zeros(len(names))
    for week, as_of in week_cutoffs(sched_df).items():
        ll = week_loglik(store, sched_df, week, as_of)
        if not ll:
            continue
        mean = float(np.mean(list(ll.values())))
        total += np.array([ll.get(n, mean) for n in names])
    return total


def weights(store, sched_df: pd.DataFrame, names) -> np.ndarray:
    """Posterior voice weights: prior_weights(names) * exp(out-of-sample loglik)."""
    names = list(names)
    prior = _live.prior_weights(names)
    logw = np.log(np.clip(prior, 1e-12, 1.0)) + loglik(store, sched_df, names)
    logw -= logw.max()
    w = np.exp(logw)
    return w / w.sum()
