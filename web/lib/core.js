// Everything the page computes. The same steps as scripts/core.py; tests/test_core.py compares the two.
export const H_CHOICES = [30, 60, 90, 120, 180];
export const ACTIVE = 365, MIN_HISTORY = 180, STEP = 30, K_GROUPS = 4;
/** Below this the order of the customers came out close to chance in scripts/small_files.mjs, so no chances are shown. */
export const MIN_CUSTOMERS = 50, MIN_DAYS = 60;
export const METHODS = ["recency", "rfm", "bgnbd", "logistic"];   // simplest first
const RECENCY_BINS = [30, 60, 90, 180, 270];

export function buildShop(rows) {
  const days = new Map();
  for (const [customer, day, amount] of rows) {
    let byDay = days.get(customer);
    if (!byDay) days.set(customer, (byDay = new Map()));
    let cell = byDay.get(day);
    if (!cell) byDay.set(day, (cell = [0, 0]));
    cell[amount > 0 ? 0 : 1] += amount;
  }
  const ids = [...days.keys()].sort();
  const hist = ids.map((c) => [...days.get(c)].map(([d, v]) => [d, v[0], v[1]]).sort((a, b) => a[0] - b[0]));
  let firstDay = Infinity, lastDay = -Infinity;
  for (const h of hist) { firstDay = Math.min(firstDay, h[0][0]); lastDay = Math.max(lastDay, h[h.length - 1][0]); }
  return { ids, hist, firstDay, lastDay };
}

export function chooseHorizon(shop) {
  const end = shop.firstDay + Math.floor(((shop.lastDay - shop.firstDay) * 2) / 3);
  const gaps = [];
  for (const h of shop.hist) {
    let prev = null;
    for (const [d, pos] of h) {
      if (pos > 0 && d <= end) { if (prev !== null) gaps.push(d - prev); prev = d; }
    }
  }
  if (!gaps.length) return 90;
  gaps.sort((a, b) => a - b);
  const q = gaps[Math.ceil(0.75 * gaps.length) - 1];
  return H_CHOICES.find((h) => h >= q) ?? H_CHOICES[H_CHOICES.length - 1];
}

export function snapshot(shop, cutoff, horizon = null) {
  const rows = [];
  for (let i = 0; i < shop.hist.length; i++) {
    let n = 0, first = 0, last = 0, spend = 0, refund = 0, s365 = 0, s90 = 0, v90 = 0, v180 = 0, v365 = 0, k = 0;
    const hist = shop.hist[i];
    for (; k < hist.length && hist[k][0] < cutoff; k++) {
      const [d, pos, neg] = hist[k];
      spend += pos;
      refund -= neg;
      if (pos > 0) {
        if (!n) first = d;
        last = d; n++;
        if (d >= cutoff - 90) v90++;
        if (d >= cutoff - 180) v180++;
        if (d >= cutoff - 365) v365++;
      }
      if (d >= cutoff - 365) s365 += pos + neg;
      if (d >= cutoff - 90) s90 += pos + neg;
    }
    if (!n || cutoff - last > ACTIVE) continue;
    const tenure = cutoff - first;
    const row = {
      i, recency: cutoff - last, visits: n, tenure, tx: last - first, v90, v180, v365,
      spend365: Math.max(s365, 0), spend90: Math.max(s90, 0), avgOrder: spend / n,
      gap: n > 1 ? (last - first) / (n - 1) : tenure, refundShare: spend > 0 ? Math.min(refund / spend, 1) : 0,
    };
    if (horizon !== null) {
      let back = false;
      for (; k < hist.length && hist[k][0] < cutoff + horizon; k++) if (hist[k][1] > 0) { back = true; break; }
      row.gone = back ? 0 : 1;
    }
    rows.push(row);
  }
  return rows;
}

const features = (r) => [
  Math.log1p(r.recency), Math.log1p(r.visits), Math.log1p(r.tenure), Math.log1p(r.v90), Math.log1p(r.v180),
  Math.log1p(r.v365), Math.log1p(r.spend365), Math.log1p(r.spend90), Math.log1p(r.avgOrder), Math.log1p(r.gap),
  Math.min(r.recency / Math.max(r.gap, 1), 20), r.visits === 1 ? 1 : 0, r.refundShare,
];

