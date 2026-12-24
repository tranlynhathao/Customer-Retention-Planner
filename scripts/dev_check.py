"""Correction to the selection card: the Brier score of LightGBM setting "a" on the earlier cutoffs.

eval/dev.json holds Brier scores for setting "b" only, while the card and scripts/final.py use "a". This applies the
card's rule again with "a", on the earlier cutoffs only; the last cutoff is not read.
"""
import json

import numpy as np

import core
import evaluate as ev

report = {}
for name in ("online_retail", "cdnow"):
    shop = ev.load(name)
    horizon = core.choose_horizon(shop)
    dev = json.loads((ev.ROOT / "eval" / "dev.json").read_text())[name]
    folds = []
    for cutoff in ev.cutoffs(shop, horizon)[0]:
        run = ev.at_cutoff(shop, cutoff, horizon, lgb_name="a")
        m = ev.metrics(run)["lightgbm"]
        folds.append(dict(cutoff=run["info"]["cutoff"], pr_auc=m["pr_auc"], brier=m["brier"]))
    mean = {k: {m: dev["mean"][m][k] for m in ev.METHODS} for k in ("pr_auc", "brier")}
    for k in mean:
        mean[k]["lightgbm"] = float(np.mean([f[k] for f in folds]))
    best = max(mean["pr_auc"].values())
    kept = [m for m in ev.METHODS if mean["pr_auc"][m] >= best - 0.01]
    report[name] = dict(lightgbm_a_folds=folds, mean=mean, within_0_01_of_best_pr_auc=kept,
                        picked_by_the_rule=min(kept, key=lambda m: mean["brier"][m]))
    print(name, {m: (round(mean["pr_auc"][m], 4), round(mean["brier"][m], 4)) for m in ev.METHODS}, kept, "->", report[name]["picked_by_the_rule"])
(ev.ROOT / "eval" / "dev_lightgbm_a.json").write_text(json.dumps(report, indent=1) + "\n")
