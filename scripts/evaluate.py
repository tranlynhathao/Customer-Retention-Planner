"""Score every method at given cutoffs."""
import csv
import datetime as dt
import os
from pathlib import Path

import lightgbm as lgb
import numpy as np
from scipy.special import gammaln, hyp2f1
from sklearn.metrics import average_precision_score, roc_auc_score

import core

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("DATA_DIR", ROOT / "work"))
EPOCH = dt.date(1970, 1, 1)
METHODS = ("recency", "rfm", "bgnbd", "logistic", "lightgbm")   # simplest first: the choosing rule relies on this order
KS = (50, 100, 200, 500)
LGB_GRID = {"a": dict(num_leaves=7, learning_rate=0.02, rounds=200), "b": dict(num_leaves=15, learning_rate=0.03, rounds=300),
            "c": dict(num_leaves=31, learning_rate=0.03, rounds=300)}


def load(name):
    with open(DATA / f"{name}.csv") as f:
        next(f)
        return core.Shop((c, (dt.date.fromisoformat(d) - EPOCH).days, float(a)) for c, d, a in csv.reader(f))


def date(day):
    return (EPOCH + dt.timedelta(days=int(day))).isoformat()


def cutoffs(shop, horizon):
    final = shop.last_day + 1 - horizon
    earlier = [final - k * horizon for k in (3, 2, 1)]
    return [c for c in earlier if c - horizon - shop.first_day >= core.MIN_HISTORY], final      # keep those with data to learn from


def lightgbm(x, y, x_new, config):
    params = dict(objective="binary", min_data_in_leaf=100, verbosity=-1, seed=0, deterministic=True, num_threads=4,
                  num_leaves=config["num_leaves"], learning_rate=config["learning_rate"])
    return lgb.train(params, lgb.Dataset(x, y), config["rounds"]).predict(x_new)


def gamma_gamma(rows):
    n = np.array([r["visits"] for r in rows], float)
    m = np.array([r["avg_order"] for r in rows], float)

    def loss(logp):
        p, q, v = np.exp(np.clip(logp, -12, 12))
        ll = gammaln(p * n + q) - gammaln(p * n) - gammaln(q) + q * np.log(v) + (p * n - 1) * np.log(m) \
            + p * n * np.log(n) - (p * n + q) * np.log(n * m + v)
        return -np.mean(ll) + 0.001 * float(np.sum(np.exp(2 * np.clip(logp, -12, 12))))

    p, q, v = np.exp(core.nelder_mead(loss, [0.0, 1.0, 4.0]))
    return p * (v + n * m) / (p * n + q - 1)


def bgnbd_expected_purchases(params, rows, horizon):
    r, alpha, a, b = params
    x = np.array([row["visits"] - 1 for row in rows], float)
    tx = np.array([row["tx"] for row in rows], float) / 7
    T = np.array([row["tenure"] for row in rows], float) / 7
    t = horizon / 7
    top = (a + b + x - 1) / (a - 1) * (1 - ((alpha + T) / (alpha + T + t)) ** (r + x)
                                       * hyp2f1(r + x, b + x, a + b + x - 1, t / (alpha + T + t)))
    dead = np.where(x > 0, a / (b + np.maximum(x, 1) - 1) * ((alpha + T) / (alpha + tx)) ** (r + x), 0.0)
    return top / (1 + dead)


def at_cutoff(shop, cutoff, horizon, lgb_name="b"):
    """Returns the labels, each method's ranking score and probability, and the money column."""
    rows = core.snapshot(shop, cutoff, horizon)
    train = core.training_rows(shop, cutoff, horizon)
    y = np.array([r["gone"] for r in rows])
    ty = np.array([r["gone"] for r in train])
    x, tx = core.matrix(rows), core.matrix(train)
    score, prob = {}, {}

    rates = core.rates_by(core.recency_bin(train), ty, len(core.RECENCY_BINS) + 1)
    score["recency"] = np.array([r["recency"] for r in rows], float)
    prob["recency"] = rates[core.recency_bin(rows)]

    # RFM sums are ranked inside each training snapshot, as they are inside the scored one
    sums, s = [], cutoff - horizon
    while s - shop.first_day >= core.MIN_HISTORY:
        sums.append(core.rfm_sum(core.snapshot(shop, s, horizon)))
        s -= core.STEP
    rfm_rates = core.rates_by(np.concatenate(sums), ty, 16)
    score["rfm"] = 15.0 - core.rfm_sum(rows)
    prob["rfm"] = rfm_rates[core.rfm_sum(rows)]

    params = core.fit_bgnbd(core.bgnbd_history(shop, cutoff))
    score["bgnbd"] = prob["bgnbd"] = core.bgnbd_gone(params, rows, horizon)
    score["logistic"] = prob["logistic"] = core.predict_logistic(core.fit_logistic(tx, ty), x)
    score["lightgbm"] = prob["lightgbm"] = lightgbm(tx, ty, x, LGB_GRID[lgb_name])

    value = core.value_per_horizon(rows, horizon)
    gg_value = bgnbd_expected_purchases(params, rows, horizon) * gamma_gamma(rows)
    info = dict(cutoff=date(cutoff), customers=len(rows), gone=int(y.sum()), gone_rate=float(y.mean()),
                training_rows=len(train), bgnbd=[float(v) for v in params])
    return dict(info=info, y=y, score=score, prob=prob, value=value, gg_value=gg_value, rows=rows)


def call_orders(run):
    """Who each way of choosing would call first: the chance of leaving times what the customer usually spends."""
    orders = {m: run["prob"][m] * run["value"] for m in METHODS}
    orders["bgnbd_gamma_gamma"] = run["prob"]["bgnbd"] * run["gg_value"]
    orders["biggest_spenders"] = run["value"].copy()
    orders["longest_silent"] = run["score"]["recency"] + run["value"] * 1e-9
    return orders


def ece(y, p, bins=10):
    idx = np.minimum((p * bins).astype(int), bins - 1)
    return float(sum(abs(y[idx == b].sum() - p[idx == b].sum()) for b in range(bins)) / len(y))


def metrics(run, pick=None):
    pick = np.arange(len(run["y"])) if pick is None else pick
    y, value = run["y"][pick], run["value"][pick]
    out = {}
    for name, order in call_orders(run).items():
        top = np.argsort(-order[pick], kind="stable")
        row = {f"money_at_{k}": float((value * y)[top[:k]].sum()) for k in KS}
        row.update({f"gone_among_{k}": float(y[top[:k]].mean()) for k in KS})
        if name in METHODS:
            s, p = run["score"][name][pick], run["prob"][name][pick]
            row.update(pr_auc=float(average_precision_score(y, s)), roc_auc=float(roc_auc_score(y, s)),
                       brier=float(np.mean((p - y) ** 2)), ece=ece(y, p))
        out[name] = row
    return out
