import datetime as dt
import json
import random
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import compare   # noqa: E402
import core      # noqa: E402


def orders(seed=1, customers=400, days=600):
    rng = random.Random(seed)
    rows = []
    for c in range(customers):
        day, gap = rng.randrange(0, days // 2), rng.choice([10, 25, 60, 150])
        while day < days:
            rows.append((f"KH{c:04d}", 19000 + day, round(rng.lognormvariate(4, 1), 2)))
            if rng.random() < 0.08:
                break
            day += 1 + int(rng.expovariate(1 / gap))
    return rows


def test_features_and_training_rows_never_read_the_future():
    rows = orders()
    cutoff, horizon = 19000 + 420, 90
    past = core.Shop(rows)
    # everything from the cutoff on is replaced by nonsense; nothing computed "at the cutoff" may move
    changed = [r for r in rows if r[1] < cutoff] + [(f"KH{c:04d}", cutoff + c % 80, 1e6) for c in range(0, 400, 3)] \
        + [("KH_NEW", cutoff, 5.0)]
    future = core.Shop(changed)
    ids = lambda shop, out: {shop.ids[r["i"]]: {k: v for k, v in r.items() if k != "i"} for r in out}
    assert ids(past, core.snapshot(past, cutoff)) == ids(future, core.snapshot(future, cutoff))
    assert ids(past, core.snapshot(past, cutoff - horizon, horizon)) == ids(future, core.snapshot(future, cutoff - horizon, horizon))
    a, b = core.training_rows(past, cutoff, horizon), core.training_rows(future, cutoff, horizon)
    assert np.array_equal(core.matrix(a), core.matrix(b)) and [r["gone"] for r in a] == [r["gone"] for r in b]
    np.testing.assert_allclose(core.bgnbd_history(past, cutoff), core.bgnbd_history(future, cutoff))


def test_label_window():
    shop = core.Shop([("a", 100, 10.0), ("a", 190, 10.0), ("b", 100, 10.0), ("b", 189, 10.0), ("c", 100, 10.0), ("c", 120, -10.0)])
    gone = {shop.ids[r["i"]]: r["gone"] for r in core.snapshot(shop, 100 + 1, 89)}
    assert gone == {"a": 1, "b": 0, "c": 1}      # day 190 is outside [101, 190); a refund is not a purchase


def test_logistic_agrees_with_scikit_learn():
    from sklearn.linear_model import LogisticRegression
    rng = np.random.default_rng(0)
    x = rng.normal(size=(500, 4))
    y = (rng.random(500) < 1 / (1 + np.exp(-x @ [1.0, -2.0, 0.5, 0.0]))).astype(int)
    model = core.fit_logistic(x, y)
    ref = LogisticRegression(C=1.0, tol=1e-10, max_iter=1000).fit((x - x.mean(0)) / x.std(0), y)
    np.testing.assert_allclose(model["w"][1:], ref.coef_[0], rtol=1e-4)


def test_bgnbd_recovers_the_parameters_it_was_simulated_from():
    rng = np.random.default_rng(0)
    r, alpha, a, b = 0.8, 6.0, 1.0, 3.0
    data = []
    for _ in range(8000):
        lam, p, T, t, x, last = rng.gamma(r, 1 / alpha), rng.beta(a, b), 80.0, 0.0, 0, 0.0
        while True:
            t += rng.exponential(1 / lam)
            if t > T:
                break
            x, last = x + 1, t
            if rng.random() < p:
                break
        data.append((x, last * 7, T * 7))
    fit = core.fit_bgnbd(np.array(data), penalty=0.0)   # the small penalty used elsewhere shrinks alpha
    np.testing.assert_allclose(fit[:2], [r, alpha], rtol=0.2)
    np.testing.assert_allclose(fit[2] / (fit[2] + fit[3]), a / (a + b), rtol=0.2)


@pytest.mark.skipif(not shutil.which("node"), reason="needs node")
@pytest.mark.parametrize("source", ["sample", "synthetic"])
def test_page_matches_python(tmp_path, source):
    path = ROOT / "web" / "data" / "sample-orders.csv"
    if source == "synthetic":
        path = tmp_path / "orders.csv"
        day = lambda n: (dt.date(1970, 1, 1) + dt.timedelta(days=n)).isoformat()
        path.write_text("ma_khach,ngay,so_tien\n" + "".join(f"{c},{day(d)},{a}\n" for c, d, a in orders(7)))
    out = compare.differences(*compare.run(path))
    assert out["max_probability_difference"] < 1e-4, out
    assert out["max_value_difference"] < 1e-6, out
    assert out["max_backtest_metric_difference"] < 1e-4, out
    assert out["max_baseline_difference"] < 1e-4, out
    assert out["different_group"] == 0 and out["same_top_30_order"], out


def test_the_table_on_the_page_is_the_scored_one():
    import study
    assert json.loads((ROOT / "web" / "data" / "study.json").read_text()) == study.study()


def test_the_page_picks_nothing_after_the_fact():
    final = json.loads((ROOT / "eval" / "final.json").read_text())
    import hashlib
    assert final["card_sha256"] == hashlib.sha256((ROOT / final["card"]).read_bytes()).hexdigest()
    assert {d["chosen"] for d in final["datasets"].values()} == {"bgnbd", "logistic"}
