"""What the page computes, computed again in Python (scripts/core.py, scikit-learn for PR-AUC). Prints JSON."""
import csv
import datetime as dt
import json
import math
import sys

import numpy as np
from sklearn.metrics import average_precision_score

import core

METHODS = ("recency", "rfm", "bgnbd", "logistic")
EPOCH = dt.date(1970, 1, 1)


def score_at(shop, cutoff, horizon, rows, methods=METHODS):
    train = core.training_rows(shop, cutoff, horizon)
    ty = np.array([r.get("gone", 0) for r in train])
    out = {}
    if "bgnbd" in methods:
        p = core.bgnbd_gone(core.fit_bgnbd(core.bgnbd_history(shop, cutoff)), rows, horizon)
        out["bgnbd"] = (p, p)
    if not train:
        return out
    if "recency" in methods:
        rates = core.rates_by(core.recency_bin(train), ty, len(core.RECENCY_BINS) + 1)
        out["recency"] = (np.array([r["recency"] for r in rows]), rates[core.recency_bin(rows)])
    if "rfm" in methods:
        sums, s = [], cutoff - horizon
        while s - shop.first_day >= core.MIN_HISTORY:
            sums.append(core.rfm_sum(core.snapshot(shop, s, horizon)))
            s -= core.STEP
        rates = core.rates_by(np.concatenate(sums), ty, 16)
        out["rfm"] = (15 - core.rfm_sum(rows), rates[core.rfm_sum(rows)])
    if "logistic" in methods:
        p = core.predict_logistic(core.fit_logistic(core.matrix(train), ty), core.matrix(rows))
        out["logistic"] = (p, p)
    return out


def backtest(shop, horizon):
    folds = []
    for k in (3, 2, 1):
        cutoff = shop.last_day + 1 - k * horizon
        if cutoff - horizon - shop.first_day < core.MIN_HISTORY:
            continue
        rows = core.snapshot(shop, cutoff, horizon)
        y = np.array([r["gone"] for r in rows])
        if len(rows) < 30 or y.sum() < 5 or len(rows) - y.sum() < 5:
            continue
        runs = score_at(shop, cutoff, horizon, rows)
        value = core.value_per_horizon(rows, horizon)
        first100 = lambda order: np.argsort(-order, kind="stable")[:100]
        reached = lambda order: float((value * y)[first100(order)].sum())
        metrics = {}
        for m in METHODS:
            score, prob = runs[m]
            metrics[m] = dict(pr_auc=float(average_precision_score(y, score)), brier=float(np.mean((prob - y) ** 2)),
                              gone_among_100=float(y[first100(np.asarray(score, float))].mean()), money_at_100=reached(prob * value),
                              gone_among_calls=float(y[first100(prob * value)].mean()))
        recency = np.array([r["recency"] for r in rows])
        baseline = dict(biggest=reached(value), silent=reached(recency + value * 1e-9))
        folds.append(dict(cutoff=cutoff, customers=len(rows), gone=int(y.sum()), metrics=metrics, baseline=baseline))
    if not folds:
        return dict(folds=folds, mean=None, chosen="bgnbd")
    mean = {m: {k: float(np.mean([f["metrics"][m][k] for f in folds])) for k in folds[0]["metrics"][m]} for m in METHODS}
    best = max(mean[m]["pr_auc"] for m in METHODS)
    chosen = min((m for m in METHODS if mean[m]["pr_auc"] >= best - 0.01), key=lambda m: mean[m]["brier"])
    return dict(folds=folds, mean=mean, chosen=chosen)


def groups(rows, k=4):
    if len(rows) < k * 5:
        return []
    x = np.array([[math.log1p(r["recency"]), math.log1p(r["visits"]), math.log1p(r["spend365"])] for r in rows])
    sd = x.std(0)
    sd[sd <= 1e-12] = 1
    z = (x - x.mean(0)) / sd
    order = np.argsort(z[:, 1] + z[:, 2] - z[:, 0], kind="stable")
    centres = np.array([z[order[int((j + 0.5) * len(rows) / k)]] for j in range(k)])
    label = np.full(len(rows), -1)
    for _ in range(100):
        new = ((z[:, None, :] - centres[None]) ** 2).sum(2).argmin(1)
        if (new == label).all():
            break
        label = new
        centres = np.array([z[label == j].mean(0) if (label == j).any() else centres[j] for j in range(k)])
    return [int(v) for v in label]


def analyse(rows):
    shop = core.Shop(rows)
    horizon = core.choose_horizon(shop)
    cutoff = shop.last_day + 1
    now = core.snapshot(shop, cutoff)
    test = backtest(shop, horizon)
    prob = score_at(shop, cutoff, horizon, now, [test["chosen"]])[test["chosen"]][1] if now else []
    value = core.value_per_horizon(now, horizon)
    label = groups(now)
    customers = [dict(id=shop.ids[r["i"]], p=float(prob[k]), value=float(value[k]), group=label[k] if label else None,
                      recency=r["recency"], visits=r["visits"]) for k, r in enumerate(now)]
    customers.sort(key=lambda c: (-c["p"] * c["value"], c["id"]))
    return dict(horizon=horizon, cutoff=cutoff, allCustomers=len(shop.ids), test=test, customers=customers)


if __name__ == "__main__":
    with open(sys.argv[1]) as f:
        next(f)
        rows = [(c, (dt.date.fromisoformat(d) - EPOCH).days, float(a)) for c, d, a in csv.reader(f)]
    print(json.dumps(analyse(rows)))
