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
// Résumé affiché sous « Connexion GitHub » : état de la synchronisation des news lues / favoris sur cet appareil.
export function syncSummary() {
  if (!connected()) return "Non connecté · lues et favoris non synchronisés";
  const i = ls.get("syncInfo", {});
  if (i.err) return `Synchro en échec : ${i.err}`;
  return i.ok ? `Connecté · synchronisé à ${new Date(i.ok).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}` : `Connecté à ${repo()}`;
}

export async function gh(path, opts = {}) {
  const res = await fetch(`https://api.github.com/repos/${repo()}${path}`, {
    cache: "no-store", // sinon le navigateur peut renvoyer une ancienne version du fichier (et l'envoi échoue en conflit)
    ...opts,
    headers: { Accept: "application/vnd.github+json", ...(token() ? { Authorization: `Bearer ${token()}` } : {}), "X-GitHub-Api-Version": "2022-11-28", ...(opts.headers ?? {}) },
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
  $("sumGh").textContent = syncSummary();
}

// ---------- Consommation : juste du visuel ----------
// Une jauge pour la semaine en cours (par rapport au garde-fou) et un petit histogramme des semaines passées.
function renderUsage(data) {
  const box = $("usageBox");
  const usage = data?.usage;
  if (!usage?.weeks || !Object.keys(usage.weeks).length) { $("sumUse").textContent = "Pas encore de données"; box.innerHTML = ""; return; }
  const cap = usage.capUsd ?? S.weeklyCapUsd;
  const weeks = Object.entries(usage.weeks).sort(([a], [b]) => a.localeCompare(b)).slice(-8);
  const w = weeks[weeks.length - 1][1];
  const pct = (u) => Math.round((u.costEquivUsd / cap) * 100);
  const lvl = (p) => (p >= 100 ? "full" : p >= 75 ? "high" : "");
  const p = pct(w);
  $("sumUse").textContent = `Cette semaine : ${p} % du garde-fou`;
  box.innerHTML = `
    <div class="gauge"><b>${p}<small>%</small></b><span>du garde-fou<br>cette semaine</span></div>
    <div class="bar"><span class="${lvl(p)}" style="width:${Math.min(100, p)}%"></span></div>
    ${weeks.length > 1 ? `<div class="weeks">${weeks.map(([k, u]) => { const q = pct(u); return `<div title="${k} : ${q} %"><i class="${lvl(q)}" style="height:${Math.max(4, Math.min(100, q))}%"></i><small>${k.replace(/^\d{4}-[SW]?/, "S")}</small></div>`; }).join("")}</div>` : ""}`;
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
