// Écran Paramètres : consommation, arrêt des recherches, calendrier, mise à jour immédiate.
// Les réglages sont enregistrés dans le dépôt GitHub (docs/data/settings.json) via l'API GitHub,
// avec un jeton personnel gardé uniquement sur cet appareil.
import { DEFAULT_SETTINGS, normalizeSettings, runHours, searchHoursActive, isQuiet } from "./schedule-core.js";

const $ = (s) => document.querySelector(s);
const SETTINGS_PATH = "docs/data/settings.json";
const WORKFLOW = "update.yml";
const ls = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};

let current = normalizeSettings(DEFAULT_SETTINGS);
let sha = null;
let getData = () => null;

function guessRepo() {
  const host = location.hostname;
  if (!host.endsWith(".github.io")) return "";
  const owner = host.split(".")[0];
  const repo = location.pathname.split("/").filter(Boolean)[0] || host;
  return `${owner}/${repo}`;
}
const repo = () => ($("#ghRepo").value.trim() || ls.get("ghRepo", "") || guessRepo()).replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, "");
const token = () => $("#ghToken").value.trim() || ls.get("ghToken", "");

async function gh(path, opts = {}) {
  const res = await fetch(`https://api.github.com/repos/${repo()}${path}`, {
    ...opts,
    headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token()}`, "X-GitHub-Api-Version": "2022-11-28", ...(opts.headers ?? {}) },
  });
  if (!res.ok) {
    const msg = { 401: "jeton invalide ou expiré", 403: "le jeton n'a pas les droits nécessaires", 404: "dépôt introuvable (vérifie le nom et les droits du jeton)" }[res.status] ?? `erreur ${res.status}`;
    throw Object.assign(new Error(msg), { status: res.status });
  }
  return res.status === 204 ? null : res.json();
}

const b64encode = (str) => btoa(String.fromCharCode(...new TextEncoder().encode(str)));
const b64decode = (b64) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, "")), (c) => c.charCodeAt(0)));

async function loadSettings() {
  if (token() && repo()) {
    try {
      const f = await gh(`/contents/${SETTINGS_PATH}`);
      sha = f.sha;
      return normalizeSettings(JSON.parse(b64decode(f.content)));
    } catch (e) { /* on retombe sur la version publiée */ }
  }
  try {
    const r = await fetch(`data/settings.json?t=${Date.now()}`, { cache: "no-store" });
    return normalizeSettings(await r.json());
  } catch {
    return normalizeSettings(DEFAULT_SETTINGS);
  }
}

async function saveSettings(s, message) {
  if (!token() || !repo()) {
    $("#ghBox").open = true;
    throw new Error("connecte d'abord GitHub (en bas de cet écran)");
  }
  const body = (shaValue) => JSON.stringify({ message, content: b64encode(JSON.stringify(s, null, 2) + "\n"), sha: shaValue ?? undefined });
  try {
    const r = await gh(`/contents/${SETTINGS_PATH}`, { method: "PUT", body: body(sha) });
    sha = r.content.sha;
  } catch (e) {
    if (e.status !== 409 && e.status !== 422) throw e;
    const f = await gh(`/contents/${SETTINGS_PATH}`); // le fichier a changé entre-temps : on reprend sa version
    const r = await gh(`/contents/${SETTINGS_PATH}`, { method: "PUT", body: body(f.sha) });
    sha = r.content.sha;
  }
  current = s;
  ls.set("settingsCache", s);
}

// ---------- Formulaire ----------
const hourLabel = (h) => `${h} h`;

function fillHourSelect(sel) {
  sel.replaceChildren(...Array.from({ length: 24 }, (_, h) => new Option(hourLabel(h), h)));
}

function hourChips(box, selected, onChange) {
  box.replaceChildren();
  for (let h = 0; h < 24; h++) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "hour";
    b.textContent = h;
    b.setAttribute("aria-pressed", String(selected.includes(h)));
    b.setAttribute("aria-label", hourLabel(h));
    b.onclick = () => {
      b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true"));
      onChange();
    };
    box.append(b);
  }
}
const chipsValue = (box) => [...box.children].map((b, h) => (b.getAttribute("aria-pressed") === "true" ? h : null)).filter((h) => h !== null);

function readForm() {
  return normalizeSettings({
    autoUpdates: $("#autoUpdates").checked,
    autoSearch: current.autoSearch,
    everyHours: Number($("#everyHours").value),
    quietStart: Number($("#quietStart").value),
    quietEnd: Number($("#quietEnd").value),
    mandatoryHours: chipsValue($("#mandatoryHours")),
    searchHours: chipsValue($("#searchHours")),
    weeklyCapUsd: Number($("#weeklyCapUsd").value),
  });
}

function renderPreview() {
  const s = readForm();
  const run = runHours(s);
  const search = searchHoursActive(s);
  const box = $("#preview");
  box.replaceChildren();
  const title = document.createElement("p");
  title.className = "label";
  title.textContent = run.length ? `${run.length} mises à jour par jour :` : "Aucune mise à jour automatique.";
  const line = document.createElement("div");
  line.className = "timeline";
  for (let h = 0; h < 24; h++) {
    const c = document.createElement("span");
    c.className = `tick${run.includes(h) ? " on" : ""}${search.includes(h) ? " search" : ""}${isQuiet(h, s) ? " quiet" : ""}`;
    c.title = `${h} h${search.includes(h) ? " : mise à jour + recherche web" : run.includes(h) ? " : mise à jour" : ""}`;
    c.textContent = h;
    line.append(c);
  }
  const legend = document.createElement("p");
  legend.className = "hint";
  legend.textContent = "■ mise à jour   ■ + recherche web   ░ pause de nuit";
  box.append(title, line, legend);
}

function renderSearchButton() {
  const b = $("#toggleSearch");
  b.textContent = current.autoSearch ? "⏸ Arrêter les recherches automatiques" : "▶︎ Reprendre les recherches automatiques";
  b.classList.toggle("danger", current.autoSearch);
}

function fillForm(s) {
  $("#autoUpdates").checked = s.autoUpdates;
  $("#everyHours").value = String(s.everyHours);
  $("#quietStart").value = String(s.quietStart);
  $("#quietEnd").value = String(s.quietEnd);
  $("#weeklyCapUsd").value = String(s.weeklyCapUsd);
  hourChips($("#mandatoryHours"), s.mandatoryHours, renderPreview);
  hourChips($("#searchHours"), s.searchHours, renderPreview);
  renderSearchButton();
  renderPreview();
}

// ---------- Consommation ----------
function bar(ratio) {
  const wrap = document.createElement("div");
  wrap.className = "bar";
  const fill = document.createElement("span");
  fill.style.width = `${Math.min(100, Math.round(ratio * 100))}%`;
  if (ratio >= 1) fill.classList.add("full");
  else if (ratio >= 0.75) fill.classList.add("high");
  wrap.append(fill);
  return wrap;
}

function renderUsage() {
  const box = $("#usageBox");
  box.replaceChildren();
  const data = getData();
  const usage = data?.usage;
  const p = (text, cls = "") => { const e = document.createElement("p"); e.className = cls; e.textContent = text; return e; };
  if (!usage?.weeks || !Object.keys(usage.weeks).length) {
    box.append(p("Pas encore de données : elles apparaîtront après les premières mises à jour.", "hint"));
    return;
  }
  const cap = usage.capUsd ?? current.weeklyCapUsd;
  const weeks = Object.entries(usage.weeks).sort(([a], [b]) => b.localeCompare(a));
  const [thisWeekKey, thisWeek] = weeks[0];
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date());
  const t = usage.days?.[today];

  box.append(
    p(`Aujourd'hui : ${t ? `${t.runs} passages, ${t.calls} appels à Claude, repère ${t.costEquivUsd.toFixed(2)}` : "aucun passage pour l'instant"}`),
    p(`Cette semaine : ${thisWeek.runs} passages, ${thisWeek.calls} appels, ${thisWeek.searches} recherches web — repère ${thisWeek.costEquivUsd.toFixed(2)} / ${cap}`),
    bar(thisWeek.costEquivUsd / cap),
    p(thisWeek.costEquivUsd >= cap ? "Garde-fou atteint : la recherche web est en pause jusqu'à lundi. Les flux RSS continuent." : "Au-delà du garde-fou, la recherche web se met en pause jusqu'à la semaine suivante.", "hint")
  );

  // Historique + % notés par l'utilisateur pour comparer avec claude.ai
  const notes = ls.get("quotaNotes", {});
  const table = document.createElement("table");
  table.className = "usage-table";
  table.innerHTML = "<thead><tr><th>Semaine</th><th>Passages</th><th>Repère</th><th>% claude.ai</th></tr></thead>";
  const tb = document.createElement("tbody");
  for (const [wk, u] of weeks) {
    const tr = document.createElement("tr");
    for (const v of [wk.replace(/^\d{4}-/, ""), u.runs, u.costEquivUsd.toFixed(2), notes[wk] != null ? `${notes[wk]} %` : "—"]) {
      const td = document.createElement("td"); td.textContent = v; tr.append(td);
    }
    tb.append(tr);
  }
  table.append(tb);
  box.append(table);

  const noted = weeks.filter(([wk, u]) => notes[wk] > 0 && u.costEquivUsd > 0);
  if (noted.length) {
    const perPoint = noted.reduce((a, [wk, u]) => a + u.costEquivUsd / notes[wk], 0) / noted.length;
    box.append(p(`D'après tes relevés, la veille représente au plus ~${Math.round(thisWeek.costEquivUsd / perPoint)} % de ton quota cette semaine (le % de claude.ai inclut aussi tes conversations).`, "hint"));
  }
  const input = $("#quotaNote");
  input.value = notes[thisWeekKey] ?? "";
  input.onchange = () => {
    const n = ls.get("quotaNotes", {});
    if (input.value === "") delete n[thisWeekKey]; else n[thisWeekKey] = Number(input.value);
    ls.set("quotaNotes", n);
    renderUsage();
  };
}

