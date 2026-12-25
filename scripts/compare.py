"""Page code (run by Node) against the Python reference on one file. Prints the largest differences and writes eval/parity.json."""
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def run(path):
    js = json.loads(subprocess.run(["node", ROOT / "scripts" / "run_js.mjs", path], check=True, capture_output=True).stdout)
    py = json.loads(subprocess.run([sys.executable, ROOT / "scripts" / "reference.py", path], check=True, capture_output=True).stdout)
    return js, py


def differences(js, py):
    assert [js["horizon"], js["cutoff"], js["allCustomers"], js["test"]["chosen"]] == \
        [py["horizon"], py["cutoff"], py["allCustomers"], py["test"]["chosen"]]
    a, b = {c["id"]: c for c in js["customers"]}, {c["id"]: c for c in py["customers"]}
    assert a.keys() == b.keys()
    metric = [abs(x["metrics"][m][k] - y["metrics"][m][k]) for x, y in zip(js["test"]["folds"], py["test"]["folds"])
              for m in x["metrics"] for k in x["metrics"][m]]
    assert len(js["test"]["folds"]) == len(py["test"]["folds"])
    top = lambda r, k: {c["id"] for c in r["customers"][:k]}
    return dict(customers=len(a), folds=len(js["test"]["folds"]), chosen=js["test"]["chosen"],
                max_probability_difference=max(abs(a[i]["p"] - b[i]["p"]) for i in a),
                max_value_difference=max(abs(a[i]["value"] - b[i]["value"]) for i in a),
                max_backtest_metric_difference=max(metric, default=0.0),
                max_baseline_difference=max((abs(x["baseline"][k] - y["baseline"][k]) for x, y in
                                             zip(js["test"]["folds"], py["test"]["folds"]) for k in x["baseline"]), default=0.0),
                different_group=sum(a[i]["group"] != b[i]["group"] for i in a),
                same_top_30_order=[c["id"] for c in js["customers"][:30]] == [c["id"] for c in py["customers"][:30]],
                shared_in_top_200=len(top(js, 200) & top(py, 200)))


if __name__ == "__main__":
    report = differences(*run(ROOT / "web" / "data" / "sample-orders.csv"))
    (ROOT / "eval" / "parity.json").write_text(json.dumps(report, indent=1) + "\n")
    print(json.dumps(report, indent=1))