function trainingSnapshots(shop, cutoff, horizon) {
  const out = [];
  for (let s = cutoff - horizon; s - shop.firstDay >= MIN_HISTORY; s -= STEP) out.push(snapshot(shop, s, horizon));
  return out;
}

function solve(a, b) {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    [a[c], a[p]] = [a[p], a[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < n; r++) {
      const f = a[r][c] / a[c][c];
      for (let k = c; k < n; k++) a[r][k] -= f * a[c][k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= a[r][k] * x[k];
    x[r] = s / a[r][r];
  }
  return x;
}

const sigmoid = (t) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, t))));
const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;

function zscore(x) {
  const d = x[0].length, m = new Array(d).fill(0), s = new Array(d).fill(0);
  for (const row of x) for (let j = 0; j < d; j++) m[j] += row[j] / x.length;
  for (const row of x) for (let j = 0; j < d; j++) s[j] += (row[j] - m[j]) ** 2 / x.length;
  for (let j = 0; j < d; j++) s[j] = s[j] > 1e-24 ? Math.sqrt(s[j]) : 1;
  return { m, s, z: x.map((row) => row.map((v, j) => (v - m[j]) / s[j])) };
}

export function fitLogistic(x, y, l2 = 1) {
  const { m, s, z } = zscore(x);
  const d = m.length + 1;
  const w = new Array(d).fill(0);
  for (let it = 0; it < 50; it++) {
    const g = new Array(d).fill(0);
    const h = Array.from({ length: d }, () => new Array(d).fill(0));
    for (let i = 0; i < z.length; i++) {
      const v = [1, ...z[i]];
      let t = 0;
      for (let j = 0; j < d; j++) t += v[j] * w[j];
      const p = sigmoid(t), q = p * (1 - p), e = p - y[i];
      for (let j = 0; j < d; j++) {
        g[j] += v[j] * e;
        const vq = v[j] * q;
        for (let k = j; k < d; k++) h[j][k] += vq * v[k];
      }
    }
    for (let j = 0; j < d; j++) {
      const pen = j ? l2 : 0;
      g[j] += pen * w[j];
      h[j][j] += pen + 1e-9;
      for (let k = 0; k < j; k++) h[j][k] = h[k][j];
    }
    const step = solve(h, g);
    let biggest = 0;
    for (let j = 0; j < d; j++) { w[j] -= step[j]; biggest = Math.max(biggest, Math.abs(step[j])); }
    if (biggest < 1e-10) break;
  }
  return { m, s, w };
}

export const predictLogistic = (model, x) =>
  x.map((row) => sigmoid(row.reduce((t, v, j) => t + ((v - model.m[j]) / model.s[j]) * model.w[j + 1], model.w[0])));

const recencyBin = (r) => { let k = 0; while (k < RECENCY_BINS.length && r.recency > RECENCY_BINS[k]) k++; return k; };

function below(sorted, v) {
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < v) lo = mid + 1; else hi = mid; }
  return lo;
}

export function rfmSum(rows) {
  const total = new Array(rows.length).fill(0);
  for (const get of [(r) => -r.recency, (r) => r.visits, (r) => r.spend365]) {
    const values = rows.map(get), sorted = [...values].sort((a, b) => a - b);
    values.forEach((v, i) => (total[i] += 1 + Math.floor((5 * below(sorted, v)) / values.length)));
  }
  return total;
}

function ratesBy(keys, y, size) {
  const base = mean(y), hit = new Array(size).fill(0), count = new Array(size).fill(0);
  keys.forEach((k, i) => { hit[k] += y[i]; count[k]++; });
  return hit.map((h, k) => (h + base) / (count[k] + 1));
}

