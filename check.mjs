// Parity check: recompute features and probabilities in JS from the check cases in checks.json,
// and compare with the Python results. Run: node check.mjs
// checks.json is written by export_model.py and is NOT in this repository (it is derived from real
// player records), so this check only runs where the model is trained.
import { readFileSync, existsSync } from "node:fs";
import { matchFeatures, quickFeatures, predict } from "./model.js";

const model = JSON.parse(readFileSync(new URL("./model.json", import.meta.url)));
const checksUrl = new URL("./checks.json", import.meta.url);
if (!existsSync(checksUrl)) {
  console.log("checks.json not found. Run export_model.py in the training project to create it.");
  process.exit(0);
}
const { checks } = JSON.parse(readFileSync(checksUrl));
let worstF = 0, worstP = 0, n = 0;
for (const c of checks) {
  const inp = c.input;
  const { f } = matchFeatures(inp, model.K);
  for (const j of model.models.match_tr.cols) worstF = Math.max(worstF, Math.abs(f[j] - c.features[j]));
  const ms = inp.matches;
  // Quick mode: totals grouped by league level (only games won - games lost enters the model)
  const groups = {};
  for (const m of ms) {
    const k = m.league || inp.level, gr = (groups[k] ||= { league: k, wins: 0, losses: 0, gamesWon: 0, gamesLost: 0 });
    gr[m.win ? "wins" : "losses"] += 1;
    const d = (m.win ? 1 : -1) * m.diff;
    if (d > 0) gr.gamesWon += d; else gr.gamesLost -= d;
  }
  const q = quickFeatures({ ...inp, groups: Object.values(groups) }, model.K).f;
  for (const [name, exp] of Object.entries(c.expect)) {
    const p = predict(model, name, name.startsWith("quick") ? q : f);
    for (const k of ["up", "down"]) worstP = Math.max(worstP, Math.abs(p[k] - exp[k]));
    n++;
  }
}
console.log(`${checks.length} players, ${n} predictions`);
console.log(`max feature diff ${worstF.toExponential(2)}, max probability diff ${worstP.toExponential(2)}`);
console.log(worstP < 1e-3 ? "match ✅" : "MISMATCH ❌");
