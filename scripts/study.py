"""The table the page quotes, cut from eval/final.json into web/data/study.json."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def study():
    final = json.loads((ROOT / "eval" / "final.json").read_text())
    out = {name: dict(customers=d["info"]["customers"], cutoff=d["info"]["cutoff"], chosen=d["chosen"],
                      methods={m: dict(pr_auc=d["methods"][m]["pr_auc"]) for m in ("recency", "rfm", "bgnbd", "logistic", "lightgbm")})
           for name, d in final["datasets"].items()}
    # what the page says beside the call list: BG/NBD on the gift shop at the last cutoff
    shop = final["datasets"]["online_retail"]
    bins = shop["reliability"]["bgnbd"]                  # (mean probability, share who stopped, customers) by tenth
    out["caution"] = dict(first_100_stopped=shop["methods"]["bgnbd"]["gone_among_100"]["value"], stopped=shop["info"]["gone_rate"],
                          mean_probability=sum(p * n for p, _, n in bins) / sum(n for _, _, n in bins))
    return out


if __name__ == "__main__":
    (ROOT / "web" / "data" / "study.json").write_text(json.dumps(study()) + "\n")