function nelderMead(f, start, iterations = 1500, tol = 1e-10) {
  const n = start.length;
  let pts = [start.slice(), ...start.map((_, i) => start.map((v, j) => v + (i === j ? 0.5 : 0)))];
  let vals = pts.map(f);
  const along = (from, to, t) => from.map((v, j) => v + t * (to[j] - v));
  for (let it = 0; it < iterations; it++) {
    const order = vals.map((_, i) => i).sort((a, b) => vals[a] - vals[b]);
    pts = order.map((i) => pts[i]); vals = order.map((i) => vals[i]);
    if (vals[n] - vals[0] < tol) break;
    const c = start.map((_, j) => { let s = 0; for (let i = 0; i < n; i++) s += pts[i][j]; return s / n; });
    const r = along(c, pts[n], -1), fr = f(r);
    if (fr < vals[0]) {
      const e = along(c, pts[n], -2), fe = f(e);
      [pts[n], vals[n]] = fe < fr ? [e, fe] : [r, fr];
    } else if (fr < vals[n - 1]) [pts[n], vals[n]] = [r, fr];
    else {
      const k = along(c, pts[n], 0.5), fk = f(k);
      if (fk < vals[n]) [pts[n], vals[n]] = [k, fk];
      else {
        pts = [pts[0], ...pts.slice(1).map((p) => along(pts[0], p, 0.5))];
        vals = [vals[0], ...pts.slice(1).map(f)];
      }
    }
  }
  return pts[vals.indexOf(Math.min(...vals))];
}

export function lgamma(x) {
  let shift = 0;
  while (x < 7) { shift -= Math.log(x); x += 1; }
  const x2 = x * x;
  return shift + (x - 0.5) * Math.log(x) - x + 0.9189385332046727 +
    (1 / 12 - (1 / 360 - (1 / 1260 - (1 / 1680 - 1 / (1188 * x2)) / x2) / x2) / x2) / x;
}

function bgnbdHistory(shop, cutoff) {
  const out = new Map();
  for (const h of shop.hist) {
    let n = 0, first = 0, last = 0;
    for (const [d, pos] of h) if (d < cutoff && pos > 0) { if (!n) first = d; last = d; n++; }
    if (!n) continue;
    // Customers with the same history share one term, which keeps the fit quick on large files.
    const key = `${n - 1},${last - first},${cutoff - first}`;
    const row = out.get(key);
    if (row) row[3]++; else out.set(key, [n - 1, (last - first) / 7, (cutoff - first) / 7, 1]);
  }
  return [...out.values()];
}

export function fitBgnbd(data, penalty = 0.001) {
  const total = data.reduce((s, row) => s + row[3], 0);
  const clip = (v) => Math.max(-12, Math.min(12, v));
  const loss = (logp) => {
    const [r, alpha, a, b] = logp.map((v) => Math.exp(clip(v)));
    const gr = lgamma(r), lnA = Math.log(alpha), gab = lgamma(a + b), gb = lgamma(b), lna = Math.log(a);
    const cache = new Map();
    let ll = 0;
    for (const [x, tx, T, count] of data) {
      let c = cache.get(x);
      if (!c) cache.set(x, (c = [lgamma(r + x) - gr + r * lnA, gab + lgamma(b + x) - gb - lgamma(a + b + x), x > 0 ? lna - Math.log(b + x - 1) : 0]));
      const a3 = -(r + x) * Math.log(alpha + T);
      let tail = a3;
      if (x > 0) {
        const a4 = c[2] - (r + x) * Math.log(alpha + tx);
        tail = Math.max(a3, a4) + Math.log1p(Math.exp(-Math.abs(a3 - a4)));
      }
      ll += count * (c[0] + c[1] + tail);
    }
    return -ll / total + penalty * logp.reduce((s, v) => s + Math.exp(2 * clip(v)), 0);
  };
  return nelderMead(loss, [0, 1, 0, 0]).map((v) => Math.exp(clip(v)));
}

export function bgnbdGone([r, alpha, a, b], rows, horizon) {
  return rows.map((row) => {
    const x = row.visits - 1, tx = row.tx / 7, T = row.tenure / 7;
    const dead = x > 0 ? (a / (b + x - 1)) * ((alpha + T) / (alpha + tx)) ** (r + x) : 0;
    const silent = ((alpha + T) / (alpha + T + horizon / 7)) ** (r + x);
    return 1 - (1 - silent) / (1 + dead);
  });
}

