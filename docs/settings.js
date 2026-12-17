// Panneau Paramètres + accès à GitHub.
// Les réglages sont enregistrés dans le dépôt GitHub (docs/data/settings.json) via l'API GitHub,
// avec un jeton personnel gardé uniquement sur cet appareil. Le même accès sert à modifier
// config/sources.json (onglet Sources) et à lancer une mise à jour.
import { DEFAULT_SETTINGS, normalizeSettings, runHours, searchHoursActive, isQuiet } from "./schedule-core.js?v=8";

const $ = (id) => document.getElementById(id);
const SETTINGS_PATH = "docs/data/settings.json";
const WORKFLOW = "update.yml";
export const ls = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};

// ---------- GitHub ----------
function guessRepo() {
  const host = location.hostname;
  if (!host.endsWith(".github.io")) return "Schintzzo/2ksgo-225mx-op4ef-eig37";
  const owner = host.split(".")[0];
  const repo = location.pathname.split("/").filter(Boolean)[0] || host;
  return `${owner}/${repo}`;
}
export const repo = () => (ls.get("ghRepo", "") || guessRepo()).replace(/^https?:\/\/github\.com\//, "").replace(/\/$/, "");
export const token = () => ls.get("ghToken", "");
export const connected = () => !!(token() && repo());

export async function gh(path, opts = {}) {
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

/** Lit un fichier JSON du dépôt : { json, sha }. */
export async function readJson(path) {
  const f = await gh(`/contents/${path}`);
  return { json: JSON.parse(b64decode(f.content)), sha: f.sha };
}

/** Modifie un fichier JSON du dépôt : change(json) renvoie le nouveau contenu. Relit le fichier en cas de conflit. */
export async function updateJson(path, change, message) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let json = null, sha;
    try { ({ json, sha } = await readJson(path)); } catch (e) { if (e.status !== 404) throw e; } // fichier pas encore créé
    const next = change(json);
    try {
      await gh(`/contents/${path}`, { method: "PUT", body: JSON.stringify({ message, content: b64encode(JSON.stringify(next, null, 2) + "\n"), sha }) });
      return next;
    } catch (e) {
      if (attempt || (e.status !== 409 && e.status !== 422)) throw e;
    }
  }
}

export const needGitHub = () => Object.assign(new Error("connecte d'abord GitHub (⚙︎ Paramètres → Connexion GitHub)"), { needGh: true });

// ---------- Réglages ----------
// Dans le fichier, « pas de pause de nuit » = même heure de début et de fin.
let S = toForm(DEFAULT_SETTINGS);
function toForm(raw) {
  const s = normalizeSettings(raw);
  const quietOn = s.quietStart !== s.quietEnd;
  return { ...s, quietOn, quietStart: quietOn ? s.quietStart : 1, quietEnd: quietOn ? s.quietEnd : 8 };
}
function fromForm(f) {
  const { quietOn, ...s } = f;
  return normalizeSettings({ ...s, quietEnd: quietOn ? s.quietEnd : s.quietStart });
}
export const currentSettings = () => fromForm(S);

export async function loadSettings() {
  if (connected()) {
    try { return toForm((await readJson(SETTINGS_PATH)).json); } catch { /* on retombe sur la version publiée */ }
  }
  try {
    const r = await fetch(`data/settings.json?t=${Date.now()}`, { cache: "no-store" });
    return toForm(await r.json());
  } catch {
    return toForm(ls.get("settingsCache", DEFAULT_SETTINGS));
  }
}

const EVERY = [1, 2, 3, 4, 6, 8, 12, 24];
const hl = (a) => (a.length ? a.map((h) => `${h} h`).join(", ") : "Aucune");

function hourGrid(box, key) {
  box.replaceChildren(...Array.from({ length: 24 }, (_, h) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "hour"; b.textContent = h; b.title = `${h} h`;
    b.setAttribute("aria-pressed", S[key].includes(h));
    b.onclick = () => {
      S[key] = S[key].includes(h) ? S[key].filter((x) => x !== h) : [...S[key], h].sort((a, b) => a - b);
      b.setAttribute("aria-pressed", S[key].includes(h));
      preview();
    };
    return b;
  }));
}

