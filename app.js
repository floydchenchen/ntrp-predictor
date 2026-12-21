import { matchFeatures, quickFeatures, predict, parseText } from "./model.js";

const $ = (id) => document.getElementById(id);
const pct = (p) => (p < 0.005 ? "<1%" : p > 0.995 ? ">99%" : `${Math.round(p * 100)}%`);
const LEVELS = [2.5, 3.0, 3.5, 4.0, 4.5, 5.0];
let MODEL = null;
let mode = "quick";
let rows = [];      // detailed: {win, diff, singles, playoff, guessed, league, score, manual}
let groups = [];    // quick: {league, wins, losses, gw, gl}

// Measured accuracy (2026 year end, trained on 2022/2024/2025 only; average precision, 1 = perfect).
const ACC = {
  quick: "up 0.70, down 0.49", quick_tr: "up 0.77, down 0.64",
  match: "up 0.73, down 0.50", match_tr: "up 0.78, down 0.65",
};

const level = () => parseFloat($("level").value);
const levelSelect = (v, cls) => `<select class="${cls}">${LEVELS.map((l) =>
  `<option value="${l}" ${l === v ? "selected" : ""}>${l.toFixed(1)}</option>`).join("")}</select>`;

// ---------- small controls ----------
function seg(id) {
  const el = $(id);
  el.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    e.preventDefault();
    el.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    update();
  });
  return () => el.querySelector("button.on").dataset.v;
}
const gender = seg("gender"), prev = seg("prev");

document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => {
  mode = b.dataset.mode;
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x === b));
  $("quickPane").hidden = mode !== "quick"; $("matchPane").hidden = mode !== "match";
  update();
}));

["tr", "district", "lt", "multi"].forEach((id) => $(id).addEventListener("input", update));
$("level").addEventListener("input", () => {       // own level changed: league levels the user has not edited follow it
  groups.forEach((g) => { if (!g.touched) g.league = level(); });
  rows.forEach((r) => { if (!r.leagueTouched && !r.leagueParsed) r.league = level(); });
  renderGroups(); renderRows(); update();
});

// ---------- quick: season totals, one row per league level ----------
function renderGroups() {
  const tb = document.querySelector("#groupTable tbody");
  tb.innerHTML = "";
  groups.forEach((g, i) => {
    const tr = document.createElement("tr");
    const num = (k, ph) => `<input type="number" min="0" data-k="${k}" value="${g[k] ?? ""}" placeholder="${ph}">`;
    tr.innerHTML = `<td>${levelSelect(g.league, "lg")}</td><td>${num("wins", "7")}</td><td>${num("losses", "3")}</td>
      <td>${num("gw", "112")}</td><td>${num("gl", "95")}</td>
      <td>${groups.length > 1 ? '<button class="btn" title="Remove">×</button>' : ""}</td>`;
    tr.querySelector(".lg").addEventListener("change", (e) => { g.league = parseFloat(e.target.value); g.touched = true; update(); });
    tr.querySelectorAll("input").forEach((inp) => inp.addEventListener("input", () => {
      const v = parseInt(inp.value, 10); g[inp.dataset.k] = Number.isFinite(v) ? v : null; update();
    }));
    tr.querySelector("button")?.addEventListener("click", () => { groups.splice(i, 1); renderGroups(); update(); });
    tb.appendChild(tr);
  });
}
$("addGroup").addEventListener("click", () => {
  groups.push({ league: Math.min(level() + 0.5, 5.0), wins: null, losses: null, gw: null, gl: null, touched: true });
  renderGroups(); update();
});

// ---------- detailed: paste, screenshot, manual ----------
function setRowsFromText() {
  rows = parseText($("paste").value).map((r) => ({ ...r, leagueParsed: r.league != null, league: r.league ?? level() }));
  renderRows(); update();
}
$("paste").addEventListener("input", setRowsFromText);
$("addRow").addEventListener("click", () => {
  rows.push({ win: true, diff: 0, singles: false, playoff: false, guessed: false, score: "", manual: true, league: level() });
  renderRows(); update();
  const inputs = document.querySelectorAll("#matchTable .score"); inputs[inputs.length - 1]?.focus();
});

