// Web model: user input -> features -> probabilities. Definitions match export_model.py.
// Works in the browser and in node (node check.mjs uses it for the parity check).

const N_FEAT = 46;

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
const std = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((v) => (v - m) ** 2))); };

function basic(f, inp) {
  const lvl = inp.level;
  f[4] = lvl - 3.5;
  f[27] = +(lvl <= 2.5); f[28] = +(lvl === 3.0); f[29] = +(lvl === 4.0); f[30] = +(lvl >= 4.5);
  f[7] = inp.male ? 1 : 0;
  f[10] = +(inp.prev === "up"); f[11] = +(inp.prev === "down"); f[12] = +(inp.prev === "none");
  const hasTR = inp.tr != null && !Number.isNaN(inp.tr);
  f[41] = hasTR ? inp.tr - lvl : -0.25; f[45] = hasTR ? 0 : 1;
  // District (6 PNW districts; all 0 if unknown)
  DISTRICTS.forEach((d, i) => { f[31 + i] = +(inp.district === d); });
  // League type: main type + plays more than one type. lt = "18" | "40" | "55"
  const lt = inp.lt || "18", multi = !!inp.multi;
  const main = multi ? 0.6 : 1, rest = multi ? 0.4 : 0;
  f[37] = lt === "18" ? main : rest; f[38] = lt === "40" ? main : lt === "18" ? rest : 0; f[39] = lt === "55" ? main : 0;
  f[40] = multi ? 1 : 0;
  if (inp.ltShares) [f[37], f[38], f[39], f[40]] = inp.ltShares;    // parity check passes the real shares
}

export const DISTRICTS = ["Northwest Washington", "Northern Oregon", "Southwest Washington", "Eastern Washington", "Southern Oregon", "Alaska"];

// Opponents and partners are unknown: each is treated as "league level - 0.25" (own level if no league level).
// So each singles or doubles match performance = league level - 0.25 ± 0.06 × net games.

// Detailed: matches = [{win, diff (winner's net games), singles, playoff, league}], in date order
export function matchFeatures(inp, K) {
  const f = new Array(N_FEAT).fill(NaN);
  basic(f, inp);
  const lvl = inp.level, mid = lvl - 0.25, rel = (v) => v - lvl;
  const ms = inp.matches, m = ms.length;
  let w = 0, g = 0, single = 0, po = 0, pog = 0, upSum = 0;
  const perf = [];
  for (const c of ms) {
    const sign = c.win ? 1 : -1, L = c.league || lvl;
    w += c.win ? 1 : 0; g += sign * c.diff; single += c.singles ? 1 : 0; upSum += L - lvl;
    if (c.playoff) { po += 1; pog += sign * c.diff; }
    perf.push(L - 0.25 + sign * K * Math.min(12, c.diff));
  }
  f[0] = w / m; f[1] = g / m; f[2] = Math.log(m); f[3] = upSum / m; f[5] = single / m;
  const rating = (perf.reduce((s, v) => s + v, 0) + mid) / (perf.length + 1);
  f[8] = rel(rating);
  const h = [clamp(lvl - 0.2, lvl - 0.48, lvl - 0.02)];
  for (let v of perf) {
    v = clamp(v, h[h.length - 1] - 0.3, h[h.length - 1] + 0.3);
    const tail = h.slice(-3);
    h.push((v + tail.reduce((s, x) => s + x, 0)) / (1 + tail.length));
  }
  const body = h.length > 1 ? h.slice(1) : h;
  f[13] = rel(h[h.length - 1]); f[14] = rel(h[0]); f[15] = rel(Math.max(...body)); f[16] = rel(Math.min(...body));
  const ps = perf.length ? perf : [mid];
  const srt = [...ps].sort((a, b) => a - b);
  f[17] = rel(mean(ps.slice(-3))); f[18] = rel(mean(srt.slice(-3))); f[19] = rel(mean(srt.slice(0, 3))); f[20] = std(ps);
  f[23] = Math.log1p(po); f[24] = po ? pog / po : 0;
  return { f, rating };
}

// Quick: groups = [{league, wins, losses, gamesWon, gamesLost}], one row per league level (season totals)
export function quickFeatures(inp, K) {
  const f = new Array(N_FEAT).fill(NaN);
  basic(f, inp);
  const lvl = inp.level, mid = lvl - 0.25;
  let m = 0, wins = 0, g = 0, perfSum = 0, upSum = 0;
  for (const r of inp.groups) {
    const n = r.wins + r.losses, gg = r.gamesWon - r.gamesLost, L = r.league || lvl;
    m += n; wins += r.wins; g += gg; perfSum += n * (L - 0.25) + K * gg; upSum += n * (L - lvl);
  }
  f[0] = wins / m; f[1] = g / m; f[2] = Math.log(m); f[3] = upSum / m;
  const rating = (perfSum + mid) / (m + 1);
  f[8] = rating - lvl;
  return { f, rating };
}

