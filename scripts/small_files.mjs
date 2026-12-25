// How good are the chances when a file is short or holds few customers? node scripts/small_files.mjs
// Cuts the sample shop down to D days and N customers, 14 random copies each, and compares the chances with who came back.
import { readFileSync } from "node:fs";
import { analyse } from "../web/lib/core.js";

const all = readFileSync(new URL("../web/data/sample-orders.csv", import.meta.url), "utf8").trim().split("\n").slice(1)
  .map((line) => { const [customer, date, amount] = line.split(","); return [customer, Date.parse(date) / 864e5, Number(amount)]; });
const first = Math.min(...all.map((r) => r[1])), last = Math.max(...all.map((r) => r[1])), COPIES = 14;
let seed = 7;
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

/** Area under the ROC curve: how often someone who left has a higher chance than someone who came back. */
function auc(left, chance) {
  let wins = 0, pairs = 0;
  for (let i = 0; i < left.length; i++) if (left[i]) for (let j = 0; j < left.length; j++) if (!left[j]) {
    pairs++;
    wins += chance[i] > chance[j] ? 1 : chance[i] === chance[j] ? 0.5 : 0;
  }
  return pairs ? wins / pairs : NaN;
}
const quantile = (values, p) => { const v = values.filter(Number.isFinite).sort((a, b) => a - b); return v[Math.floor(p * (v.length - 1))].toFixed(2); };

console.log("days  customers  AUC median  AUC worst tenth  expected minus real share, median  size of that error, worst tenth");
for (const days of [30, 60, 90, 120, 180, 365]) for (const size of [20, 50, 100, 300]) {
  const errors = [], areas = [];
  for (let k = 0; k < COPIES; k++) {
    const from = first + Math.floor(random() * (last - first - days - 180));
    const window = all.filter((r) => r[1] >= from && r[1] < from + days);
    const keep = new Set([...new Set(window.map((r) => r[0]))].sort(() => random() - 0.5).slice(0, size));
    const shop = analyse(window.filter((r) => keep.has(r[0])));
    const back = new Set(all.filter((r) => keep.has(r[0]) && r[2] > 0 && r[1] >= shop.cutoff && r[1] < shop.cutoff + shop.horizon).map((r) => r[0]));
    const left = shop.customers.map((c) => !back.has(c.id)), chance = shop.customers.map((c) => c.p);
    errors.push(chance.reduce((a, b) => a + b, 0) / chance.length - left.filter(Boolean).length / left.length);
    areas.push(auc(left, chance));
  }
  console.log([days, size, quantile(areas, 0.5), quantile(areas, 0.1), quantile(errors, 0.5), quantile(errors.map(Math.abs), 0.9)].join("\t"));
}