// ---------- Actions ----------
function flash(el, text, ok = true) {
  el.textContent = text;
  el.className = `small ${ok ? "ok" : "err"}`;
}

async function onSave() {
  const msg = $("#saveMsg");
  flash(msg, "Enregistrement…");
  try {
    await saveSettings(readForm(), "Paramètres modifiés depuis l'appli");
    flash(msg, "✓ Enregistré. Pris en compte dès la prochaine mise à jour.");
  } catch (e) {
    flash(msg, `Échec : ${e.message}`, false);
  }
}

async function onToggleSearch() {
  const msg = $("#saveMsg");
  const next = normalizeSettings({ ...current, autoSearch: !current.autoSearch });
  try {
    await saveSettings(next, next.autoSearch ? "Recherches automatiques reprises" : "Recherches automatiques arrêtées");
    renderSearchButton();
    renderPreview();
    flash(msg, next.autoSearch ? "✓ Recherches automatiques reprises." : "✓ Recherches automatiques arrêtées.");
  } catch (e) {
    flash(msg, `Échec : ${e.message}`, false);
  }
}

async function onRunNow() {
  const msg = $("#ghMsg");
  const b = $("#runNow");
  b.disabled = true;
  try {
    if (!token() || !repo()) throw new Error("connecte d'abord GitHub (en bas de cet écran)");
    await gh(`/actions/workflows/${WORKFLOW}/dispatches`, {
      method: "POST",
      body: JSON.stringify({ ref: "main", inputs: { force_search: $("#runWithSearch").checked } }),
    });
    b.textContent = "✓ Mise à jour lancée";
    setTimeout(() => { b.textContent = "▶︎ Lancer une mise à jour maintenant"; b.disabled = false; }, 8000);
  } catch (e) {
    $("#ghBox").open = true;
    flash(msg, `Échec : ${e.message}`, false);
    b.disabled = false;
  }
}

