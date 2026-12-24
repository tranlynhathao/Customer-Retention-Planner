"""The last cutoff, scored once. Refuses to run if eval/final.json already exists."""
import datetime as dt
import hashlib
import json
import sys

import numpy as np

import core
import evaluate as ev

OUT = ev.ROOT / "eval" / "final.json"
CARD = ev.ROOT / "cards" / "2026-12-24_selection_rule.md"
RESAMPLES = 2000
PICKED = {"online_retail": "bgnbd", "cdnow": "logistic"}     # by the rule in the card, from eval/dev.json


def interval(values):
    return [float(v) for v in np.percentile(values, [2.5, 97.5])]


def score(name):
    shop = ev.load(name)
    horizon = core.choose_horizon(shop)
    cutoff = ev.cutoffs(shop, horizon)[1]
    run = ev.at_cutoff(shop, cutoff, horizon, lgb_name="a")
    point = ev.metrics(run)
    rng = np.random.default_rng(0)
    n = len(run["y"])
    boots = [ev.metrics(run, rng.integers(0, n, n)) for _ in range(RESAMPLES)]
    methods = {m: {k: dict(value=v, ci=interval([b[m][k] for b in boots])) for k, v in row.items()} for m, row in point.items()}
    chosen = PICKED[name]
    pairs = {}
    for a, b in [(chosen, m) for m in ev.METHODS if m != chosen] + [("lightgbm", "recency"), ("logistic", "recency")]:
        pairs[f"{a} - {b}"] = {k: dict(value=point[a][k] - point[b][k], ci=interval([x[a][k] - x[b][k] for x in boots]))
                               for k in ("pr_auc", "brier", "money_at_100", "money_at_500")}
    # without the largest buyers (top 1% by average order), who are mostly resellers
    orders = np.array([r["avg_order"] for r in run["rows"]])
    small = np.flatnonzero(orders <= np.quantile(orders, 0.99))
    without = {m: {k: row[k] for k in ("pr_auc", "brier", "money_at_100", "money_at_500") if k in row}
               for m, row in ev.metrics(run, small).items()}
    reliability = {}
    for m in ev.METHODS:
        idx = np.minimum((run["prob"][m] * 10).astype(int), 9)
        reliability[m] = [[float(run["prob"][m][idx == b].mean()), float(run["y"][idx == b].mean()), int((idx == b).sum())]
                          for b in range(10) if (idx == b).any()]
    return dict(horizon=horizon, chosen=chosen, info=run["info"], methods=methods, pairs=pairs,
                without_top_1pct=without, reliability=reliability)


if OUT.exists():
    sys.exit("eval/final.json exists: the last cutoff has been scored already")
report = dict(card=str(CARD.relative_to(ev.ROOT)), card_sha256=hashlib.sha256(CARD.read_bytes()).hexdigest(),
              scored_at=dt.datetime.now().astimezone().isoformat(timespec="seconds"), resamples=RESAMPLES,
              datasets={name: score(name) for name in PICKED})
OUT.write_text(json.dumps(report, indent=1) + "\n")
for name, d in report["datasets"].items():
    print(name, d["info"])
    for m, row in d["methods"].items():
        print(f"  {m:18s}", " | ".join(f"{k} {row[k]['value']:.4f} [{row[k]['ci'][0]:.4f},{row[k]['ci'][1]:.4f}]"
                                      for k in ("pr_auc", "brier", "money_at_100", "money_at_500") if k in row))
    for k, row in d["pairs"].items():
        print("   diff", k, {m: (round(v["value"], 4), [round(c, 4) for c in v["ci"]]) for m, v in row.items()})
