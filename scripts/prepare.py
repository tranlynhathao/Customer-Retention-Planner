"""Raw files -> (customer, date, amount) CSV, the same three columns the page accepts. Writes the row counts to eval/data.json."""
import datetime as dt
import hashlib
import json
import os
import re
import sys
from collections import defaultdict
from pathlib import Path

from python_calamine import CalamineWorkbook

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("DATA_DIR", ROOT / "work"))


def write(path, cells):
    lines = ["customer_id,date,amount"]
    for (customer, day, sign), amount in sorted(cells.items()):
        if round(amount, 2) != 0:
            lines.append(f"{customer},{day.isoformat()},{amount:.2f}")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(lines) + "\n")
    return len(lines) - 1


def online_retail():
    book = CalamineWorkbook.from_path(DATA / "raw" / "online_retail_II.xlsx")
    n = defaultdict(int)
    cells = defaultdict(float)
    second_start = None
    for sheet in reversed(book.sheet_names):          # the later year first, to know where it starts
        rows = book.get_sheet_by_name(sheet).to_python()
        head = rows[0]
        col = {name: head.index(name) for name in ("Invoice", "StockCode", "Quantity", "InvoiceDate", "Price", "Customer ID")}
        overlap_from = second_start
        for row in rows[1:]:
            n["rows_in_file"] += 1
            day = row[col["InvoiceDate"]].date()
            if overlap_from is None:
                second_start = day if second_start is None else min(second_start, day)
            elif day >= overlap_from:
                n["dropped_sheets_overlap"] += 1
                continue
            if row[col["Customer ID"]] in ("", None):
                n["dropped_no_customer_id"] += 1
                continue
            code = str(row[col["StockCode"]]).removesuffix(".0")
            if not re.match(r"^\d{5}", code):
                n["dropped_not_a_product"] += 1       # postage, fees, discounts, manual adjustments
                continue
            amount = float(row[col["Quantity"]]) * float(row[col["Price"]])
            if amount == 0:
                n["dropped_zero_amount"] += 1
                continue
            n["kept_rows"] += 1
            if amount < 0 or str(row[col["Invoice"]]).startswith("C"):
                n["kept_returns_and_cancellations"] += 1
            cells[(int(float(row[col["Customer ID"]])), day, amount > 0)] += amount
    n["customers"] = len({c for c, _, _ in cells})
    n["output_rows"] = write(DATA / "online_retail.csv", cells)
    return dict(n)


def cdnow():
    n = defaultdict(int)
    cells = defaultdict(float)
    for line in (DATA / "raw" / "cdnow" / "CDNOW_master.txt").read_text().split("\n"):
        if not line.strip():
            continue
        customer, day, _, amount = line.split()
        n["rows_in_file"] += 1
        if float(amount) == 0:
            n["dropped_zero_amount"] += 1
            continue
        n["kept_rows"] += 1
        cells[(int(customer), dt.datetime.strptime(day, "%Y%m%d").date(), True)] += float(amount)
    n["customers"] = len({c for c, _, _ in cells})
    n["output_rows"] = write(DATA / "cdnow.csv", cells)
    return dict(n)


if __name__ == "__main__":
    report = dict(online_retail=online_retail(), cdnow=cdnow())
    for name, raw in (("online_retail", "online_retail_ii.zip"), ("cdnow", "cdnow.zip")):
        report[name]["raw_sha256"] = hashlib.sha256((DATA / "raw" / raw).read_bytes()).hexdigest()
    (ROOT / "eval" / "data.json").write_text(json.dumps(report, indent=1) + "\n")
    print(json.dumps(report, indent=1))
