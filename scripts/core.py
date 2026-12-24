"""Features, labels and models. web/lib/core.js repeats the parts the page needs; tests/test_parity.py holds the two together."""
import math
import numpy as np

H_CHOICES = (30, 60, 90, 120, 180)
ACTIVE = 365          # a customer is scored if they bought in the last ACTIVE days
MIN_HISTORY = 180     # a training snapshot needs this much data before it
STEP = 30             # days between training snapshots
RECENCY_BINS = (30, 60, 90, 180, 270)
FEATURES = ("log_recency", "log_visits", "log_tenure", "log_visits_90", "log_visits_180", "log_visits_365",
            "log_spend_365", "log_spend_90", "log_avg_order", "log_gap", "recency_over_gap", "one_visit", "refund_share")


class Shop:
    """One row per customer and day: purchases (positive amounts) and refunds (negative amounts) kept apart."""

    def __init__(self, rows):
        days = {}
        for customer, day, amount in rows:
            cell = days.setdefault(customer, {}).setdefault(day, [0.0, 0.0])
            cell[0 if amount > 0 else 1] += amount
        self.ids = sorted(days)
        self.hist = [sorted((d, v[0], v[1]) for d, v in days[c].items()) for c in self.ids]
        self.first_day = min(h[0][0] for h in self.hist)
        self.last_day = max(h[-1][0] for h in self.hist)


def choose_horizon(shop):
    """Smallest horizon that covers 75% of the gaps between purchase days, using the first two thirds of the data only."""
    end = shop.first_day + (shop.last_day - shop.first_day) * 2 // 3
    gaps = []
    for hist in shop.hist:
        visits = [d for d, pos, _ in hist if pos > 0 and d <= end]
        gaps += [b - a for a, b in zip(visits, visits[1:])]
    if not gaps:
        return 90
    gaps.sort()
    q = gaps[math.ceil(0.75 * len(gaps)) - 1]
    return next((h for h in H_CHOICES if h >= q), H_CHOICES[-1])


def snapshot(shop, cutoff, horizon=None):
    """Customers as seen on `cutoff`: only days before it are read. With a horizon, also who did not buy in it."""
    rows = []
    for i, hist in enumerate(shop.hist):
        visits, spend, refund, s365, s90 = [], 0.0, 0.0, 0.0, 0.0
        for d, pos, neg in hist:
            if d >= cutoff:
                break
            spend += pos
            refund -= neg
            if pos > 0:
                visits.append(d)
            if d >= cutoff - 365:
                s365 += pos + neg
            if d >= cutoff - 90:
                s90 += pos + neg
        if not visits or cutoff - visits[-1] > ACTIVE:
            continue
        r, n, tenure = cutoff - visits[-1], len(visits), cutoff - visits[0]
        gap = (visits[-1] - visits[0]) / (n - 1) if n > 1 else float(tenure)
        row = dict(i=i, recency=r, visits=n, tenure=tenure, tx=visits[-1] - visits[0],
                   v90=sum(d >= cutoff - 90 for d in visits), v180=sum(d >= cutoff - 180 for d in visits),
                   v365=sum(d >= cutoff - 365 for d in visits), spend365=max(s365, 0.0), spend90=max(s90, 0.0),
                   avg_order=spend / n, gap=gap, refund_share=min(refund / spend, 1.0) if spend > 0 else 0.0)
        if horizon is not None:
            row["gone"] = int(not any(cutoff <= d < cutoff + horizon and pos > 0 for d, pos, _ in hist))
        rows.append(row)
    return rows


def matrix(rows):
    return np.array([[math.log1p(r["recency"]), math.log1p(r["visits"]), math.log1p(r["tenure"]), math.log1p(r["v90"]),
                      math.log1p(r["v180"]), math.log1p(r["v365"]), math.log1p(r["spend365"]), math.log1p(r["spend90"]),
                      math.log1p(r["avg_order"]), math.log1p(r["gap"]), min(r["recency"] / max(r["gap"], 1.0), 20.0),
                      float(r["visits"] == 1), r["refund_share"]] for r in rows])


def training_rows(shop, cutoff, horizon):
    """Labelled snapshots whose whole label window ends before `cutoff`."""
    out, s = [], cutoff - horizon
    while s - shop.first_day >= MIN_HISTORY:
        out += snapshot(shop, s, horizon)
        s -= STEP
    return out


def fit_logistic(x, y, l2=1.0):
    mean, sd = x.mean(0), x.std(0)
    sd[sd == 0] = 1.0
    z = np.column_stack([np.ones(len(x)), (x - mean) / sd])
    pen = np.full(z.shape[1], l2)
    pen[0] = 0.0
    w = np.zeros(z.shape[1])
    for _ in range(50):
        p = 1 / (1 + np.exp(-np.clip(z @ w, -30, 30)))
        step = np.linalg.solve(z.T @ (z * (p * (1 - p))[:, None]) + np.diag(pen + 1e-9), z.T @ (p - y) + pen * w)
        w -= step
        if np.abs(step).max() < 1e-10:
            break
    return dict(mean=mean, sd=sd, w=w)