async function onTest() {
  const msg = $("#ghMsg");
  ls.set("ghRepo", $("#ghRepo").value.trim());
  ls.set("ghToken", $("#ghToken").value.trim());
  flash(msg, "Vérification…");
  try {
    const r = await gh("");
    if (!r.permissions?.push) throw new Error("le jeton ne peut pas modifier ce dépôt");
    await gh(`/actions/workflows/${WORKFLOW}`);
    flash(msg, `✓ Connecté à ${r.full_name}.`);
    current = await loadSettings();
    fillForm(current);
  } catch (e) {
    flash(msg, `Échec : ${e.message}`, false);
  }
}

export function initSettings(dataGetter) {
  getData = dataGetter;
  fillHourSelect($("#quietStart"));
  fillHourSelect($("#quietEnd"));
  $("#ghRepo").value = ls.get("ghRepo", "") || guessRepo();
  $("#ghToken").value = ls.get("ghToken", "");
  for (const id of ["#autoUpdates", "#everyHours", "#quietStart", "#quietEnd"]) $(id).addEventListener("change", renderPreview);
  $("#saveSettings").onclick = onSave;
  $("#toggleSearch").onclick = onToggleSearch;
  $("#runNow").onclick = onRunNow;
  $("#ghTest").onclick = onTest;

  $("#openSettings").onclick = async () => {
    $("#saveMsg").textContent = "";
    current = normalizeSettings(ls.get("settingsCache", DEFAULT_SETTINGS));
    fillForm(current);
    renderUsage();
    $("#settings").showModal();
    current = await loadSettings();
    ls.set("settingsCache", current);
    fillForm(current);
  };
}
