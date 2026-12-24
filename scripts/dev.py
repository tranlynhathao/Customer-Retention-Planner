"""Learning-part comparison: three earlier cutoffs. The final cutoff is not touched here."""
import json

import numpy as np

import core
import evaluate as ev

report = {}
for name in ("online_retail", "cdnow"):
    shop = ev.load(name)
    horizon = core.choose_horizon(shop)
    dev, final = ev.cutoffs(shop, horizon)
    folds = []
    grid = {g: [] for g in ev.LGB_GRID}
    for cutoff in dev:
        run = ev.at_cutoff(shop, cutoff, horizon)
        for g, config in ev.LGB_GRID.items():
            tr = core.training_rows(shop, cutoff, horizon)
            p = ev.lightgbm(core.matrix(tr), np.array([r["gone"] for r in tr]), core.matrix(run["rows"]), config)
            grid[g].append(float(ev.average_precision_score(run["y"], p)))
        folds.append(dict(info=run["info"], metrics=ev.metrics(run)))
    mean = {m: {k: float(np.mean([f["metrics"][m][k] for f in folds])) for k in folds[0]["metrics"][m]} for m in folds[0]["metrics"]}
    report[name] = dict(horizon=horizon, first_day=ev.date(shop.first_day), last_day=ev.date(shop.last_day),
                        final_cutoff_not_scored=ev.date(final), lightgbm_grid_pr_auc={g: float(np.mean(v)) for g, v in grid.items()},
                        mean=mean, folds=folds)
    print(name, "H", horizon, [f["info"]["cutoff"] for f in folds], [f["info"]["customers"] for f in folds],
          [round(f["info"]["gone_rate"], 3) for f in folds])
    print(" grid", report[name]["lightgbm_grid_pr_auc"])
    for m, row in mean.items():
        print(f"  {m:18s}", " ".join(f"{k}={row[k]:.4f}" for k in ("pr_auc", "roc_auc", "brier", "ece") if k in row),
              f"money@100={row['money_at_100']:.0f} money@500={row['money_at_500']:.0f} gone@100={row['gone_among_100']:.2f}")
(ev.ROOT / "eval" / "dev.json").write_text(json.dumps(report, indent=1) + "\n")
