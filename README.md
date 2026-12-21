# NTRP Year-End Bump Predictor

A static web page. Enter your own results for this season, and it estimates your chance to move up or down at the USTA NTRP year end, plus an estimated dynamic rating. Everything runs in the browser. No data is uploaded, and no USTA login is needed.

This is not an official USTA result.

## Use it

Run a local server:

```bash
python3 -m http.server 8790
```

Then open http://localhost:8790 .

There are two input modes:

| Mode | What you enter | Up AP | Down AP |
|---|---|---|---|
| Quick | One row per league level: matches won, matches lost, games won, games lost | 0.70 | 0.49 |
| Quick + TennisRecord rating | One more number | 0.77 | 0.64 |
| Detailed (beta) | Paste or screenshot each match score | 0.73 | 0.50 |
| Detailed + TennisRecord rating | One more number | 0.78 | 0.65 |
| Reference: TennisRecord's own year-end estimate | | 0.70 | 0.51 |

AP = average precision (1 = perfect ranking). It was measured on about 10,000 players at the 2026 Pacific Northwest (PNW) year end. The model did not see these players during training.

## How a prediction is made

1. **Estimated rating (a fixed formula, not learned).** The page does not know who your opponents and partners were. It treats each of them as "league level − 0.25" for that match. Each net game adds about 0.06:
   `match performance = league level − 0.25 ± 0.06 × net games`.
   Your season rating is the average of your match performances plus one extra "average" match, so a few matches cannot move it too far.
   Example: 3.5 level, 11–2 in a 3.5 league, 150–96 in games → (13 × 3.25 + 0.06 × 54 + 3.25) / 14 = **3.48**.
2. **Features.** The page turns your input into up to 35 numbers: win rate, average net games, number of matches, how far above your level you played, estimated rating minus level, level, gender, last year's change, district, league type, and (detailed mode) a match-by-match rating replay, best/worst 3 matches and playoff results.
3. **Model.** Two gradient-boosted tree models and one logistic regression each give a score. The scores are standardized, averaged with weights 1 : 1 : 2, and turned into a probability by Platt scaling. Up and down are two separate models.

## How the model was trained

| Step | What was done |
|---|---|
| Data | Public USTA adult league match results from the Pacific Northwest section, 2021–2026 (about 140,000 match lines, 45,000 player-seasons). Mixed doubles is not included. |
| Labels | For each player-season: did the player's level go up, go down, or stay the same at year end. |
| Inputs | Only what a user can enter on this page. Opponents and partners are replaced by "league level − 0.25", exactly as the page does, so training and use see the same kind of input. |
| Trees | Gradient boosting, written in NumPy. Each feature is cut into at most about 31 bins. 600 trees per model, 4 levels deep, learning rate 0.03. Each new tree fits what the earlier trees still get wrong. Two models with different random seeds. |
| Logistic regression | One weight per standardized feature, fitted by minimizing log loss. |
| Calibration | 25% of player-seasons were held out. The Platt parameters were fitted on them, so that "30%" means about 30% of such players really moved. |
| Testing | Trained on the 2022, 2024 and 2025 year ends, tested on the 2026 year end (the accuracy table above). The published model is then retrained on all four years. |
| Parity | The Python training code and `model.js` compute the same features. On 30 check cases, the largest probability difference is below 1e-15. |

## Privacy

- **Your data stays in your browser.** The page has no server and sends nothing you type. Screenshots are read in the browser by tesseract.js. The only network requests are `model.json` and, if you use screenshots, the tesseract.js script and its English language data from the jsDelivr CDN.
- **No player data is in this repository.** There are no names, player IDs, team names, match records or ratings of real people. The training data and the code that collected it are not published.
- **`model.json` holds only learned parameters:** tree split points, leaf values, regression weights and calibration constants. Each one is a statistic over thousands of player-seasons, so no single player's matches can be read back from it.
- **Check cases are private.** The parity check uses 30 player-seasons from the training data. They have no names, but they are real records, so `export_model.py` writes them to `checks.json`, which is in `.gitignore` and never committed.

## Acknowledgments and origin

This project grew out of a Xiaohongshu post by **HuggingFish**, "AI 还没有破解 USTA 网球评级算法" (AI has not cracked the USTA rating algorithm yet). The post downloaded the 2026 year-end predictions of three sites for Washington 3.5 women, compared them with the official USTA results, and found that no site got both precision and recall right. After that post, HuggingFish and Floyd Chen talked about trying to work out the algorithm together from the public match data. Floyd started first and built this first version. It is meant to be a shared, open project, and more work on it together is welcome.

**The same benchmark, with this model added.** HuggingFish's numbers for the three sites, next to this model's numbers on a similar set (2026 year end, computer-rated Northwest Washington 3.5 women). "Right" = of the players a site called to move up, how many did. "Caught" = of the players who really moved up, how many the site called.

| Who | Called up | Right | Caught |
|---|---|---|---|
| TrackMyRating | 19 | 18 (95%) | 18 of 35 (49%) |
| TennisBump | 34 | 26 (76%) | 25 of 35 (71%) |
| TennisRecord dynamic rating | 75 | 31 (41%) | 31 of 35 (89%) |
| This model, Quick (4 numbers) | 24 | 19 (79%) | 19 of 36 (53%) |
| This model, Quick + TR rating | 35 | 25 (71%) | 25 of 36 (69%) |

Read this with care:
- The three sites' rows are from HuggingFish's post (905 players, 35 moved up). This model's rows are on 761 players with at least 3 matches in the data used here (36 moved up). The sets are close but not the same. As a check, the TennisRecord dynamic-rating rule gives 32 right of 77 called, 32 of 36 caught (42% / 89%) on this set, close to the post's 41% / 89%.
- The numbers are small: one player more or less changes a row by about 3%.
- This model was trained on the 2022, 2024 and 2025 year ends only, so it did not see these 2026 results.
- "Called up" for this model means a predicted chance of 50% or more. Moving that cutoff trades "right" against "caught".

## Files

| File | Purpose |
|---|---|
| `index.html`, `app.js` | The page |
| `model.js` | Feature calculation and prediction (shared by the browser and node) |
| `model.json` | Trained model parameters only |
| `check.mjs` | `node check.mjs` checks that JS and Python give the same probabilities (needs the private `checks.json`) |
| `export_model.py` | Trains and exports `model.json`. It needs the training data and the main project code, which are not in this repository |

## Limits

- Tested only in PNW.
- Players right at the line (within ±0.05) and players with only 3–5 matches are the hardest to predict.
- USTA adjusts its rules each year.
- Detailed mode (paste and screenshot reading) is not yet fully tested with real USTA or TennisRecord pages.