def predict_logistic(model, x):
    z = (x - model["mean"]) / model["sd"]
    return 1 / (1 + np.exp(-np.clip(model["w"][0] + z @ model["w"][1:], -30, 30)))


def recency_bin(rows):
    return np.searchsorted(RECENCY_BINS, [r["recency"] for r in rows], side="left")


def rfm_sum(rows):
    """Quintile scores 1..5 for recency (recent is high), visit days and spend, ranked inside the snapshot."""
    total = np.zeros(len(rows), int)
    for values in ([-r["recency"] for r in rows], [r["visits"] for r in rows], [r["spend365"] for r in rows]):
        values = np.asarray(values, float)
        below = np.searchsorted(np.sort(values), values, side="left")
        total += 1 + (5 * below // len(values))
    return total


def rates_by(keys, y, size):
    base = float(np.mean(y))
    return np.array([(y[keys == k].sum() + base) / ((keys == k).sum() + 1) for k in range(size)])


def nelder_mead(f, start, iterations=1500, tol=1e-10):
    n = len(start)
    pts = [np.array(start, float)] + [np.array(start, float) + np.eye(n)[i] * 0.5 for i in range(n)]
    vals = [f(p) for p in pts]
    for _ in range(iterations):
        order = np.argsort(vals, kind="stable")
        pts, vals = [pts[i] for i in order], [vals[i] for i in order]
        if vals[-1] - vals[0] < tol:
            break
        c = sum(pts[:-1]) / n
        r = c + (c - pts[-1])
        fr = f(r)
        if fr < vals[0]:
            e = c + 2 * (c - pts[-1])
            fe = f(e)
            pts[-1], vals[-1] = (e, fe) if fe < fr else (r, fr)
        elif fr < vals[-2]:
            pts[-1], vals[-1] = r, fr
        else:
            k = c + 0.5 * (pts[-1] - c)
            fk = f(k)
            if fk < vals[-1]:
                pts[-1], vals[-1] = k, fk
            else:
                pts = [pts[0]] + [pts[0] + 0.5 * (p - pts[0]) for p in pts[1:]]
                vals = [vals[0]] + [f(p) for p in pts[1:]]
    return pts[int(np.argmin(vals))]


def bgnbd_history(shop, cutoff):
    """(repeat purchase days, first to last, first to cutoff) for every customer seen before the cutoff."""
    out = []
    for hist in shop.hist:
        v = [d for d, pos, _ in hist if d < cutoff and pos > 0]
        if v:
            out.append((len(v) - 1, v[-1] - v[0], cutoff - v[0]))
    return np.array(out, float)


def fit_bgnbd(data, penalty=0.001):
    from scipy.special import gammaln
    x, tx, T = data.T
    tx, T = tx / 7, T / 7      # weeks

    def loss(logp):
        r, alpha, a, b = np.exp(np.clip(logp, -12, 12))
        a1 = gammaln(r + x) - gammaln(r) + r * np.log(alpha)
        a2 = gammaln(a + b) + gammaln(b + x) - gammaln(b) - gammaln(a + b + x)
        a3 = -(r + x) * np.log(alpha + T)
        a4 = np.where(x > 0, np.log(a) - np.log(b + np.maximum(x, 1) - 1) - (r + x) * np.log(alpha + tx), -np.inf)
        return -np.mean(a1 + a2 + np.logaddexp(a3, a4)) + penalty * float(np.sum(np.exp(2 * np.clip(logp, -12, 12))))

    return np.exp(np.clip(nelder_mead(loss, [0.0, 1.0, 0.0, 0.0]), -12, 12))


def bgnbd_gone(params, rows, horizon):
    """P(no purchase in the next `horizon` days) = 1 - P(still a customer) * P(at least one purchase if so)."""
    r, alpha, a, b = params
    x = np.array([row["visits"] - 1 for row in rows], float)
    tx = np.array([row["tx"] for row in rows], float) / 7
    T = np.array([row["tenure"] for row in rows], float) / 7
    dead = np.where(x > 0, a / (b + np.maximum(x, 1) - 1) * ((alpha + T) / (alpha + tx)) ** (r + x), 0.0)
    silent = ((alpha + T) / (alpha + T + horizon / 7)) ** (r + x)
    return 1 - (1 - silent) / (1 + dead)


def value_per_horizon(rows, horizon):
    """What a customer usually spends in one horizon, from the last 365 days."""
    return np.array([r["spend365"] * horizon / min(max(r["tenure"], horizon), 365) for r in rows])