function scoreToDiff(text, win) {   // manual entry: own games first -> winner's net games
  const sets = [...text.matchAll(/(\d{1,2})\s*[-–:]\s*(\d{1,2})/g)].map((m) => [+m[1], +m[2]]);
  if (!sets.length) return null;
  const s = sets.reduce((t, [a, b]) => t + (Math.max(a, b) >= 10 ? Math.sign(a - b) : a - b), 0);   // match tiebreak counts as 1 game
  return win ? s : -s;
}

function renderRows() {
  const tb = document.querySelector("#matchTable tbody");
  $("matchTable").hidden = rows.length === 0;
  $("guessWarn").hidden = !rows.some((r) => r.guessed);
  tb.innerHTML = "";
  rows.forEach((r, i) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td>${i + 1}</td>
      <td><span class="seg"><button class="${r.win ? "on" : ""}" data-a="win">W</button><button class="${r.win ? "" : "on"}" data-a="lose">L</button></span>${r.guessed ? ' <span class="warn">?</span>' : ""}</td>
      <td><span class="seg"><button class="${r.singles ? "" : "on"}" data-a="dbl">D</button><button class="${r.singles ? "on" : ""}" data-a="sgl">S</button></span></td>
      <td><input class="score" value="${r.score}" placeholder="6-3 6-4"></td>
      <td>${levelSelect(r.league, "lg")}</td>
      <td><input type="checkbox" ${r.playoff ? "checked" : ""}></td>
      <td><button class="btn" data-a="del" title="Remove">×</button></td>`;
    tr.addEventListener("click", (e) => {
      const a = e.target.closest("button")?.dataset.a; if (!a) return;
      if (a === "win" || a === "lose") {
        r.win = a === "win"; r.guessed = false;
        if (r.manual) { const d = scoreToDiff(r.score, r.win); if (d != null) r.diff = d; }
      }
      if (a === "dbl") r.singles = false;
      if (a === "sgl") r.singles = true;
      if (a === "del") rows.splice(i, 1);
      renderRows(); update();
    });
    tr.querySelector(".score").addEventListener("change", (e) => {
      r.score = e.target.value; r.manual = true;
      const d = scoreToDiff(r.score, r.win); if (d != null) r.diff = d;
      update();
    });
    tr.querySelector(".lg").addEventListener("change", (e) => { r.league = parseFloat(e.target.value); r.leagueTouched = true; update(); });
    tr.querySelector("input[type=checkbox]").addEventListener("change", (e) => { r.playoff = e.target.checked; update(); });
    tb.appendChild(tr);
  });
}

// Screenshot: read the text in the browser with tesseract.js (first use downloads about 10 MB), then parse it as pasted text
$("shot").addEventListener("change", async (e) => {
  const file = e.target.files[0]; if (!file) return;
  const st = $("ocrStatus");
  try {
    if (!window.Tesseract) {
      st.textContent = "Loading text reader…";
      await new Promise((ok, bad) => {
        const s = document.createElement("script");
        s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
        s.onload = ok; s.onerror = () => bad(new Error("Could not load the text reader"));
        document.head.appendChild(s);
      });
    }
    st.textContent = "Reading…";
    const { data } = await window.Tesseract.recognize(file, "eng", {
      logger: (m) => { if (m.status === "recognizing text") st.textContent = `Reading… ${Math.round(m.progress * 100)}%`; },
    });
    const n = parseText(data.text).length;
    $("paste").value = ($("paste").value ? $("paste").value + "\n" : "") + data.text.trim();
    setRowsFromText();
    st.textContent = `Found ${n} matches. Please check the table.`;
  } catch (err) {
    st.textContent = `${err.message}. You can copy and paste the text instead.`;
  }
  e.target.value = "";
});

// ---------- compute ----------
function baseInput() {
  const tr = parseFloat($("tr").value);
  return { level: level(), male: gender() === "m", prev: prev(), tr: Number.isFinite(tr) ? tr : null,
           district: $("district").value, lt: $("lt").value, multi: $("multi").checked };
}

function compute(extra) {          // extra = {n, g}: simulate n more doubles matches at own level, net g games each
  const inp = baseInput();
  const name = mode + (inp.tr != null ? "_tr" : "");
  let feat, m;
  if (mode === "quick") {
    const gs = groups.filter((g) => [g.wins, g.losses, g.gw, g.gl].every(Number.isFinite))
      .map((g) => ({ league: g.league, wins: g.wins, losses: g.losses, gamesWon: g.gw, gamesLost: g.gl }));
    m = gs.reduce((s, g) => s + g.wins + g.losses, 0);
    if (m < 1) return null;
    if (extra) gs.push({ league: inp.level, wins: extra.g >= 0 ? extra.n : 0, losses: extra.g >= 0 ? 0 : extra.n,
                         gamesWon: extra.n * Math.max(extra.g, 0), gamesLost: extra.n * Math.max(-extra.g, 0) });
    feat = quickFeatures({ ...inp, groups: gs }, MODEL.K);
  } else {
    const ms = rows.map((r) => ({ win: r.win, diff: r.diff, singles: r.singles, playoff: r.playoff, league: r.league }));
    m = ms.length;
    if (m < 1) return null;
    if (extra) for (let i = 0; i < extra.n; i++) ms.push({ win: extra.g >= 0, diff: Math.abs(extra.g), singles: false, playoff: false, league: inp.level });
    feat = matchFeatures({ ...inp, matches: ms }, MODEL.K);
  }
  return { ...predict(MODEL, name, feat.f), rating: feat.rating, name, level: inp.level, m };
}

function update() {
  if (!MODEL) return;
  const r = compute();
  const box = $("result");
  if (!r) { box.innerHTML = `<p class="empty">Fill in the information above and your result shows here.</p>`; return; }
  const gap = r.rating - r.level;
  const focusDown = r.down > r.up;
  const Gs = focusDown ? [-6, -3, 0, 3] : [0, 3, 6, 9];
  const grid = [1, 3, 5].map((n) => `<tr><th>${n} more match${n > 1 ? "es" : ""}</th>${Gs.map((g) => {
    const s = compute({ n, g }); return `<td>${pct(focusDown ? s.down : s.up)}</td>`;
  }).join("")}</tr>`).join("");
  box.innerHTML = `
    <div class="big">
      <div class="stat"><div class="k">Chance to move up</div><div class="v" style="color:var(--up)">${pct(r.up)}</div><div class="d">to ${(r.level + 0.5).toFixed(1)}</div></div>
      <div class="stat"><div class="k">Chance to move down</div><div class="v" style="color:var(--down)">${pct(r.down)}</div><div class="d">to ${(r.level - 0.5).toFixed(1)}</div></div>
      <div class="stat"><div class="k">Estimated dynamic rating</div><div class="v">${r.rating.toFixed(2)}</div><div class="d">${gap >= 0 ? "+" : ""}${gap.toFixed(2)} from the top of your level</div></div>
    </div>
    <div class="bar"><div style="width:${r.down * 100}%;background:var(--down)"></div><div style="width:${r.same * 100}%;background:var(--same)"></div><div style="width:${r.up * 100}%;background:var(--up)"></div></div>
    <div class="legend"><span><i style="background:var(--down)"></i>Down ${pct(r.down)}</span><span><i style="background:var(--same)"></i>Same ${pct(r.same)}</span><span><i style="background:var(--up)"></i>Up ${pct(r.up)}</span></div>
    ${r.m <= 5 ? `<p class="warn">Only ${r.m} match${r.m > 1 ? "es" : ""}. With this little information, the probability is not stable.</p>` : ""}
    ${Math.abs(gap) <= 0.05 ? `<p class="hint">You are right at the line. This is the hardest case to predict, so a probability near 50% is normal.</p>` : ""}
    <h2 style="margin-top:18px">What if you play more doubles at your level? Your chance to move ${focusDown ? "down" : "up"} becomes</h2>
    <table class="grid"><thead><tr><th></th>${Gs.map((g) => `<th>${g > 0 ? "Win by " + g : g < 0 ? "Lose by " + -g : "Even"} games each</th>`).join("")}</tr></thead><tbody>${grid}</tbody></table>
    <p class="hint">Model: ${r.name.startsWith("quick") ? "Quick" : "Detailed"}${r.name.endsWith("_tr") ? " + TR rating" : ""}. Measured ranking quality on 10,000+ players at the 2026 year end (1 = perfect): ${ACC[r.name]}. TennisRecord's own year-end estimate: up 0.70, down 0.51. ${r.name.endsWith("_tr") ? "" : "Adding your TR rating makes it much more accurate."}</p>`;
}

groups = [{ league: level(), wins: null, losses: null, gw: null, gl: null }];
renderGroups();
fetch("model.json").then((r) => r.json()).then((m) => { MODEL = m; update(); });