function preview() {
  const s = fromForm(S), run = runHours(s), search = searchHoursActive(s);
  $("sTl").replaceChildren(...Array.from({ length: 24 }, (_, h) => {
    const c = document.createElement("span");
    const q = isQuiet(h, s);
    c.className = search.includes(h) ? "search" : run.includes(h) ? "on" : q ? "quiet" : "";
    c.title = `${h} h${search.includes(h) ? " : mise à jour + recherche web" : run.includes(h) ? " : mise à jour" : q ? " : pause de nuit" : ""}`;
    return c;
  }));
  $("sCount").textContent = run.length ? `${run.length} mises à jour par jour, dont ${search.length} avec recherche web` : "Aucune mise à jour automatique";
  document.querySelectorAll("#sheet [data-dep]").forEach((el) => el.classList.toggle("dis", !$(el.dataset.dep).checked));
  $("sumAuto").textContent = S.autoUpdates ? $("sEvery").selectedOptions[0]?.text ?? "" : "Désactivées";
  $("sumMand").textContent = hl(S.mandatoryHours);
  $("sumQuiet").textContent = S.quietOn ? `De ${S.quietStart} h à ${S.quietEnd} h` : "Désactivée";
  $("sumSearch").textContent = S.autoSearch ? hl(S.searchHours) : "Désactivée";
}

function fillSettings() {
  $("sAuto").checked = S.autoUpdates; $("sEvery").value = S.everyHours;
  $("sQuiet").checked = S.quietOn; $("sQs").value = S.quietStart; $("sQe").value = S.quietEnd;
  $("sSearch").checked = S.autoSearch; $("sCap").value = S.weeklyCapUsd;
  hourGrid($("sMandatory"), "mandatoryHours"); hourGrid($("sSearchH"), "searchHours");
  preview();
}

function renderGh() {
  $("ghRepo").value = repo();
  $("ghToken").value = token();
  $("sumGh").textContent = connected() ? `Connecté à ${repo()}` : "Non connecté";
}

// ---------- Consommation ----------
function renderUsage(data) {
  const box = $("usageBox");
  box.replaceChildren();
  const p = (text, cls = "") => { const e = document.createElement("p"); e.className = cls; e.textContent = text; return e; };
  const usage = data?.usage;
  if (!usage?.weeks || !Object.keys(usage.weeks).length) {
    $("sumUse").textContent = "Pas encore de données";
    box.append(p("Les chiffres apparaîtront après les premières mises à jour.", "hint"));
    return;
  }
  const cap = usage.capUsd ?? S.weeklyCapUsd;
  const weeks = Object.entries(usage.weeks).sort(([a], [b]) => b.localeCompare(a));
  const [thisWeekKey, w] = weeks[0];
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date());
  const t = usage.days?.[today];
  $("sumUse").textContent = `Cette semaine : ${Math.round((w.costEquivUsd / cap) * 100)} % du garde-fou`;
  const bar = document.createElement("div"); bar.className = "bar";
  const fill = document.createElement("span"); const ratio = w.costEquivUsd / cap;
  fill.style.width = `${Math.min(100, Math.round(ratio * 100))}%`;
  if (ratio >= 1) fill.className = "full"; else if (ratio >= 0.75) fill.className = "high";
  bar.append(fill);
  box.append(
    p(`Aujourd'hui : ${t ? `${t.runs} passages, ${t.calls} appels à Claude, repère ${t.costEquivUsd.toFixed(2)}` : "aucun passage pour l'instant"}`),
    p(`Cette semaine : ${w.runs} passages, ${w.calls} appels, ${w.searches} recherches web, repère ${w.costEquivUsd.toFixed(2)} / ${cap}`),
    bar,
    p(ratio >= 1 ? "Garde-fou atteint : la recherche web est en pause jusqu'à lundi. Les flux RSS continuent." : "Au-delà du garde-fou, la recherche web se met en pause jusqu'à la semaine suivante.", "hint"),
  );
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
    box.append(p(`D'après tes relevés, la veille représente au plus ~${Math.round(w.costEquivUsd / perPoint)} % de ton quota cette semaine (le % de claude.ai inclut aussi tes conversations).`, "hint"));
  }
  const input = $("quotaNote");
  input.value = notes[thisWeekKey] ?? "";
  input.onchange = () => {
    const n = ls.get("quotaNotes", {});
    if (input.value === "") delete n[thisWeekKey]; else n[thisWeekKey] = Number(input.value);
    ls.set("quotaNotes", n);
    renderUsage(data);
  };
}

