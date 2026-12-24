# Which method the page uses: rule written before the last cutoff is scored

Written: 2026-12-24 19:02:18 +0700. The rule was written after looking at the three (two) earlier cutoffs in eval/dev.json, and before the last cutoff was scored by any method.

## Question
Does a machine learning model pick the customers who are about to stop buying better than simple ways?

## Definitions, fixed now
- "Stops buying": no purchase in the next H days. H is the smallest of 30, 60, 90, 120, 180 that covers 75% of the gaps between purchase days in the first two thirds of the data. Both datasets give H = 90.
- Scored customers: at least one purchase in the 365 days before the cutoff.
- Last cutoff: the latest one with a full H days after it. Online Retail II: 2011-09-11. CDNOW: 1998-04-02.
- Features read only days before the cutoff. Training snapshots end their label window before the cutoff.
- Methods, simplest first: recency rule, RFM, BG/NBD, logistic regression, LightGBM (7 leaves, learning rate 0.02, 200 rounds; chosen on the earlier cutoffs).

## Rule
1. Take the mean PR-AUC of each method over the earlier cutoffs.
2. Keep the methods within 0.01 of the best.
3. Among them, take the lowest mean Brier score, because the page shows probabilities and money.

Result on eval/dev.json: Online Retail II -> BG/NBD. CDNOW -> logistic regression. LightGBM is picked on neither.
The page runs this same rule on the user's own file, over recency, RFM, BG/NBD and logistic regression. When the file is too short for a backtest it uses BG/NBD, which needs no labelled past.

## What the last cutoff reports
PR-AUC, Brier score, calibration error, past spend reached by K = 50, 100, 200, 500 calls; 95% intervals from 2000 resamples of customers; paired differences against the picked method. The picked method is not changed by these numbers. "Machine learning is better" is claimed only if the paired interval of a model against the recency rule and against BG/NBD is above zero.

## What it cannot say
Nothing here shows that a call keeps a customer.