// Find the league level in a line, e.g. "Adult 18+ 3.5" or "55+ 7.0" (combined rating, halved to per player)
export function findLeague(line) {
  const m = line.match(/(?:^|[^\d.])([2-9]\.[05])(?![\d])/);
  if (!m) return null;
  let v = parseFloat(m[1]);
  if (v > 5.0) v /= 2;
  return v >= 2.0 && v <= 5.5 ? v : null;
}

function searchsorted(edges, x) {          // numpy.searchsorted(side="left"): number of edges smaller than x
  let lo = 0, hi = edges.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (edges[mid] < x) lo = mid + 1; else hi = mid; }
  return lo;
}

function gbmRaw(g, x) {
  const xb = x.map((v, j) => searchsorted(g.edges[j], v));
  let F = g.f0;
  for (const t of g.trees) {
    let n = t;
    while (Array.isArray(n)) n = xb[n[0]] <= n[1] ? n[2] : n[3];
    F += g.lr * n;
  }
  return F;
}

function lrRaw(m, x) {
  let z = m.w[0];
  for (let j = 0; j < x.length; j++) z += m.w[j + 1] * (x[j] - m.cm[j]) / m.cs[j];
  return z;
}

export function predictClass(cm, x) {
  const s = mean(cm.parts.map((p) => p.w * ((p.kind === "gbm" ? gbmRaw(p.model, x) : lrRaw(p.model, x)) - p.mu) / p.sd));
  return 1 / (1 + Math.exp(-(cm.platt[0] + cm.platt[1] * s)));
}

export function predict(model, name, f) {
  const m = model.models[name];
  // Many features are discrete and often land exactly on a split edge. Round to 9 decimals on both sides so 1e-16
  // float noise cannot take a different branch (export_model.py does the same).
  const x = m.cols.map((j) => Math.round(f[j] * 1e9) / 1e9);
  let up = predictClass(m.classes.up, x), down = predictClass(m.classes.down, x);
  const tot = up + down;
  if (tot > 0.98) { up /= tot / 0.98; down /= tot / 0.98; }     // the two classifiers are trained separately; rarely they sum to more than 1
  return { up, down, same: 1 - up - down };
}

// Parse pasted text (or text read from a screenshot): find the score on each line, then W/L, singles/doubles, playoff
const SET_RE = /(\d{1,2})\s*[-–:]\s*(\d{1,2})(?:\s*\(\d+\))?/g;
export function parseText(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\[(\d+)\s*[-–]\s*(\d+)\]/g, (_, a, b) => (+a > +b ? "1-0" : "0-1"));
    const sets = [];
    for (const m of line.matchAll(SET_RE)) {
      let a = +m[1], b = +m[2];
      if (sets.length === 2 && Math.max(a, b) >= 10 && Math.max(a, b) <= 20 && Math.abs(a - b) >= 2) { [a, b] = a > b ? [1, 0] : [0, 1]; }  // third-set match tiebreak
      if (a > 7 || b > 7 || a === b) continue;                                                // not a set score (date, level, etc.)
      sets.push([a, b]);
    }
    if (sets.length < 2 || sets.length > 3) continue;
    const firstSets = sets.filter(([a, b]) => a > b).length, secondSets = sets.length - firstSets;
    if (firstSets === secondSets) continue;
    const s = sets.reduce((t, [a, b]) => t + a - b, 0);
    const firstWon = firstSets > secondSets;
    const diff = firstWon ? s : -s;                                                           // winner's net games
    let win = null;
    if (/\b(W|Won|Win)\b/i.test(line)) win = true;
    else if (/\b(L|Lost|Loss)\b/i.test(line)) win = false;
    const guessed = win === null;
    if (guessed) win = firstWon;                                                              // no W/L: guess from "own games first"
    const singles = /\b(S\d|Singles)\b/i.test(line) && !/\b(D\d|Doubles)\b/i.test(line);
    const playoff = /(playoff|sectional|championship|national|district)/i.test(line);
    out.push({ win, diff, singles, playoff, guessed, league: findLeague(line), score: sets.map(([a, b]) => `${a}-${b}`).join(" ") });
  }
  return out;
}