// ---------- Mise en place ----------
export function initSettings({ getData, toast, onSaved }) {
  const openGh = () => {
    document.querySelectorAll("#sheet .set.open").forEach((x) => x.classList.remove("open"));
    $("ghSet").classList.add("open");
    $("ghSet").scrollIntoView({ block: "nearest" });
  };
  $("sEvery").replaceChildren(...EVERY.map((h) => new Option(h === 1 ? "Toutes les heures" : h === 24 ? "Une fois par jour" : `Toutes les ${h} h`, h)));
  ["sQs", "sQe"].forEach((id) => $(id).replaceChildren(...Array.from({ length: 24 }, (_, h) => new Option(`${h} h`, h))));

  document.querySelectorAll("#sheet .set-t").forEach((b) => (b.onclick = () => {
    const set = b.closest(".set"), open = !set.classList.contains("open");
    document.querySelectorAll("#sheet .set.open").forEach((x) => x.classList.remove("open"));
    set.classList.toggle("open", open);
  }));
  $("sAuto").onchange = (e) => { S.autoUpdates = e.target.checked; preview(); };
  $("sSearch").onchange = (e) => { S.autoSearch = e.target.checked; preview(); };
  $("sQuiet").onchange = (e) => { S.quietOn = e.target.checked; preview(); };
  $("sEvery").onchange = (e) => { S.everyHours = +e.target.value; preview(); };
  $("sQs").onchange = (e) => { S.quietStart = +e.target.value; preview(); };
  $("sQe").onchange = (e) => { S.quietEnd = +e.target.value; preview(); };
  $("sCap").onchange = (e) => { S.weeklyCapUsd = Math.max(1, +e.target.value || DEFAULT_SETTINGS.weeklyCapUsd); };

  $("openSettings").onclick = async () => {
    S = toForm(ls.get("settingsCache", DEFAULT_SETTINGS));
    fillSettings(); renderGh(); renderUsage(getData());
    document.querySelectorAll("#sheet .set.open").forEach((x) => x.classList.remove("open"));
    document.body.classList.add("open-sheet");
    S = await loadSettings();
    ls.set("settingsCache", fromForm(S));
    fillSettings();
  };

  $("save").onclick = async () => {
    if (!connected()) { openGh(); toast("Connecte d'abord GitHub pour enregistrer"); return; }
    const b = $("save"); b.disabled = true;
    try {
      const next = fromForm(S);
      await updateJson(SETTINGS_PATH, () => next, "Paramètres modifiés depuis l'appli");
      ls.set("settingsCache", next);
      onSaved?.(next);
      toast("✓ Enregistré, pris en compte dès la prochaine mise à jour");
    } catch (e) {
      toast(`Échec : ${e.message}`);
    } finally { b.disabled = false; }
  };

  const run = $("run");
  run.onclick = async () => {
    if (!connected()) { openGh(); toast("Connecte d'abord GitHub pour lancer une mise à jour"); return; }
    if (run.classList.contains("busy")) return;
    run.classList.add("busy");
    try {
      await gh(`/actions/workflows/${WORKFLOW}/dispatches`, {
        method: "POST",
        body: JSON.stringify({ ref: "main", inputs: { force_search: $("runSearch").checked } }),
      });
      toast("Mise à jour lancée, les news arrivent dans 3 à 5 minutes");
    } catch (e) {
      toast(`Échec : ${e.message}`);
    } finally { run.classList.remove("busy"); }
  };

  $("ghTest").onclick = async () => {
    const msg = $("ghMsg");
    ls.set("ghRepo", $("ghRepo").value.trim());
    ls.set("ghToken", $("ghToken").value.trim());
    msg.className = "msg"; msg.textContent = "Vérification…";
    try {
      const r = await gh("");
      if (!r.permissions?.push) throw new Error("le jeton ne peut pas modifier ce dépôt");
      await gh(`/actions/workflows/${WORKFLOW}`);
      msg.className = "msg gh-ok"; msg.textContent = `✓ Connecté à ${r.full_name}`;
      dispatchEvent(new Event("gh-connected"));
      renderGh();
      S = await loadSettings(); fillSettings();
    } catch (e) {
      msg.className = "msg gh-err"; msg.textContent = `Échec : ${e.message}`;
      renderGh();
    }
  };

  return { openGh };
}