export const valuePerHorizon = (rows, horizon) => rows.map((r) => (r.spend365 * horizon) / Math.min(Math.max(r.tenure, horizon), 365));

/** Chance of leaving for every row of the snapshot at `cutoff`, by each requested method. */
export function scoreAt(shop, cutoff, horizon, rows, methods = METHODS) {
  const snaps = trainingSnapshots(shop, cutoff, horizon);
  const train = snaps.flat(), ty = train.map((r) => r.gone);
  const out = {};
  if (methods.includes("bgnbd")) out.bgnbd = { prob: bgnbdGone(fitBgnbd(bgnbdHistory(shop, cutoff)), rows, horizon) };
  if (!train.length) { for (const k of Object.keys(out)) out[k].score = out[k].prob; return out; }
  if (methods.includes("recency")) {
    const rates = ratesBy(train.map(recencyBin), ty, RECENCY_BINS.length + 1);
    out.recency = { score: rows.map((r) => r.recency), prob: rows.map((r) => rates[recencyBin(r)]) };
  }
  if (methods.includes("rfm")) {
    const rates = ratesBy(snaps.map(rfmSum).flat(), ty, 16), sums = rfmSum(rows);
    out.rfm = { score: sums.map((s) => 15 - s), prob: sums.map((s) => rates[s]) };
  }
  if (methods.includes("logistic")) out.logistic = { prob: predictLogistic(fitLogistic(train.map(features), ty), rows.map(features)) };
  for (const k of Object.keys(out)) out[k].score ??= out[k].prob;
  return out;
}

export function averagePrecision(y, score) {
  const order = score.map((_, i) => i).sort((a, b) => score[b] - score[a]);
  const positives = y.reduce((a, b) => a + b, 0);
  let tp = 0, seen = 0, ap = 0, prevTp = 0;
  for (let k = 0; k < order.length; k++) {
    tp += y[order[k]]; seen++;
    if (k + 1 < order.length && score[order[k + 1]] === score[order[k]]) continue;
    ap += ((tp - prevTp) / positives) * (tp / seen);
    prevTp = tp;
  }
  return ap;
}

/** Replays the last three complete windows of this shop and applies the rule in cards/. */
export function backtest(shop, horizon) {
  const folds = [];
  for (let k = 3; k >= 1; k--) {
    const cutoff = shop.lastDay + 1 - k * horizon;
    if (cutoff - horizon - shop.firstDay < MIN_HISTORY) continue;
    const rows = snapshot(shop, cutoff, horizon), y = rows.map((r) => r.gone);
    const gone = y.reduce((a, b) => a + b, 0);
    if (rows.length < 30 || gone < 5 || rows.length - gone < 5) continue;
    const runs = scoreAt(shop, cutoff, horizon, rows);
    const value = valuePerHorizon(rows, horizon);
    const first100 = (order) => order.map((_, i) => i).sort((a, b) => order[b] - order[a]).slice(0, 100);
    // past spend (per horizon) of those in the first 100 calls who did stop buying
    const reached = (order) => first100(order).reduce((s, i) => s + value[i] * y[i], 0);
    const metrics = {};
    for (const m of METHODS) {
      const { score, prob } = runs[m];
      metrics[m] = {
        pr_auc: averagePrecision(y, score),
        brier: mean(prob.map((p, i) => (p - y[i]) ** 2)),
        gone_among_100: mean(first100(score).map((i) => y[i])),
        money_at_100: reached(prob.map((p, i) => p * value[i])),
        gone_among_calls: mean(first100(prob.map((p, i) => p * value[i])).map((i) => y[i])),
      };
    }
    // two lists an owner could draw up without any model
    const baseline = { biggest: reached(value), silent: reached(rows.map((r, i) => r.recency + value[i] * 1e-9)) };
    folds.push({ cutoff, customers: rows.length, gone, metrics, baseline });
  }
  if (!folds.length) return { folds, mean: null, chosen: "bgnbd" };
  const avg = {};
  for (const m of METHODS) {
    avg[m] = {};
    for (const key of Object.keys(folds[0].metrics[m])) avg[m][key] = mean(folds.map((f) => f.metrics[m][key]));
  }
  const best = Math.max(...METHODS.map((m) => avg[m].pr_auc));
  const chosen = METHODS.filter((m) => avg[m].pr_auc >= best - 0.01).sort((a, b) => avg[a].brier - avg[b].brier)[0];
  const baseline = {};
  for (const key of Object.keys(folds[0].baseline)) baseline[key] = mean(folds.map((f) => f.baseline[key]));
  return { folds, mean: avg, chosen, baseline };
}

