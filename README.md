# Customer Retention Planner

Drop a shop's order file (customer, date, amount) and get the customer groups in plain words, the list of customers worth calling this week with a reason for each, and the expected profit or loss of those calls. Everything is computed in the browser, so the file never leaves the machine. The page itself is in Vietnamese.

**Live demo:** https://tranlynhathao.github.io/Customer-Retention-Planner/

<p align="center"><img src="docs/diagrams/architecture.svg" width="830" alt="Offline, five methods are compared on earlier cutoffs of two public datasets, a selection rule is written, and the last cutoff is scored once. In the browser, the order file is read and checked, the shop's own past is replayed and the same rule picks one of four methods, which gives each customer's chance of stopping. That gives the call list, reasons, profit estimate and trial size. K-means gives the customer groups."></p>

## Results

**The question:** does a machine learning model pick the customers who are about to stop buying better than simple ways? "Stops buying" means no purchase in the next 90 days.

[The selection rule](cards/2026-12-24_selection_rule.md) was committed before the last cutoff was scored, and that cutoff was scored once ([eval/final.json](eval/final.json)). Brackets are 95% intervals (2,000 resamples of customers). PR-AUC: higher is better.

| Method | Gift shop, UK (4,302 customers, 49% stopped) | CD shop, US (9,499 customers, 70% stopped) |
| --- | --- | --- |
| Days since last purchase | 0.659 (0.636 to 0.682) | 0.836 (0.826 to 0.846) |
| RFM scores | 0.709 (0.687 to 0.729) | 0.837 (0.827 to 0.847) |
| BG/NBD (purchase rhythm formula) | 0.713 (0.690 to 0.735) | 0.845 (0.835 to 0.856) |
| Logistic regression | 0.722 (0.700 to 0.744) | 0.845 (0.835 to 0.855) |
| LightGBM | 0.730 (0.709 to 0.750) | 0.851 (0.841 to 0.860) |

- **Anything that uses purchase rhythm beats "days since last purchase" on the gift shop.** BG/NBD is 0.054 higher (0.040 to 0.067). On the CD shop the gap is small: logistic regression is 0.009 higher than the recency rule (0.003 to 0.016).
- **LightGBM ranks a little better.** On the gift shop it is 0.017 above BG/NBD (0.004 to 0.031).
- **That does not turn into better calls.** The call list orders customers by chance of stopping times usual spend. With 100 calls, LightGBM reaches 5,762 pounds less at-risk spend than BG/NBD (681 to 10,273 less). With 500 calls it reaches 7,067 more, with an interval that includes zero (3,979 less to 16,085 more).
- So the page uses the simple methods. It replays the shop's own past and applies the same rule to choose among recency, RFM, BG/NBD and logistic regression.

**What the call list really contains.** At the last cutoff of the gift shop, only 38 of the first 100 customers on the BG/NBD list stopped (28 to 47), fewer than the 49 of 100 average. The list is ordered by money, and big buyers mostly come back. It still reaches more at-risk spend than a list made by recency: 18,681 pounds more with 100 calls (2,997 to 31,756).

**Probabilities are rough.** The calibration error of BG/NBD at the last gift shop cutoff is 0.11. Fewer customers stopped in that autumn (49%) than at the three earlier cutoffs (62% to 70%).

Removing the 1% largest buyers, mostly resellers, leaves the order of the methods by PR-AUC unchanged.

### In the browser

Apple M1 shared with other jobs, headless Chromium, three runs ([eval/browser.json](eval/browser.json)): the sample (39,877 rows) is analysed in 0.8 to 3 s, and a file of 100,000 rows in 2 to 5 s. The page's results are compared with a Python version on the sample: same method, same call order, same groups, probabilities equal to within 0.0001 ([eval/parity.json](eval/parity.json)).

## Limits

- **Nothing here shows that a call keeps a customer.** The share of leavers a call keeps and the gross margin are inputs you type, not measurements. The page computes how many customers a call / no-call trial needs and splits the list at random for you.
- "At-risk spend reached" is what those who stopped used to spend. Reaching it is not saving it.
- Both datasets are old (1997–1998 and 2009–2011) and neither is Vietnamese. The page's own replay on your file matters more than these tables.
- The rule was written after looking at the earlier cutoffs, before the last one.
- BG/NBD is fitted with a small penalty that pulls its parameters towards zero. It was part of what was scored.
- A file shorter than about a year cannot be replayed; the page then says so and uses BG/NBD.
- Reads CSV, not Excel. Not tested on a real phone.

## Run it

```bash
python3 -m http.server 8823 -d web          # then open http://127.0.0.1:8823/
pip install -r requirements.txt
pytest -q tests && node --test tests/*.test.mjs
node tests/page.mjs                          # needs Playwright
```

Redo the study (the two raw files go in `work/raw/`, or in the `raw/` folder of `DATA_DIR`):

```bash
python scripts/prepare.py      # cleaning, row counts in eval/data.json
python scripts/dev.py          # earlier cutoffs only
python scripts/final.py        # refuses to run while eval/final.json exists
python scripts/study.py && python scripts/compare.py
```

## Data

| | Online Retail II | CDNOW |
| --- | --- | --- |
| Source | [UCI](https://archive.ics.uci.edu/dataset/502/online+retail+ii), `online_retail_II.xlsx` | [Bruce Hardie's site](https://www.brucehardie.com/datasets/), `CDNOW_master.zip` |
| Licence | CC BY 4.0 | No licence stated; used for measurement only, not redistributed |
| Rows read | 1,067,371 | 69,659 |
| Dropped | 235,287 without customer id; 22,523 repeated between the two sheets; 3,673 fees and postage; 60 zero | 80 zero |
| Kept | 805,828 (17,641 of them returns) from 5,875 customers | 69,579 from 23,502 customers |

The sample in the page (`web/data/mau-don-hang.csv`) is Online Retail II summed by customer and day. Chen, D. (2012). Online Retail II. UCI Machine Learning Repository. https://doi.org/10.24432/C5CG6D

The code is under [Apache-2.0](LICENSE). Data keep their own licences.
