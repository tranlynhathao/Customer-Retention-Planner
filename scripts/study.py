"""The table the page quotes, cut from eval/final.json into web/data/study.json."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def study():
    final = json.loads((ROOT / "eval" / "final.json").read_text())
    return {name: dict(customers=d["info"]["customers"], cutoff=d["info"]["cutoff"], chosen=d["chosen"],
                       methods={m: dict(pr_auc=d["methods"][m]["pr_auc"]) for m in ("recency", "rfm", "bgnbd", "logistic", "lightgbm")})
            for name, d in final["datasets"].items()}


if __name__ == "__main__":
    (ROOT / "web" / "data" / "study.json").write_text(json.dumps(study()) + "\n")
