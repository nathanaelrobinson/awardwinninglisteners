"""Voice weights score each week with the ratings from before that week."""
import numpy as np
import pytest

from winspool import gameprobs, live, prequential
from winspool.store import InMemoryStore
from winspool.teams import TEAMS

from test_gameprobs import T1, schedule, seed_ratings, ts


@pytest.fixture(autouse=True)
def _clear():
    prequential._WEEK_CACHE.clear()
    gameprobs._MODEL_CACHE.clear()
    live._ENSEMBLE_CACHE.clear()


def _hindsight(sched):
    """A power rating that calls every played game right: the home side wins
    when the home score is higher. Each team gets +1 for a win, -1 for a loss."""
    played, _ = live.split_schedule(sched)
    r = {c: 0.0 for c in TEAMS}
    for g in played.itertuples(index=False):
        win, lose = ((g.home_team, g.away_team) if g.home_score > g.away_score
                     else (g.away_team, g.home_team))
        r[win] += 3.0
        r[lose] -= 3.0
    return r


def test_week_cutoffs_are_an_hour_before_first_kickoff():
    cut = prequential.week_cutoffs(schedule())
    assert set(cut) == {1, 2}
    # gameday 13:00 is US/Eastern in the schedule: 17:00 UTC.
    assert cut[1] == pytest.approx(ts("2026-09-10T16:00:00"))


def test_voice_posted_after_the_games_gets_no_credit_for_them():
    sched = schedule()
    store = InMemoryStore({})
    seed_ratings(store, second=False)
    # Posted after both played weeks: it fits them perfectly, but by hindsight.
    store.add_rating({"source": "kalshi_hind", "kind": "power",
                      "fetched_at": ts("2026-09-21T12:00:00"), "ok": True,
                      "doc": _hindsight(sched)})
    names = ["espn_fpi", "epa_adj", "covers", "kalshi_hind"]
    w = prequential.weights(store, sched, names)
    ll = prequential.loglik(store, sched, names)
    # Its score is the mean of the others, so it keeps about its prior share.
    others = ll[:3]
    assert ll[3] == pytest.approx(others.mean())
    prior = live.prior_weights(names)
    assert w[3] <= prior[3] * 2

    # The old in-sample score gives the same voice almost all the weight.
    from winspool.recommend import _assemble_sources
    from winspool.ratings import to_common_scale
    played, remaining = live.split_schedule(sched)
    rh, ra = live.remaining_matchups(remaining)
    srcs, _ = _assemble_sources(None, None, rh, ra, None, store=store,
                                banked=live.banked_wins(played))
    m = to_common_scale(srcs)
    ph, pa, pw = live.played_outcomes(played)
    old = live.bma_weights(m, live.prior_weights(list(srcs)), ph, pa, pw)
    assert old[list(srcs).index("kalshi_hind")] > 0.99


def test_voice_present_before_kickoff_is_scored():
    sched = schedule()
    store = InMemoryStore({})
    seed_ratings(store, second=False)
    store.add_rating({"source": "kalshi_hind", "kind": "power", "fetched_at": T1,
                      "ok": True, "doc": _hindsight(sched)})
    names = ["espn_fpi", "epa_adj", "covers", "kalshi_hind"]
    w = prequential.weights(store, sched, names)
    assert w[3] > 0.99


def test_no_ratings_before_any_week_leaves_the_prior():
    sched = schedule()
    store = InMemoryStore({})
    store.add_rating({"source": "espn_fpi", "kind": "power",
                      "fetched_at": ts("2026-09-21T12:00:00"), "ok": True,
                      "doc": {c: float(i) for i, c in enumerate(TEAMS)}})
    store.add_rating({"source": "epa_adj", "kind": "power",
                      "fetched_at": ts("2026-09-21T12:00:00"), "ok": True,
                      "doc": {c: float(-i) for i, c in enumerate(TEAMS)}})
    names = ["espn_fpi", "epa_adj"]
    assert np.allclose(prequential.weights(store, sched, names),
                       live.prior_weights(names))


@pytest.mark.parametrize("kind", ["memory", "sqlite"])
def test_week_scores_survive_a_restart(kind, tmp_path, monkeypatch):
    from winspool import recommend
    from winspool.store import SqliteStore
    sched = schedule()
    store = InMemoryStore({}) if kind == "memory" else SqliteStore(tmp_path / "l.db")
    seed_ratings(store)
    names = ["espn_fpi", "epa_adj", "covers"]
    first = prequential.loglik(store, sched, names)
    assert len(store.get_week_scores()) == 2

    # A restart empties the process cache. The saved scores must be enough.
    prequential._WEEK_CACHE.clear()
    def boom(*a, **k):
        raise AssertionError("rebuilt a week that the store already holds")
    monkeypatch.setattr(recommend, "_assemble_sources", boom)
    assert np.allclose(prequential.loglik(store, sched, names), first)
    # A past view reads the saved scores too.
    prequential._WEEK_CACHE.clear()
    view = gameprobs.AsOfStore(store, ts("2026-09-22T12:00:00"))
    assert np.allclose(prequential.loglik(view, sched, names), first)
