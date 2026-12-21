"""
Train the web models and export them to model.json for the page.

The site does not know who the opponents and partners were, only each match's league level:
everyone else is treated as "league level - 0.25".
Four models (the page picks one based on what the user entered):
  quick      level, gender, last year's change + season matches won/lost, games won/lost
  quick_tr   quick + the user's own TennisRecord rating
  match      every match: W/L, singles/doubles, score, playoff (in date order)
  match_tr   match + the user's own TennisRecord rating

Feature definitions must match model.js. The export also writes checks.json: the raw inputs and Python
probabilities of 30 players from the training data, so `node check.mjs` can recompute them in JS and compare.
checks.json comes from real player records, so it is kept out of the public repository (.gitignore).

This script needs the training data and the main project code (usta_model.py, experiments/),
which are not in this repository. Run from the main project root: python3 web/export_model.py
"""
import json, math, os, sys, warnings
import numpy as np

warnings.filterwarnings("ignore")
sys.argv = sys.argv[:1]
sys.path.insert(0, os.getcwd()); sys.path.insert(0, os.path.join(os.getcwd(), "experiments"))
import usta_model as M
import user_input_only as U

BASIC = [4, 27, 28, 29, 30, 7, 10, 11, 12] + list(range(31, 41))   # + district, league type (two dropdowns, about +0.03 down AP)
MATCH = BASIC + [0, 1, 2, 3, 5, 8, 13, 15, 16, 17, 18, 19, 20, 23, 24]
MODELS = {
    "quick": BASIC + [0, 1, 2, 3, 8],
    "quick_tr": BASIC + [0, 1, 2, 3, 8, 41],
    "match": MATCH,
    "match_tr": MATCH + [41],
}
TRAIN = [2022, 2024, 2025, 2026]       # release model also uses 2026; test scores come from training on 2022/2024/2025 only
SEEDS = 2                              # 2 boosted-tree seeds in the page, half the file size


def export_gbm(g):
    def node(t):
        if not isinstance(t, tuple):
            return float(t)
        j, k, l, r = t
        return [int(j), int(k), node(l), node(r)]
    return dict(edges=[[float(e) for e in ed] for ed in g.edges], f0=g.f0, lr=g.lr, trees=[node(t) for t in g.trees])


def train_class(X, y, val):
    Xf, yf = X[~val], y[~val].astype(float)
    parts, raws = [], []
    for s in range(SEEDS):
        g = M.GBM(seed=s).fit(Xf, yf)
        ref = g.predict(Xf)
        parts.append(dict(kind="gbm", w=1.0, mu=float(ref.mean()), sd=float(ref.std() + 1e-9), model=export_gbm(g)))
        raws.append(g.predict)
    cm, cs = Xf.mean(0), Xf.std(0) + 1e-9
    Z = lambda A: np.hstack([np.ones((len(A), 1)), (A - cm) / cs])
    w = M.logistic(Z(Xf), yf)
    ref = Z(Xf) @ w
    parts.append(dict(kind="lr", w=2.0, mu=float(ref.mean()), sd=float(ref.std() + 1e-9),
                      model=dict(cm=cm.tolist(), cs=cs.tolist(), w=w.tolist())))
    raws.append(lambda A: Z(A) @ w)

    def score(A):
        return np.mean([p["w"] * (f(A) - p["mu"]) / p["sd"] for p, f in zip(parts, raws)], 0)
    a, b = M.logistic(np.c_[np.ones(val.sum()), score(X[val])], y[val].astype(float))
    prob = lambda A: 1 / (1 + np.exp(-(a + b * score(A))))
    return dict(parts=parts, platt=[float(a), float(b)]), prob


def raw_input(y, p, before, prev_before):
    """The raw input a real player would enter, used to check that JS and Python agree."""
    w0, w1 = M.window(y)
    ms = []
    for c in U.COURTS:
        if w0 <= c.date <= w1 and (p in c.A or p in c.B):
            win = p in c.A
            ms.append(dict(win=win, diff=c.diff, singles=len(c.A) == 1, playoff=c.match_type != "Local Match", league=c.league_level))
    lvl = before[p]; pl = prev_before.get(p)
    prev = "none" if pl is None else "up" if pl < lvl else "down" if pl > lvl else "same"
    tr = [v for dt, v in sorted(M.TR_SEQ.get(p, [])) if w0 <= dt <= w1]
    dc = M.DIST.get((y, p)) or M.DIST.get((y - 1, p)) or {}
    district = max(dc, key=dc.get) if dc else ""
    lm = M.LT_MATCHES.get((y, p), {}); lt = sum(lm.values()) or 1
    shares = [lm.get("1", 0) / lt, lm.get("2", 0) / lt, (lm.get("3", 0) + lm.get("4", 0)) / lt, float(sum(v > 0 for v in lm.values()) > 1)]
    return dict(level=lvl, male=M.GENDER.get(p, 0.0) == 1.0, prev=prev, tr=tr[-1] if tr else None, matches=ms,
                district=district, ltShares=shares)


def main():
    yds = {y: M.year_data(y) for y in TRAIN}
    D = {y: U.build(y, yds[y], 6) for y in TRAIN}
    for y in TRAIN:                                  # round to 9 decimals (same as model.js, avoids float noise at split edges)
        D[y] = (D[y][0], np.round(D[y][1], 9), D[y][2], D[y][3])
    Xall = np.vstack([D[y][1] for y in TRAIN]); lab = np.concatenate([D[y][2] for y in TRAIN])
    hasTR = Xall[:, 45] == 0
    val = np.random.RandomState(1).rand(len(lab)) < 0.25
    out = dict(K=M.K, models={})
    probs = {}
    for name, cols in MODELS.items():
        rows = hasTR if name.endswith("_tr") else np.ones(len(lab), bool)   # TR models train only on players with a TR rating
        X = Xall[rows][:, cols]
        m = dict(cols=cols, classes={})
        for cls, key in ((1, "up"), (-1, "down")):
            m["classes"][key], probs[(name, key)] = train_class(X, lab[rows] == cls, val[rows])
        out["models"][name] = m
        print(f"{name}: {rows.sum()} players", flush=True)

    # Check cases: 30 real 2026 players (only players with a performance value for every match)
    y = 2026; pop = D[y][0]; X26 = D[y][1]
    before = yds[y]["before"]; prev_before = M.levels(y - 1)[0]
    rng = np.random.RandomState(7); checks = []
    for i in rng.permutation(len(pop)):
        raw = raw_input(y, pop[i], before, prev_before)
        if len(raw["matches"]) != int(round(math.exp(X26[i, 2]))):
            continue
        exp = {}
        for name, cols in MODELS.items():
            if name.endswith("_tr") and raw["tr"] is None:
                continue
            exp[name] = {k: float(probs[(name, k)](X26[i:i + 1, cols])[0]) for k in ("up", "down")}
        checks.append(dict(input=raw, features=X26[i].tolist(), expect=exp))
        if len(checks) == 30:
            break
    path = os.path.join("web", "model.json")
    with open(path, "w") as fh:
        json.dump(out, fh, separators=(",", ":"))
    with open(os.path.join("web", "checks.json"), "w") as fh:      # private: not published
        json.dump(dict(checks=checks), fh, separators=(",", ":"))
    print(f"wrote {path}, {os.path.getsize(path) / 1e6:.1f} MB, and web/checks.json")


if __name__ == "__main__":
    main()