/** K-means on recency, purchase days and yearly spend, started from evenly spread customers so a file always gives the same groups. */
export function groups(rows, k = K_GROUPS) {
  if (rows.length < k * 5) return [];
  const { z } = zscore(rows.map((r) => [Math.log1p(r.recency), Math.log1p(r.visits), Math.log1p(r.spend365)]));
  const rank = z.map((v) => v[1] + v[2] - v[0]);
  const order = rank.map((_, i) => i).sort((a, b) => rank[a] - rank[b]);
  let centres = Array.from({ length: k }, (_, j) => z[order[Math.floor(((j + 0.5) * rows.length) / k)]].slice());
  const label = new Array(rows.length).fill(-1);
  for (let it = 0; it < 100; it++) {
    let moved = 0;
    z.forEach((v, i) => {
      let best = 0, dist = Infinity;
      centres.forEach((c, j) => {
        const d = (v[0] - c[0]) ** 2 + (v[1] - c[1]) ** 2 + (v[2] - c[2]) ** 2;
        if (d < dist) { dist = d; best = j; }
      });
      if (label[i] !== best) { label[i] = best; moved++; }
    });
    if (!moved) break;
    centres = centres.map((c, j) => {
      const sum = [0, 0, 0];
      let n = 0;
      z.forEach((v, i) => { if (label[i] === j) { n++; for (let d = 0; d < 3; d++) sum[d] += v[d]; } });
      return n ? sum.map((s) => s / n) : c;
    });
  }
  return label;
}

export function median(values) {
  const s = [...values].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** The whole analysis of one shop: what is typical, which method, who is likely to leave, which groups. */
export function analyse(rows, { horizon = null, onStep = () => {} } = {}) {
  onStep("Gathering the orders of each customer");
  const shop = buildShop(rows);
  horizon ??= chooseHorizon(shop);
  const cutoff = shop.lastDay + 1;
  const now = snapshot(shop, cutoff);
  onStep("Replaying the shop's own past");
  const test = backtest(shop, horizon);
  onStep("Estimating each customer's chance of leaving");
  const prob = now.length ? scoreAt(shop, cutoff, horizon, now, [test.chosen])[test.chosen].prob : [];
  const value = valuePerHorizon(now, horizon);
  onStep("Forming the groups");
  const label = groups(now);
  const bought = (h) => h.flatMap(([d, pos]) => (pos > 0 ? [d] : []));
  const customers = now.map((r, k) => ({ ...r, id: shop.ids[r.i], days: bought(shop.hist[r.i]), p: prob[k], value: value[k], group: label.length ? label[k] : null }));
  customers.sort((a, b) => b.p * b.value - a.p * a.value || (a.id < b.id ? -1 : 1));
  return {
    horizon, cutoff, firstDay: shop.firstDay, lastDay: shop.lastDay, allCustomers: shop.ids.length,
    thin: customers.length < MIN_CUSTOMERS || shop.lastDay - shop.firstDay + 1 < MIN_DAYS,
    test, customers,
  };
}

/** Customers to include in each arm of a call / no-call trial (two-sided 5% test, 80% power). */
export function trialSize(keepBefore, keepAfter) {
  const d = keepAfter - keepBefore;
  if (!(d > 0) || keepAfter >= 1) return null;
  const bar = (keepBefore + keepAfter) / 2;
  const n = (1.959964 * Math.sqrt(2 * bar * (1 - bar)) + 0.841621 * Math.sqrt(keepBefore * (1 - keepBefore) + keepAfter * (1 - keepAfter))) ** 2 / d ** 2;
  return Math.ceil(n);
}
