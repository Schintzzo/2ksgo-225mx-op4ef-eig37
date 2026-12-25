// Veille IA : fil des news, lecture, favoris / lues, filtres, onglet Sources.
import { initSettings, ls, gh, repo, connected, readJson, updateJson, syncSummary } from "./settings.js?v=14";
import { normalizeSettings, runHours } from "./schedule-core.js?v=8";

const DATA_URL = "data/news.json";
const SOURCES_PATH = "config/sources.json";
const STATUS = { disponible: "Disponible", en_deploiement: "En déploiement", bientot: "Bientôt" };
const ORDER = Object.keys(STATUS);
const SRC_TYPE = { officiel: "officiel", media: "média", x: "X", recherche: "web" };

const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = (u) => (/^https:\/\//.test(u ?? "") ? esc(u) : "");

let DATA = null, TH = {}, AI = {}, NEWS = [];
const READ = new Set(ls.get("read", []));
const FAV = new Set([...ls.get("fav", []), ...ls.get("favs", [])]); // « favs » = favoris de l'ancienne version
const saveRead = () => ls.set("read", [...READ]);
const saveFav = () => ls.set("fav", [...FAV]);
saveFav();
// ---------- Synchronisation des news lues / favoris entre appareils (via GitHub : data/reading.json) ----------
// Chaque news a un état (« read », « fav » ou « feed ») et l'heure du dernier changement : le plus récent gagne.
const SYNC_PATH = "data/reading.json";
let RS = ls.get("readState", null);
if (!RS) { RS = {}; READ.forEach((id) => (RS[id] = { s: "read", t: 1 })); FAV.forEach((id) => (RS[id] = { s: "fav", t: 1 })); ls.set("readState", RS); }
const mergeRS = (a, b) => { const out = { ...a }; for (const [id, v] of Object.entries(b ?? {})) if (v && (!out[id] || v.t > out[id].t)) out[id] = v; return out; };
// On oublie les changements de plus de 4 mois (les news ont disparu du fil depuis longtemps), sauf les favoris : gardés jusqu'à ce qu'on les enlève.
const pruneRS = (m) => Object.fromEntries(Object.entries(m).filter(([, v]) => v.t === 1 || v.s === "fav" || v.s === "known" || Date.now() - v.t < 120 * 864e5));
// IA peu connues : une fois cochée « Je connais », sa présentation n'est plus affichée (synchronisé comme les news lues).
const aiKey = (name) => "ai:" + name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const knowsAi = (name) => RS[aiKey(name)]?.s === "known";
function applyRS() {
  READ.clear(); FAV.clear();
  for (const [id, v] of Object.entries(RS)) { if (v.s === "read") READ.add(id); if (v.s === "fav") FAV.add(id); }
  // Deux news fusionnées en une : celle qui reste garde l'état (lue / favori) de celle qui a disparu.
  for (const n of NEWS) {
    if (RS[n.id] || !n.aliases.length) continue;
    const v = n.aliases.map((a) => RS[a]).filter(Boolean).sort((a, b) => b.t - a.t)[0];
    if (v?.s === "read") READ.add(n.id); if (v?.s === "fav") FAV.add(n.id);
  }
  saveRead(); saveFav();
}
function mark(id, s) {
  RS[id] = { s, t: Date.now() }; ls.set("readState", RS); schedulePush();
  if (!connected() && !warnedSync) { warnedSync = true; toast("Cet appareil n'est pas connecté à GitHub : tes news lues ne sont pas synchronisées (⚙︎ Paramètres)"); }
}
let pushTimer = null, retryDelay = 0, warnedSync = false, toldErr = "";
function schedulePush(delay = 2500) { clearTimeout(pushTimer); if (connected()) pushTimer = setTimeout(pushSync, delay); }
function syncInfo(err) {
  ls.set("syncInfo", err ? { ...ls.get("syncInfo", {}), err } : { ok: Date.now() });
  const el = $("sumGh"); if (el) el.textContent = syncSummary();
}
async function pushSync() {
  pushTimer = null;
  if (!connected()) return;
  try {
    const next = await updateJson(SYNC_PATH, (remote) => ({ items: pruneRS(mergeRS(remote?.items ?? {}, RS)) }), "Lecture : news lues et favoris synchronisés");
    retryDelay = 0; toldErr = ""; syncInfo();
    const before = JSON.stringify(RS);
    RS = mergeRS(RS, next.items); ls.set("readState", RS);
    if (JSON.stringify(RS) !== before) { applyRS(); refreshViews(); }
  } catch (e) {
    // Échec (réseau, conflit, jeton…) : on réessaie tout seul, de plus en plus espacé, et on le signale une fois.
    const msg = e?.message || "réseau indisponible"; syncInfo(msg);
    if (toldErr !== msg && (e?.status === 401 || e?.status === 403 || e?.status === 404)) { toldErr = msg; toast(`Synchro des news lues impossible : ${msg}`); }
    retryDelay = Math.min((retryDelay || 15e3) * 2, 5 * 60e3); schedulePush(retryDelay);
  }
}
const pending = (remote) => Object.entries(RS).some(([id, v]) => !remote[id] || remote[id].t < v.t);
// Lecture de l'état partagé : par l'API GitHub si l'appareil est connecté, sinon (ou si l'API refuse, par ex. trop
// de requêtes depuis le même réseau mobile) par le lien direct du fichier, qui n'a pas de limite.
async function readReading() {
  if (connected()) try { return (await readJson(SYNC_PATH)).json; } catch (e) { if (e.status === 404) throw e; }
  const res = await fetch(`https://raw.githubusercontent.com/${repo()}/main/${SYNC_PATH}?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) throw Object.assign(new Error(`erreur ${res.status}`), { status: res.status });
  return res.json();
}
async function pullSync() {
  // Le dépôt est public : même sans connexion GitHub, l'appareil récupère ce qui a été lu ailleurs (seul l'envoi a besoin du jeton).
  if (!repo()) return;
  try {
    const remote = (await readReading())?.items ?? {};
    const before = JSON.stringify(RS);
    RS = mergeRS(RS, remote); ls.set("readState", RS);
    if (JSON.stringify(RS) !== before) { applyRS(); refreshViews(); }
    if (pending(remote)) schedulePush(); else syncInfo(); // des changements d'ici pas encore envoyés
  } catch (e) { if (e.status === 404) schedulePush(); else syncInfo(e?.message || "réseau indisponible"); }
}
// Avant de quitter l'appli, on envoie tout de suite les changements en attente.
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && NEWS.length) markSeen(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden" && pushTimer) { clearTimeout(pushTimer); pushTimer = null; pushSync(); } });
addEventListener("gh-connected", () => pullSync());
// Ordinateur : revenir sur la fenêtre de l'appli compte comme une ouverture (au plus une fois par minute).
let lastFocusPull = 0;
addEventListener("focus", () => { if (DATA && Date.now() - lastFocusPull > 60e3) { lastFocusPull = Date.now(); load({ fresh: true }); pullSync(); } });
function refreshViews() { if (!DATA) return; renderNav(); render(false); if (document.body.classList.contains("open-reader")) fillReader(); }
const state = { view: "feed", theme: "all", q: "", group: ls.get("group", "day"), ais: new Set(), statuses: new Set(), themes: new Set(), showOld: false };
let SOURCES = ls.get("sourcesCache", null);
let shown = [], rList = [], rPos = -1;
let S = normalizeSettings(ls.get("settingsCache", {}));

const STAR = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg>';
const STAR_ON = STAR.replace('fill="none"', 'fill="currentColor"');
const CHECK = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
const UNDO = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-15-6.7L3 13"/></svg>';
const SPARK = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 17v4M17 19h4"/></svg>';

// ---------- Données ----------
// Le fichier news.json est converti dans la forme utilisée par l'affichage.
function adapt(s) {
  return {
    id: s.id, title: s.title, theme: s.theme, status: s.status, importance: s.importance ?? 2,
    quoi: s.summary?.quoi ?? "", change: s.summary?.change ?? "", dispo: s.summary?.dispo ?? "", essayer: s.summary?.essayer ?? "",
    date: s.date, img: /^https:\/\//.test(s.image ?? "") ? s.image : "", video: s.video,
    srcs: (s.sources ?? []).filter((x) => /^https?:\/\//.test(x.url)),
    n: (s.sources ?? []).length, off: (s.sources ?? []).some((x) => x.type === "officiel"),
    ais: s.ais.map((id) => AI[id] ?? (id === "autre" ? "Autre" : id)),
    aliases: s.aliases ?? [],
    intro: /[a-z0-9]{2}/i.test(s.summary?.intro?.ai ?? "") && (s.summary?.intro?.text ?? "").length > 20 ? s.summary.intro : null,
  };
}

async function load({ fresh = false, quiet = true } = {}) {
  const btn = $("refresh");
  btn.classList.add("spin");
  try {
    const res = await fetch(DATA_URL + (fresh ? `?t=${Date.now()}` : ""), { cache: fresh ? "no-store" : "default" });
    DATA = await res.json();
    TH = Object.fromEntries(DATA.themes.map((t) => [t.id, t]));
    AI = Object.fromEntries(DATA.themes.flatMap((t) => t.ais.map((a) => [a.id, a.name])));
    NEWS = DATA.stories.filter((s) => ORDER.includes(s.status)).map(adapt);
    applyRS();
    if (!SEEN.size) markSeen();
    if (DATA.schedule && !ls.get("settingsCache", null)) S = normalizeSettings(DATA.schedule);
    renderUpdated();
    renderNav();
    render(!quiet);
    openHash();
    if (!quiet) toast(`↻ Actualisé · ${NEWS.length} news`);
  } catch {
    $("updated").textContent = "Hors ligne";
    if (!DATA) $("feed").innerHTML = '<div class="empty">Impossible de charger les news. Vérifie ta connexion puis appuie sur ↻.</div>';
  } finally {
    btn.classList.remove("spin");
  }
}

// ---------- Dates et texte ----------
const fmtTime = (d) => d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
// Certaines sources ne donnent que la date (minuit UTC) : on n'affiche pas d'heure.
const noTime = (s) => /T00:00:00(\.000)?Z$/.test(s.date);
function dayDiff(iso) { const a = new Date(), b = new Date(iso); a.setHours(0, 0, 0, 0); b.setHours(0, 0, 0, 0); return Math.round((a - b) / 864e5); }
// Semaine en cours : du lundi 0 h au lundi suivant.
const weekStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d; };
const inWeek = (s) => new Date(s.date) >= weekStart();
const isNew = (s) => dayDiff(s.date) <= 0; // « nouvelle » = publiée aujourd'hui
const longDate = (iso) => new Date(iso).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
function dayLabel(iso) {
  const diff = dayDiff(iso), long = longDate(iso);
  if (diff <= 0) return "Aujourd'hui";
  if (diff === 1) return "Hier";
  return long.charAt(0).toUpperCase() + long.slice(1);
}
function when(s) {
  const diff = dayDiff(s.date), t = noTime(s) ? "" : " à " + fmtTime(new Date(s.date));
  if (diff <= 0) return t ? t.slice(3) : "Aujourd'hui";
  return (diff === 1 ? "Hier" : longDate(s.date)) + t;
}
// « aujourd'hui à 21:04 », « hier à 18:00 », « lundi 14 décembre à 9:00 »
const ago = (iso) => (dayDiff(iso) <= 0 ? "aujourd'hui à " + fmtTime(new Date(iso)) : when({ date: iso }));
function renderUpdated() {
  const d = new Date(DATA.generatedAt), diff = dayDiff(DATA.generatedAt), el = $("updated");
  el.textContent = PAUSED() ? `En pause ${untilTxt(DATA.pause.until)}` : "Mis à jour " + (diff <= 0 ? "à " : diff === 1 ? "hier à " : `le ${d.toLocaleDateString("fr-FR", { day: "numeric", month: "long" })} à `) + fmtTime(d);
  el.classList.toggle("paused", PAUSED());
  el.title = PAUSED() ? `Limite de l'abonnement Claude atteinte. Dernière mise à jour ${ago(DATA.generatedAt)}.` : "";
}
// Limite de l'abonnement Claude atteinte : la veille reprend seule à l'heure indiquée et rattrape les news en attente.
const PAUSED = () => !!DATA?.pause?.until && Date.parse(DATA.pause.until) > Date.now();
const untilTxt = (iso) => { const d = new Date(iso); return dayDiff(iso) === 0 ? `jusqu'à ${fmtTime(d)}` : `jusqu'au ${d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })} à ${fmtTime(d)}`; };
// Une ligne par phrase, retour à la ligne après « : ».
// Après un « ; », la suite (souvent une précision) passe à la ligne avec une flèche.
const lines = (txt) => txt.split(/(?<=[.!?…])\s+(?=[A-ZÀ-ÖØ-Þ«"(0-9])/).map((p) => `<p>${esc(p).replace(/\s:\s+/g, " :<br>").replace(/\s*;\s+/g, '<br><span class="arr">→</span> ')}</p>`).join("");
// Quand l'IA est « Autre », on retrouve le vrai nom (marque) dans le titre ou le texte.
const BRANDS = [
  ["Adobe", /adobe|photoshop|lightroom|firefly|premiere/i], ["Apple", /apple|iphone|ipad|ios \d|macos|siri/i],
  ["Microsoft", /microsoft|copilot|windows|bing/i], ["Google", /google|android|youtube/i], ["Meta", /\bmeta\b|instagram|whatsapp/i],
  ["Amazon", /amazon|alexa/i], ["Samsung", /samsung|galaxy/i], ["Canva", /canva/i], ["Spotify", /spotify/i],
  ["Midjourney", /midjourney/i], ["Runway", /runway/i], ["ElevenLabs", /elevenlabs/i], ["Suno", /suno/i], ["Mistral", /mistral|le chat/i]];
const aiName = (a, s) => (a !== "Autre" ? a : (BRANDS.find(([, re]) => re.test(s.title)) || BRANDS.find(([, re]) => re.test(s.quoi)) || ["Autre"])[0]);
const aiPills = (s) => [...new Set(s.ais.map((a) => aiName(a, s)))].map((a) => `<span class="ai">${esc(a)}</span>`).join("");
const sources = (s) => `${s.n} source${s.n > 1 ? "s" : ""}${s.off ? " · officielle" : ""}`;
const ytId = (s) => (s.video?.type === "youtube" && /^[\w-]{11}$/.test(s.video.id) ? s.video.id : null);
const thumbOf = (s) => (ytId(s) ? `https://i.ytimg.com/vi/${ytId(s)}/hqdefault.jpg` : s.img);

// ---------- Nouveau design (test, désactivable dans Paramètres) ----------
const V2 = () => document.documentElement.classList.contains("v2");
const SVG = (paths, w = 2) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
const TH_IC = {
  assistants: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01"/>',
  images: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m21 16-5-5-9 9"/>',
  video: '<rect x="2.5" y="5" width="14" height="14" rx="3"/><path d="m16.5 10 5-3v10l-5-3"/>',
  musique: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  voix: '<path d="M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4"/>',
  pro: '<rect x="3" y="7" width="18" height="13" rx="2.5"/><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3 13h18"/>',
  quotidien: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.8-.7-.7-2.8z"/>',
};
const thIcon = (id) => SVG(TH_IC[id] ?? TH_IC.assistants);
// Une teinte fixe par IA (même lettre, même couleur partout) pour les distinguer d'un coup d'œil.
const AI_HUE = { ChatGPT: 165, OpenAI: 165, Claude: 38, Anthropic: 38, Gemini: 255, Google: 255, "Google Flow": 255, Meta: 232, "Meta AI": 232, Apple: 300, Microsoft: 205, Copilot: 205,
  Mistral: 55, Grok: 0, xAI: 0, Adobe: 18, "Adobe Firefly": 18, ElevenLabs: 280, Perplexity: 190, Midjourney: 325, Runway: 140, Suno: 30, Kling: 100, DeepSeek: 245, Samsung: 225, Amazon: 70, Canva: 185, CapCut: 350 };
const hueOf = (n) => AI_HUE[n] ?? [...String(n)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
const aiChips = (s, max = 3) => [...new Set(s.ais.map((a) => aiName(a, s)))].slice(0, max).map((n) => `<span class="ai2" style="--h:${hueOf(FAMILY[n] || n)}"><i>${esc(n[0])}</i>${esc(n)}</span>`).join("");
const ST_IC = { disponible: '<path d="M20 6 9 17l-5-5"/>', en_deploiement: '<path d="M4 12h12M12 6l6 6-6 6"/><path d="M21 5v14" opacity=".5"/>', bientot: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>' };
const stPill = (st) => `<span class="stp ${esc(st)}">${SVG(ST_IC[st] ?? "", 2.4)}${STATUS[st] ?? ""}</span>`;
const SRC_IC = SVG('<path d="M10 14a3.5 3.5 0 0 0 5 0l3.5-3.5a3.5 3.5 0 0 0-5-5L12 7"/><path d="M14 10a3.5 3.5 0 0 0-5 0L5.5 13.5a3.5 3.5 0 0 0 5 5L12 17"/>');
const shortWhen = (s) => { const d = dayDiff(s.date); if (d <= 0) return noTime(s) ? "Aujourd'hui" : fmtTime(new Date(s.date)); if (d === 1) return "Hier"; return new Date(s.date).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric" }); };
// « Nouveau depuis ta dernière visite » : les news pas encore vues sur cet appareil.
const SEEN = new Set(ls.get("seenIds", []));
const isFresh = (s) => SEEN.size > 0 && !SEEN.has(s.id);
function markSeen() { NEWS.forEach((s) => SEEN.add(s.id)); ls.set("seenIds", [...SEEN].slice(-800)); }
const sentences = (t, n) => String(t ?? "").split(/(?<=[.!?…])\s+(?=[A-ZÀ-ÖØ-Þ«"(0-9])/).slice(0, n).join(" ").trim();

// ---------- Barre latérale + pastilles mobile ----------
function renderNav() {
  const unread = NEWS.filter((s) => !READ.has(s.id) && !FAV.has(s.id));
  const items = [{ id: "all", label: "Toutes les news", n: unread.length },
    ...DATA.themes.map((t) => ({ id: t.id, label: t.label, color: t.color, n: unread.filter((s) => s.theme === t.id).length })).filter((t) => t.n)];
  const readItem = { id: "read", label: "Lues", n: NEWS.filter((s) => READ.has(s.id) && !FAV.has(s.id)).length, icon: CHECK };
  const favItem = { id: "fav", label: "Favoris", n: NEWS.filter((s) => FAV.has(s.id)).length + sgAll().filter((i) => FAV.has(i.id)).length, icon: STAR_ON.replace("<svg", '<svg class="star-ic"') };
  const srcItem = { id: "sources", label: "Sources", n: srcTotal(), icon: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/></svg>' };
  const sugItem = { id: "suggest", label: "Suggestions", n: sugToday().filter((i) => !READ.has(i.id) && !FAV.has(i.id)).length || "", icon: BULB };
  const rankItem = { id: "rank", label: "Classements", n: "", icon: TROPHY };
  const special = (id) => ["read", "sources", "fav", "suggest", "rank"].includes(id);
  const isOn = (it) => (special(it.id) ? state.view === it.id : state.view === "feed" && state.theme === it.id);
  const go = (it) => { if (special(it.id)) state.view = it.id; else { state.view = "feed"; state.theme = it.id; } setMenu(false); renderNav(); render(true); scrollTo({ top: 0 }); };
  const btn = (it, cls) => {
    const b = document.createElement("button");
    b.className = cls + (isOn(it) ? " on" : "");
    if (it.color) b.dataset.th = it.id;
    b.innerHTML = (it.color ? `<span class="dot" style="--c:${esc(it.color)}"></span><span class="nic">${thIcon(it.id)}</span>` : it.icon || "") + esc(cls === "chip" && it.id === "all" ? "Tout" : it.label) + `<span class="n">${it.n}</span>`;
    b.onclick = () => go(it);
    return b;
  };
  const side = $("themes"); side.innerHTML = "";
  items.forEach((it) => { side.appendChild(btn(it, "nav")); if (it.id === "all") { side.appendChild(btn(sugItem, "nav")); side.appendChild(btn(rankItem, "nav")); const s = document.createElement("div"); s.className = "nav-sep"; side.appendChild(s); } });
  $("readNav").replaceChildren(btn(favItem, "nav"), btn(readItem, "nav"));
  $("srcNav").replaceChildren(btn(srcItem, "nav"));
  $("chips").replaceChildren(...items.map((it) => btn(it, "chip")), btn(sugItem, "chip"), btn(rankItem, "chip"), btn(favItem, "chip"), btn(readItem, "chip"), btn(srcItem, "chip"));
  renderRail();
}

// ---------- Lu / Favori ----------
// Une news est « à lire », « lue » ou « en favori » (favori = gardée à part, sans limite de temps).
function moveNews(s, to, card, quiet) {
  const prev = { r: READ.has(s.id), f: FAV.has(s.id) };
  READ.delete(s.id); FAV.delete(s.id);
  if (to === "read") READ.add(s.id);
  if (to === "fav") FAV.add(s.id);
  saveRead(); saveFav(); mark(s.id, to);
  const done = () => { renderNav(); render(false); if (document.body.classList.contains("open-reader")) fillReader(); };
  if (card) { card.classList.add("leaving"); setTimeout(done, 250); } else done();
  if (quiet) return;
  const msg = (s.sug ? { read: "Suggestion marquée comme lue", fav: "Suggestion ajoutée aux favoris", feed: "Suggestion remise à lire" } : { read: "Ajoutée aux news lues", fav: "Ajoutée aux favoris", feed: "Remise dans les news à lire" })[to];
  toast(msg, { label: "Annuler", fn: () => {
    READ.delete(s.id); FAV.delete(s.id); if (prev.r) READ.add(s.id); if (prev.f) FAV.add(s.id);
    saveRead(); saveFav(); mark(s.id, prev.f ? "fav" : prev.r ? "read" : "feed"); renderNav(); render(false); if (document.body.classList.contains("open-reader")) fillReader();
  } });
}

// ---------- Cartes ----------
function cardV2(s, i) {
  const t = TH[s.theme] || { label: s.theme };
  const isRead = READ.has(s.id) && !FAV.has(s.id), isFav = FAV.has(s.id);
  const c = document.createElement("article");
  c.className = "card c2" + (s.importance >= 3 ? " major" : "");
  c.id = `s-${s.id}`; c.tabIndex = 0; c.dataset.th = s.theme;
  c.style.setProperty("--i", Math.min(i, 20));
  const th = thumbOf(s), f0 = family(s);
  const gen = `<span class="gen-ic">${thIcon(s.theme)}</span><span class="gen-t">${esc(f0)}</span>`;
  c.innerHTML = `
    <div class="cover${th ? "" : " gen"}" style="--h:${hueOf(f0)}">${th ? `<img loading="lazy" alt="" src="${safeUrl(th)}">` : gen}
      <span class="thc">${thIcon(s.theme)}${esc(t.label)}</span>${s.importance >= 3 ? '<span class="hot">Majeur</span>' : ""}${ytId(s) ? '<span class="vid">▶ Vidéo</span>' : ""}</div>
    <div class="c2-body"><div class="c2-meta">${aiChips(s)}<span class="time">${esc(shortWhen(s))}</span></div>
      <h3>${esc(s.title)}</h3></div>
    <div class="foot">${stPill(s.status)}<span class="srcn" title="${sources(s)}">${SRC_IC}${s.n}</span>
      <button class="fav${isFav ? " on" : ""}" title="${isFav ? "Retirer des favoris" : "Mettre en favori"}">${isFav ? STAR_ON : STAR}</button>
      <button class="mark ${isRead || isFav ? "undo" : "do"}" title="${isRead ? "Remettre dans les news à lire" : "Marquer comme lue"}">${isRead ? UNDO + "Non lu" : CHECK + "Lu"}</button></div>`;
  const img = c.querySelector(".cover img");
  if (img) img.onerror = () => { const cv = img.parentElement; img.remove(); cv.classList.add("gen"); cv.insertAdjacentHTML("afterbegin", gen); };
  c.querySelector(".fav").onclick = (e) => { e.stopPropagation(); moveNews(s, isFav ? "feed" : "fav", c); };
  c.querySelector(".mark").onclick = (e) => { e.stopPropagation(); moveNews(s, isRead ? "feed" : "read", c); };
  c.onclick = () => openReader(i);
  c.onkeydown = (e) => { if (e.target === c && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openReader(i); } };
  return c;
}
function card(s, i) {
  if (V2()) return cardV2(s, i);
  const t = TH[s.theme] || { color: "#888", label: s.theme };
  const isRead = READ.has(s.id) && !FAV.has(s.id), isFav = FAV.has(s.id);
  const c = document.createElement("article");
  c.className = "card" + (s.importance >= 3 ? " major" : "");
  c.id = `s-${s.id}`;
  c.tabIndex = 0;
  c.style.setProperty("--i", Math.min(i, 20));
  const th = thumbOf(s);
  c.innerHTML = `
    <div class="meta"><div class="ais">${aiPills(s)}</div>
      ${s.importance >= 3 ? '<span class="hot" title="Nouveauté majeure">Majeur</span>' : ""}
      ${state.view !== "feed" || state.theme === "all" ? `<span class="theme"><span class="dot" style="--c:${esc(t.color)}"></span>${esc(t.label)}</span>` : ""}</div>
    <div class="main"><div class="txt"><h3>${esc(s.title)}</h3><p class="what">${esc(s.quoi)}</p></div>
      ${th ? `<img class="thumb" loading="lazy" alt="" src="${safeUrl(th)}">` : ""}</div>
    <div class="foot"><span class="st"><span class="sdot ${esc(s.status)}"></span>${STATUS[s.status]}</span><span title="${sources(s)}">${s.n} source${s.n > 1 ? "s" : ""}</span>
      <button class="fav${isFav ? " on" : ""}" title="${isFav ? "Retirer des favoris" : "Mettre en favori (à revoir plus tard)"}">${isFav ? STAR_ON : STAR}</button>
      <button class="mark ${isRead || isFav ? "undo" : "do"}" title="${isRead ? "Remettre dans les news à lire" : "Marquer comme lue"}">${isRead ? UNDO + "Non lu" : CHECK + "Lu"}</button></div>`;
  const img = c.querySelector(".thumb"); if (img) img.onerror = () => img.remove();
  c.querySelector(".fav").onclick = (e) => { e.stopPropagation(); moveNews(s, isFav ? "feed" : "fav", c); };
  c.querySelector(".mark").onclick = (e) => { e.stopPropagation(); moveNews(s, isRead ? "feed" : "read", c); };
  c.onclick = () => openReader(i);
  c.onkeydown = (e) => { if (e.target === c && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openReader(i); } };
  c.addEventListener("pointermove", (e) => {
    const r = c.getBoundingClientRect();
    c.style.setProperty("--x", e.clientX - r.left + "px"); c.style.setProperty("--y", e.clientY - r.top + "px");
  });
  return c;
}

// ---------- Filtre par IA (plusieurs choix) ----------
// Regroupe les variantes d'une même IA (ex. Gemini Live → Gemini).
const FAMILY = { "Gemini Live": "Gemini", "GPT Image": "ChatGPT", "Apple Intelligence / Siri": "Apple", "Veo / Flow": "Google Flow" };
const family = (s) => { const n = aiName(s.ais[0] ?? "Autre", s); return FAMILY[n] || n; };
const fams = (s) => [...new Set(s.ais.map((a) => { const n = aiName(a, s); return FAMILY[n] || n; }))];
const PRIO = ["Claude", "ChatGPT", "Gemini"], pr = (k) => (PRIO.includes(k) ? PRIO.indexOf(k) : 99);
function renderFilter() {
  const opt = (set, key, label, n, dot, color) => {
    const b = document.createElement("button"); b.className = "fopt"; b.setAttribute("aria-pressed", set.has(key));
    if (color) b.dataset.th = key;
    b.innerHTML = `<span class="box">${CHECK}</span>${dot ? `<span class="sdot ${dot}"></span>` : ""}${color ? `<span class="dot" style="--c:${esc(color)}"></span><span class="nic">${thIcon(key)}</span>` : ""}${esc(label)}<span class="n">${n}</span>`;
    b.onclick = (e) => { e.stopPropagation(); set.has(key) ? set.delete(key) : set.add(key); render(true); };
    return b;
  };
  const label = (t) => { const h = document.createElement("div"); h.className = "fsec"; h.textContent = t; return h; };
  const st = new Map();
  NEWS.forEach((s) => st.set(s.status, (st.get(s.status) || 0) + 1));
  const counts = new Map();
  NEWS.forEach((s) => fams(s).forEach((f) => counts.set(f, (counts.get(f) || 0) + 1)));
  const names = [...counts.keys()].sort((a, b) => pr(a) - pr(b) || a.localeCompare(b));
  $("fList").replaceChildren(
    label("Thème"), ...DATA.themes.filter((t) => NEWS.some((s) => s.theme === t.id)).map((t) => opt(state.themes, t.id, t.label, NEWS.filter((s) => s.theme === t.id).length, "", t.color)),
    label("Statut"), ...ORDER.filter((k) => st.has(k)).map((k) => opt(state.statuses, k, STATUS[k], st.get(k), k)),
    label("IA"), ...names.map((n) => opt(state.ais, n, n, counts.get(n))));
  const total = state.ais.size + state.statuses.size + state.themes.size;
  $("fCount").textContent = total || "";
  $("fBtn").classList.toggle("on", total > 0);
  $("filt").style.display = ["sources", "suggest", "rank"].includes(state.view) ? "none" : "";
}
$("fBtn").onclick = (e) => { e.stopPropagation(); $("filt").classList.toggle("open"); };
$("fClear").onclick = (e) => { e.stopPropagation(); state.ais.clear(); state.statuses.clear(); state.themes.clear(); render(true); };
document.addEventListener("click", (e) => { if (!$("filt").contains(e.target)) $("filt").classList.remove("open"); });

// ---------- Fil : par jour (disponible d'abord) ou par IA ----------
const byStatusThenDate = (a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || new Date(b.date) - new Date(a.date);
// Dans un jour : « Disponible » d'abord, puis « En déploiement »… et dans chaque statut, les news d'une même IA côte à côte
// (Claude, ChatGPT, Gemini d'abord, puis l'IA qui a le plus de news), les plus récentes en premier.
function sortDay(items) {
  const size = new Map();
  items.forEach((s) => { const k = s.status + "|" + family(s); size.set(k, (size.get(k) || 0) + 1); });
  const n = (s) => size.get(s.status + "|" + family(s));
  return items.sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status)
    || pr(family(a)) - pr(family(b)) || n(b) - n(a) || family(a).localeCompare(family(b))
    || new Date(b.date) - new Date(a.date));
}
function grid(feed, items, animate) {
  const g = document.createElement("div"); g.className = "grid";
  items.forEach((s) => { const c = card(s, shown.length); shown.push(s); if (animate) c.classList.add("in"); g.appendChild(c); });
  feed.appendChild(g);
}
function render(animate) {
  if (!DATA) return;
  const feed = $("feed"); feed.innerHTML = ""; shown = [];
  $("seg").style.display = ["sources", "suggest", "rank"].includes(state.view) ? "none" : "";
  $("seg").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.g === state.group));
  renderFilter();
  if (state.view === "sources") { $("weekinfo").innerHTML = ""; return renderSources(feed); }
  if (state.view === "suggest") { $("weekinfo").innerHTML = ""; return renderSuggest(feed, animate); }
  if (state.view === "rank") { $("weekinfo").innerHTML = ""; return renderRank(feed); }
  const q = state.q.trim().toLowerCase();
  const reading = state.view === "read", favs = state.view === "fav";
  // Fil : toutes les news pas encore lues, même anciennes. « Lues » : semaine en cours (les plus anciennes sur demande). Favoris : sans limite.
  const old = reading ? NEWS.filter((s) => READ.has(s.id) && !FAV.has(s.id) && !inWeek(s)) : [];
  const list = NEWS.filter((s) =>
    (favs ? FAV.has(s.id) : reading ? READ.has(s.id) && !FAV.has(s.id) && (inWeek(s) || state.showOld) : !READ.has(s.id) && !FAV.has(s.id) && (state.theme === "all" || s.theme === state.theme)) &&
    (!state.ais.size || fams(s).some((f) => state.ais.has(f))) &&
    (!state.statuses.size || state.statuses.has(s.status)) &&
    (!state.themes.size || state.themes.has(s.theme)) &&
    (!q || [s.title, s.quoi, s.change, ...s.ais].join(" ").toLowerCase().includes(q)))
    .sort((a, b) => new Date(b.date) - new Date(a.date));
  $("title").textContent = favs ? "Favoris" : reading ? "News lues" : state.theme === "all" ? "Toutes les news" : TH[state.theme]?.label ?? "News";
  if (!favs && !reading && PAUSED())
    feed.insertAdjacentHTML("beforeend", `<div class="pausebar"><i></i><span>Veille en pause ${untilTxt(DATA.pause.until)} : la limite de l'abonnement Claude est atteinte. Les news en attente arriveront juste après.</span></div>`);
  if (V2() && !favs && !reading && list.length && !q) {
    const fr = list.filter(isFresh).length;
    const b = document.createElement("div"); b.className = "brief";
    b.innerHTML = `<div class="brief-t"><b>${list.length}</b> à lire${fr ? `<span class="brief-new">${fr} nouvelle${fr > 1 ? "s" : ""} depuis ta dernière visite</span>` : ""}</div><button class="tri-go">${SVG('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>')}Tri express</button>`;
    b.querySelector(".tri-go").onclick = openTri;
    feed.appendChild(b);
  }
  const fresh = favs || reading ? 0 : list.filter(isNew).length;
  // Un seul nombre : les nouvelles (en couleur) s'il y en a, sinon le total.
  $("sum").innerHTML = `<span class="dash">—</span>${fresh ? `<b class="fresh">${fresh} nouvelle${fresh > 1 ? "s" : ""}</b>` : `${list.length} news`}`;
  $("weekinfo").innerHTML = reading && old.length ? `<button class="linkbtn" id="oldBtn">${state.showOld ? "Masquer" : "Afficher"} les plus anciennes (${old.length})</button>` : "";
  if ($("oldBtn")) $("oldBtn").onclick = () => { state.showOld = !state.showOld; render(true); };
  const favSug = favs ? sgAll().filter((i) => FAV.has(i.id)).sort((a, b) => b.day.localeCompare(a.day)) : [];
  const sugFavs = () => { if (!favSug.length) return; const h = document.createElement("div"); h.className = "aih"; h.textContent = "Suggestions"; feed.appendChild(h); sgGrids(feed, favSug, animate); };
  if (!list.length && !favSug.length) {
    feed.insertAdjacentHTML("beforeend", `<div class="empty">${q ? "Aucune news ne correspond." : favs ? "Aucun favori pour l'instant. Clique sur ☆ sur une carte pour la garder ici et la revoir plus tard." : reading ? "Aucune news lue pour l'instant. Clique sur « ✓ Lu » sur une carte." : "Tout est lu 🎉"}</div>`);
    return;
  }
  const byDay = (items) => { const m = new Map(); items.forEach((s) => { const k = new Date(s.date).toDateString(); if (!m.has(k)) m.set(k, []); m.get(k).push(s); }); return m; };
  if (state.group === "ai") {
    // Un bloc par IA : Claude, ChatGPT, Gemini d'abord, puis les autres (celle qui a le plus de news avant).
    const groups = new Map();
    list.forEach((s) => { const k = family(s); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); });
    [...groups.entries()].sort((a, b) => pr(a[0]) - pr(b[0]) || b[1].length - a[1].length || a[0].localeCompare(b[0])).forEach(([k, items]) => {
      const h = document.createElement("div"); h.className = "aih"; h.textContent = k; if (V2()) { h.innerHTML = `<span class="aih-i" style="--h:${hueOf(k)}">${esc(k[0])}</span>${esc(k)}<span class="c">${items.length}</span>`; } feed.appendChild(h);
      byDay(items).forEach((di) => {
        const sd = document.createElement("div"); sd.className = "subday"; sd.textContent = dayLabel(di[0].date); feed.appendChild(sd);
        grid(feed, di.sort(byStatusThenDate), animate);
      });
    });
    sugFavs();
    return;
  }
  byDay(list).forEach((items) => {
    const h = document.createElement("div"); h.className = "day"; h.textContent = dayLabel(items[0].date);
    if (V2()) h.insertAdjacentHTML("beforeend", `<span class="c">${items.length} news</span>`);
    feed.appendChild(h);
    grid(feed, sortDay(items), animate);
  });
  sugFavs();
}
$("seg").querySelectorAll("button").forEach((b) => (b.onclick = () => { state.group = b.dataset.g; ls.set("group", state.group); render(true); }));

// ---------- Onglet « Suggestions du jour » (docs/data/suggestions.json, préparé à chaque mise à jour des news) ----------
const BULB = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.2 1 2V17h6v-.3c0-.8.4-1.5 1-2A7 7 0 0 0 12 2z"/></svg>';
const SUG_CFG = "config/suggestions.json", SUG_DATA = "docs/data/suggestions.json";
let SUG = ls.get("sugCache", null), SUGCFG = ls.get("sugCfg", null), SUGDOM = ls.get("sugDom", null), sugOpen = false, sugShowDone = false, sugTimer = null;
const parisDay = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
const sugToday = () => SUG?.days?.[parisDay()]?.items ?? [];
async function loadSuggest(fromApi = false) {
  try {
    SUG = fromApi && connected() ? (await readJson(SUG_DATA)).json : await (await fetch(`data/suggestions.json?t=${Date.now()}`, { cache: "no-store" })).json();
    ls.set("sugCache", SUG);
  } catch { /* on garde la dernière version */ }
  try { SUGDOM = await (await fetch(`data/suggest-domains.json?t=${Date.now()}`, { cache: "no-store" })).json(); ls.set("sugDom", SUGDOM); } catch {}
  try {
    SUGCFG = connected() ? (await readJson(SUG_CFG)).json
      : await (await fetch(`https://raw.githubusercontent.com/${repo()}/main/${SUG_CFG}?t=${Date.now()}`, { cache: "no-store" })).json();
    ls.set("sugCfg", SUGCFG);
  } catch {}
  if (DATA) { renderNav(); if (state.view === "suggest") render(false); }
}
// Après « Nouvelle suggestion » : on regarde toutes les 15 s si Claude a répondu (10 min max).
function sugPoll() {
  clearTimeout(sugTimer);
  const p = ls.get("sugPending", 0);
  if (!p) return;
  if (Date.now() - p > 10 * 60 * 1000) { ls.set("sugPending", 0); toast("Pas de réponse de Claude pour l'instant, réessaie plus tard"); if (state.view === "suggest") render(false); return; }
  sugTimer = setTimeout(async () => {
    await loadSuggest(true);
    const at = Date.parse(SUG?.days?.[parisDay()]?.at ?? 0);
    if (at > p) { ls.set("sugPending", 0); toast("✓ Nouvelle suggestion", { label: "Voir", fn: () => { state.view = "suggest"; renderNav(); render(true); } }); if (state.view === "suggest") render(false); }
    else sugPoll();
  }, 15000);
}
const SG_IC = {
  comptabilite: '<rect x="5" y="2.5" width="14" height="19" rx="2.5"/><path d="M8.5 6.5h7M8.5 11h.01M12 11h.01M15.5 11h.01M8.5 14.5h.01M12 14.5h.01M15.5 14.5h.01M8.5 18h.01M12 18h3.5"/>',
  excel: '<rect x="3" y="3" width="18" height="18" rx="2.5"/><path d="M3 9h18M3 15h18M9 3v18"/>',
  voiture: '<path d="M5 17h14M4.5 17 4 12l2-5.5A2 2 0 0 1 7.9 5h8.2a2 2 0 0 1 1.9 1.5L20 12l-.5 5"/><path d="M4 12h16"/><circle cx="7.5" cy="17.5" r="1.8"/><circle cx="16.5" cy="17.5" r="1.8"/>',
  iphone: '<rect x="6.5" y="2" width="11" height="20" rx="2.8"/><path d="M10.5 18.5h3"/>',
  pc: '<rect x="2.5" y="4" width="19" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>',
  ia: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  securite: '<path d="M12 2.5 4.5 5.5v6c0 4.6 3.2 8.4 7.5 10 4.3-1.6 7.5-5.4 7.5-10v-6z"/><path d="m9 12 2 2 4-4"/>',
  productivite: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.7 2.7L16.5 9"/>',
  abonnements: '<rect x="2.5" y="5" width="19" height="13" rx="2.5"/><path d="m10 9 5 2.5-5 2.5z"/><path d="M8 21h8"/>',
};
const sgIcon = (id) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${SG_IC[id] ?? '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>'}</svg>`;
const sgDomains = () => [...(SUGDOM ?? []), ...(SUGCFG?.custom ?? [])];
const sgAll = () => Object.entries(SUG?.days ?? {}).flatMap(([k, d]) => (d.items ?? []).map((x) => ({ ...x, day: k })));
const sgDomLabel = (id) => sgDomains().find((d) => d.id === id)?.label ?? id;
// Une suggestion s'affiche comme une news : même carte (titre seul), même lecture quand on clique.
const sgPill = (i) => `<span class="ai sg-pill">${sgIcon(i.domain)}${esc(sgDomLabel(i.domain))}</span>`;
function sgCardEl(i, idx) {
  const isFav = FAV.has(i.id), isRead = READ.has(i.id) && !isFav;
  const c = document.createElement("article");
  c.className = "card sgc" + (i.importance >= 3 ? " major" : "");
  c.tabIndex = 0;
  c.style.setProperty("--i", Math.min(idx, 20));
  c.innerHTML = `
    <div class="meta"><div class="ais">${sgPill(i)}</div>${i.importance >= 3 ? '<span class="hot">À ne pas rater</span>' : ""}</div>
    <div class="main"><div class="txt"><h3>${esc(i.title)}</h3></div></div>
    <div class="foot"><span class="st">${i.steps?.length ? `${i.steps.length} étape${i.steps.length > 1 ? "s" : ""}` : "Astuce"}</span>${i.source ? `<span>${esc(i.source.name)}</span>` : ""}
      <button class="fav${isFav ? " on" : ""}" title="${isFav ? "Retirer des favoris" : "Mettre en favori"}">${isFav ? STAR_ON : STAR}</button>
      <button class="mark ${isRead || isFav ? "undo" : "do"}" title="${isRead ? "Remettre dans les suggestions à lire" : "Marquer comme lue"}">${isRead ? UNDO + "Non lu" : CHECK + "Lu"}</button></div>`;
  c.querySelector(".fav").onclick = (e) => { e.stopPropagation(); moveNews(i, isFav ? "feed" : "fav", c); };
  c.querySelector(".mark").onclick = (e) => { e.stopPropagation(); moveNews(i, isRead || isFav ? "feed" : "read", c); };
  c.onclick = () => openReader(idx);
  c.onkeydown = (e) => { if (e.target === c && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openReader(idx); } };
  return c;
}
// Ajoute les suggestions groupées par jour (même titres de jour que les news) ; elles rejoignent la liste de lecture (shown).
function sgGrids(feed, items, animate) {
  const days = new Map();
  items.forEach((i) => { if (!days.has(i.day)) days.set(i.day, []); days.get(i.day).push({ ...i, sug: true }); });
  days.forEach((list, day) => {
    const h = document.createElement("div"); h.className = "day"; h.textContent = dayLabel(day + "T12:00:00"); feed.appendChild(h);
    const g = document.createElement("div"); g.className = "grid";
    list.sort((a, b) => b.importance - a.importance).forEach((i) => { const c = sgCardEl(i, shown.length); shown.push(i); if (animate) c.classList.add("in"); g.appendChild(c); });
    feed.appendChild(g);
  });
}
function renderSuggest(feed, animate) {
  const chosen = new Set(SUGCFG?.domains ?? []), pending = !!ls.get("sugPending", 0), todayKey = parisDay();
  const todo = (i) => !READ.has(i.id) && !FAV.has(i.id), all = sgAll(), t = SUG?.days?.[todayKey];
  const items = all.filter(todo).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 60);
  const done = all.filter((i) => READ.has(i.id) && !FAV.has(i.id)).sort((a, b) => b.day.localeCompare(a.day));
  const nToday = items.filter((i) => i.day === todayKey).length;
  $("title").textContent = "Suggestions";
  $("sum").innerHTML = `<span class="dash">—</span>${nToday ? `<b class="fresh">${nToday} nouvelle${nToday > 1 ? "s" : ""}</b>` : `${items.length} à lire`}`;
  feed.innerHTML = `
    <div class="sg-bar">
      <button class="btn${sugOpen ? " on" : ""}" id="sgDom" aria-expanded="${sugOpen}">Mes domaines<span class="n">${chosen.size}</span></button>
      <button class="btn" id="sgMore"${pending ? " disabled" : ""}>${pending ? '<span class="ld"></span>Claude cherche…' : "Nouvelle suggestion"}</button>
    </div>
    <div class="sg-pick${sugOpen ? " open" : ""}" id="sgPick">
      <div class="sg-chips">${sgDomains().map((d) => `<button class="sg-chip" data-id="${esc(d.id)}" aria-pressed="${chosen.has(d.id)}" title="${esc(d.hint ?? "")}"><span class="sg-ic xs">${sgIcon(d.id)}</span>${esc(d.label)}${d.custom ? `<span class="x" data-del="${esc(d.id)}" title="Supprimer ce domaine">×</span>` : ""}</button>`).join("")}
        <button class="sg-chip add" id="sgAdd">+ Ajouter un domaine</button></div>
      <div class="sg-new" id="sgNew"><input id="sgNewL" type="text" maxlength="60" placeholder="Nom du domaine (ex. : Montage vidéo)"><input id="sgNewH" type="text" maxlength="200" placeholder="Ce qui t'intéresse dedans (facultatif)"></div>
      <input id="sgNote" type="text" maxlength="300" placeholder="Une précision ? (ex. : je travaille en cabinet comptable)" value="${esc(SUGCFG?.note ?? "")}">
      <div class="ask-row"><button class="uv" id="sgSave">Enregistrer</button></div>
    </div>
    ${pending ? '<div class="sg-wait"><span class="ld"></span>Claude prépare une suggestion, ça prend 1 à 3 minutes.</div>' : ""}
    ${items.length ? "" : `<div class="empty">${t?.items?.length || done.length ? "Tout est lu 🎉" : t ? "Rien d'assez utile aujourd'hui." : "Les suggestions arrivent en même temps que les news."}</div>`}`;
  sgGrids(feed, items, animate);
  if (done.length) {
    const w = document.createElement("div"); w.className = "sg-done";
    w.innerHTML = `<button class="linkbtn" id="sgDone">${sugShowDone ? "Masquer" : "Afficher"} les suggestions lues (${done.length})</button>`;
    feed.appendChild(w);
    if (sugShowDone) sgGrids(feed, done, false);
  }
  if ($("sgDone")) $("sgDone").onclick = () => { sugShowDone = !sugShowDone; render(false); };
  $("sgDom").onclick = () => { sugOpen = !sugOpen; render(false); };
  const pick = $("sgPick");
  pick.querySelectorAll(".sg-chip[data-id]").forEach((b) => (b.onclick = (e) => {
    if (e.target.dataset.del) { b.dataset.removed = "1"; b.remove(); return; }
    b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") !== "true");
  }));
  $("sgAdd").onclick = () => { $("sgNew").classList.add("open"); $("sgNewL").focus(); };
  $("sgSave").onclick = async () => {
    if (!connected()) { $("openSettings").click(); settings.openGh(); toast("Connecte d'abord GitHub pour enregistrer tes domaines"); return; }
    const kept = new Set([...pick.querySelectorAll(".sg-chip[data-id]")].map((b) => b.dataset.id));
    let custom = (SUGCFG?.custom ?? []).filter((c) => kept.has(c.id));
    const domains = [...pick.querySelectorAll(".sg-chip[data-id][aria-pressed=true]")].map((b) => b.dataset.id);
    const label = $("sgNewL").value.trim();
    if (label) {
      const id = "perso-" + label.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30);
      custom = custom.filter((c) => c.id !== id).concat({ id, label, hint: $("sgNewH").value.trim(), custom: true });
      if (!domains.includes(id)) domains.push(id);
    }
    if (!domains.length) { toast("Choisis au moins un domaine"); return; }
    const note = $("sgNote").value.trim();
    try {
      SUGCFG = await updateJson(SUG_CFG, (j) => ({ ...(j ?? {}), domains, custom, note }), "Suggestions : domaines choisis dans l'appli");
      ls.set("sugCfg", SUGCFG); sugOpen = false; render(false);
      toast(label ? `✓ Domaine « ${label} » ajouté` : "✓ Domaines enregistrés");
    } catch (e) { toast(`Échec : ${e.message}`); }
  };
  $("sgMore").onclick = async () => {
    if (!connected()) { $("openSettings").click(); settings.openGh(); toast("Connecte d'abord GitHub pour demander à Claude"); return; }
    try {
      await gh("/actions/workflows/suggest.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main", inputs: { more: true } }) });
      ls.set("sugPending", Date.now()); render(false); sugPoll();
      toast("Demande envoyée à Claude, réponse dans 1 à 3 minutes");
    } catch (e) { toast(e.status === 404 ? "Échec : le jeton GitHub doit avoir le droit « Actions »" : `Échec : ${e.message}`); }
  };
}

// ---------- Onglet Classements (docs/data/rankings.json, préparé par scripts/rank.mjs) ----------
const TROPHY = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>';
const RK_IC = {
  recherche: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  reunions: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  bureau: SG_IC.excel, compta: SG_IC.comptabilite,
  presentations: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4M8 20h8M7 12l3-3 2 2 4-4"/>',
  jeux: '<path d="M6 11h4M8 9v4M15 12h.01M18 10h.01"/><path d="M17.3 5H6.7a4 4 0 0 0-4 3.6l-.7 6.6A2.5 2.5 0 0 0 6.4 17L9 14h6l2.6 3a2.5 2.5 0 0 0 4.4-1.8l-.7-6.6A4 4 0 0 0 17.3 5z"/>',
};
const rkIcon = (id) => (RK_IC[id] ? SVG(RK_IC[id], 1.8) : thIcon(id));
let RANK = ls.get("rankCache", null), rankDom = ls.get("rankDom", "assistants"), rankOpen = new Set(), rankTimer = null;
async function loadRank() {
  try { RANK = await (await fetch(`data/rankings.json?t=${Date.now()}`, { cache: "no-store" })).json(); ls.set("rankCache", RANK); } catch {}
  if (DATA && state.view === "rank") render(false);
}
// Après « Actualiser » : on regarde toutes les 30 s si le classement a été refait (40 min max).
function rankPoll() {
  clearTimeout(rankTimer);
  const p = ls.get("rankPending", null);
  if (!p) return;
  if (Date.now() - p.t > 40 * 60 * 1000) { ls.set("rankPending", null); if (state.view === "rank") render(false); return; }
  rankTimer = setTimeout(async () => {
    await loadRank();
    if (Date.parse(RANK?.domains?.[p.d]?.updatedAt ?? 0) > p.t) {
      ls.set("rankPending", null); toast("✓ Classement actualisé", { label: "Voir", fn: () => { rankDom = p.d; state.view = "rank"; renderNav(); render(true); } });
      if (state.view === "rank") render(false);
    } else rankPoll();
  }, 30000);
}
const rkDate = (iso) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
function rkMove(i, k) {
  if (i.prevRank == null) return "";
  const d = i.prevRank - (k + 1);
  return d > 0 ? `<span class="rk-mv up" title="Avant : ${i.prevRank}e">↑${d}</span>` : d < 0 ? `<span class="rk-mv down" title="Avant : ${i.prevRank}e">↓${-d}</span>` : "";
}
// Tableau triable : clic sur un en-tête (ou « Trier par » sur mobile), filtres version gratuite et budget.
let rankSort = ls.get("rankSort", { k: "rank", dir: 1 }), rankFree = false, rankBudget = 0;
const rkLogo = (i) => i.logo ? `<span class="rk-logo"><img src="${esc(i.logo)}" alt="" loading="lazy"><i>${esc(i.name[0])}</i></span>`
  : `<span class="rk-logo nologo" style="--h:${hueOf(i.name.split(" ")[0])}"><i>${esc(i.name[0])}</i></span>`;
const rkFree = (i) => (i.free ? '<span class="rk-free">Gratuit</span>' : "");
function rkSorted(D) {
  const rows = D.items.map((i, k) => ({ ...i, rank: k + 1 }))
    .filter((i) => (!rankFree || i.free) && (!rankBudget || (i.price?.monthlyEur != null && i.price.monthlyEur <= rankBudget)));
  const { k, dir } = rankSort;
  const val = (i) => k === "rank" ? i.rank : k === "name" ? i.name.toLowerCase() : k === "score" ? -i.score
    : k === "price" ? (i.price?.monthlyEur ?? (dir > 0 ? Infinity : -Infinity)) : -(i.subscores?.[Number(k.slice(1))] ?? 0);
  return rows.sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : a.rank - b.rank) * dir; });
}
function renderRank(feed) {
  const list = RANK?.list?.length ? RANK.list : Object.keys(RANK?.domains ?? {}).map((id) => ({ id, label: id[0].toUpperCase() + id.slice(1) }));
  if (!list.length) list.push({ id: "assistants", label: "Assistants (chat)" });
  if (!list.some((d) => d.id === rankDom)) rankDom = list[0].id;
  const D = RANK?.domains?.[rankDom], label = list.find((d) => d.id === rankDom).label;
  const pending = ls.get("rankPending", null), busy = pending?.d === rankDom;
  if (D && /^c\d$/.test(rankSort.k) && Number(rankSort.k.slice(1)) >= D.criteria.length) rankSort = { k: "rank", dir: 1 };
  const rows = D ? rkSorted(D) : [];
  const cols = D ? [["rank", "#"], ["name", "IA"], ["score", "Note"], ...D.criteria.map((c, j) => ["c" + j, c]), ["price", "Prix"]] : [];
  const th = ([k, t]) => `<th class="rk-c-${k.replace(/\d/, "")}${rankSort.k === k ? " on" : ""}" data-k="${k}" aria-sort="${rankSort.k === k ? (rankSort.dir > 0 ? "ascending" : "descending") : "none"}"><button>${esc(t)}<span class="ar">${rankSort.k === k ? (rankSort.dir > 0 ? "↑" : "↓") : ""}</span></button></th>`;
  $("title").textContent = "Classements";
  $("sum").innerHTML = `<span class="dash">—</span>${esc(label)}`;
  feed.innerHTML = `<div class="rk-view">
    <div class="rk-doms">${list.map((d) => `<button class="sg-chip${RANK?.domains?.[d.id] ? "" : " soon"}" data-d="${esc(d.id)}" aria-pressed="${d.id === rankDom}"${RANK?.domains?.[d.id] ? "" : ' title="Classement en préparation"'}><span class="sg-ic xs">${rkIcon(d.id)}</span>${esc(d.label)}</button>`).join("")}</div>
    <div class="rk-head">
      <span class="sg-ic">${rkIcon(rankDom)}</span>
      <div><h3>${esc(label)}</h3><p class="rk-meta">${D ? `${D.items.length} IA classées · mis à jour le ${rkDate(D.updatedAt)}` : "Classement en préparation"}</p></div>
      <button class="btn" id="rkRefresh"${pending ? " disabled" : ""}>${busy ? '<span class="ld"></span>Claude compare…' : "Actualiser"}</button>
    </div>
    ${busy ? '<div class="sg-wait"><span class="ld"></span>Claude compare les IA (tests, comparatifs, forums), ça prend 5 à 20 minutes.</div>' : ""}
    ${D ? `
    <div class="rk-tools">
      <label class="rk-sortsel">Trier par <select id="rkSort">${cols.map(([k, t]) => `<option value="${k}"${rankSort.k === k ? " selected" : ""}>${esc(k === "rank" ? "Classement" : k === "price" ? "Prix (le moins cher)" : t)}</option>`).join("")}</select></label>
      <button class="sg-chip" id="rkFree" aria-pressed="${rankFree}">Version gratuite</button>
      <label class="rk-budget">Budget <select id="rkBudget">${[[0, "Tous"], [10, "≤ 10 €/mois"], [20, "≤ 20 €/mois"], [30, "≤ 30 €/mois"], [60, "≤ 60 €/mois"]].map(([v, t]) => `<option value="${v}"${rankBudget === v ? " selected" : ""}>${t}</option>`).join("")}</select></label>
      <span class="rk-count">${rows.length < D.items.length ? `${rows.length} sur ${D.items.length}` : ""}</span>
    </div>
    <div class="rk-wrap"><table class="rk-table">
      <thead><tr>${cols.map(th).join("")}<th class="rk-c-x"></th></tr></thead>
      <tbody>${rows.map((i) => { const key = rankDom + i.name, open = rankOpen.has(key); return `
        <tr class="rk-row${open ? " open" : ""}${i.rank <= 3 ? " m" + i.rank : ""}" data-key="${esc(key)}" tabindex="0" aria-expanded="${open}">
          <td class="rk-c-rank"><span class="rk-n">${i.rank}</span></td>
          <td class="rk-c-name"><div class="rk-id">${rkLogo(i)}<span class="rk-name"><b>${esc(i.name)}</b>${rkMove(i, i.rank - 1)}<small>${esc(i.maker)}</small></span></div></td>
          <td class="rk-c-score"><span class="rk-score"><b>${i.score}</b><i><i style="width:${i.score}%"></i></i></span></td>
          ${D.criteria.map((_, j) => `<td class="rk-c-c"><span class="rk-sc s${Math.min(10, Math.max(0, i.subscores[j] ?? 0)) >= 8 ? "h" : (i.subscores[j] ?? 0) >= 6 ? "m" : "l"}">${i.subscores[j] ?? "–"}</span></td>`).join("")}
          <td class="rk-c-price"><span class="rk-price"><b>${esc(i.price?.text || "—")}</b>${rkFree(i)}</span></td>
          <td class="rk-c-x"><svg class="rk-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></td>
        </tr>
        <tr class="rk-det"${open ? "" : " hidden"}><td colspan="${cols.length + 1}"><div class="rk-more">
          <p class="rk-verdict">${esc(i.verdict)}</p>
          <div class="rk-pc">
            <section class="rk-box pro"><h5>${SVG('<path d="M20 6 9 17l-5-5"/>', 2.6)}Points forts</h5><ul>${i.strengths.map((x) => `<li>${esc(x)}</li>`).join("") || "<li>—</li>"}</ul></section>
            <section class="rk-box con"><h5>${SVG('<path d="M18 6 6 18M6 6l12 12"/>', 2.6)}Points faibles</h5><ul>${i.weaknesses.map((x) => `<li>${esc(x)}</li>`).join("") || "<li>—</li>"}</ul></section>
          </div>
          <table class="rk-fiche"><tbody>
            ${i.bestFor ? `<tr><th>Idéal pour</th><td>${esc(i.bestFor)}</td></tr>` : ""}
            <tr><th>Offre la moins chère</th><td>${i.price?.plan ? `<b>${esc(i.price.plan)}</b> · ` : ""}${esc(i.price?.text || "Non précisé")}${i.price?.note ? `<small>${esc(i.price.note)}</small>` : ""}</td></tr>
            <tr><th>Version gratuite</th><td>${i.free ? '<span class="rk-free">Oui</span>' : "Non"}</td></tr>
            ${D.criteria.map((c, j) => `<tr class="crit"><th>${esc(c)}</th><td><div class="rk-crit"><span class="rk-bar"><i style="width:${(i.subscores[j] ?? 0) * 10}%"></i></span><b>${i.subscores[j] ?? "–"}</b><small>/10</small></div></td></tr>`).join("")}
          </tbody></table>
          ${i.url ? `<a class="rk-site" href="${esc(i.url)}" target="_blank" rel="noopener">Site officiel ${SVG('<path d="M7 17 17 7M8 7h9v9"/>', 2.2)}</a>` : ""}
        </div></td></tr>`; }).join("")}</tbody>
    </table>${rows.length ? "" : '<div class="empty">Aucune IA ne correspond à ces filtres.</div>'}</div>
    ${D.method ? `<p class="rk-method">${esc(D.method)}</p>` : ""}
    ${D.sources?.length ? `<p class="rk-src">Sources : ${D.sources.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}</a>`).join(" · ")}</p>` : ""}`
    : `<div class="empty">Le classement de ce domaine n'est pas encore prêt : il sera fait dans les prochaines nuits, ou tout de suite avec « Actualiser ».</div>`}</div>`;
  // Logo introuvable : on affiche l'initiale (gestionnaire posé ici, la CSP interdit le code dans la page).
  feed.querySelectorAll(".rk-logo img").forEach((im) => { const bad = () => { im.parentElement.classList.add("nologo"); im.remove(); }; if (im.complete && !im.naturalWidth) bad(); else im.onerror = bad; });
  const on = feed.querySelector(".rk-doms [aria-pressed=true]"), row = on?.parentElement;
  if (on && row.scrollWidth > row.clientWidth) row.scrollLeft = on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2; // domaine choisi visible sur mobile
  feed.querySelectorAll(".rk-doms [data-d]").forEach((b) => (b.onclick = () => { rankDom = b.dataset.d; ls.set("rankDom", rankDom); render(false); }));
  const setSort = (k, dir) => { rankSort = { k, dir }; ls.set("rankSort", rankSort); render(false); };
  feed.querySelectorAll(".rk-table th[data-k]").forEach((h) => (h.querySelector("button").onclick = () => {
    const k = h.dataset.k; setSort(k, rankSort.k === k ? -rankSort.dir : 1);
  }));
  if ($("rkSort")) {
    $("rkSort").onchange = (e) => setSort(e.target.value, 1);
    $("rkFree").onclick = () => { rankFree = !rankFree; render(false); };
    $("rkBudget").onchange = (e) => { rankBudget = Number(e.target.value); render(false); };
  }
  feed.querySelectorAll(".rk-row").forEach((tr) => {
    const toggle = () => {
      const key = tr.dataset.key, open = !rankOpen.has(key);
      open ? rankOpen.add(key) : rankOpen.delete(key);
      tr.classList.toggle("open", open); tr.setAttribute("aria-expanded", open); tr.nextElementSibling.hidden = !open;
    };
    tr.onclick = (e) => { if (!e.target.closest("a")) toggle(); };
    tr.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } };
  });
  $("rkRefresh").onclick = async () => {
    if (!connected()) { $("openSettings").click(); settings.openGh(); toast("Connecte d'abord GitHub pour demander à Claude"); return; }
    try {
      await gh("/actions/workflows/rankings.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main", inputs: { domain: rankDom } }) });
      ls.set("rankPending", { d: rankDom, t: Date.now() }); render(false); rankPoll();
      toast("Demande envoyée à Claude, réponse dans 5 à 20 minutes");
    } catch (e) { toast(e.status === 404 ? "Échec : le jeton GitHub doit avoir le droit « Actions »" : `Échec : ${e.message}`); }
  };
}

// ---------- Onglet Sources (config/sources.json dans le dépôt) ----------
const srcTotal = () => (SOURCES ? SOURCES.rss.length + SOURCES.search.officialSitesWithoutRss.length + SOURCES.search.xAccounts.length : "");
async function loadSources() {
  try {
    if (connected()) SOURCES = (await readJson(SOURCES_PATH)).json;
    else {
      const r = await fetch(`https://raw.githubusercontent.com/${repo()}/main/${SOURCES_PATH}?t=${Date.now()}`, { cache: "no-store" });
      if (!r.ok) throw new Error(r.status);
      SOURCES = await r.json();
    }
    ls.set("sourcesCache", SOURCES);
  } catch { /* on garde la dernière version connue */ }
  if (DATA) { renderNav(); if (state.view === "sources") render(false); }
}
async function changeSources(change, message) {
  if (!connected()) { $("openSettings").click(); settings.openGh(); toast("Connecte d'abord GitHub pour modifier les sources"); return false; }
  try {
    SOURCES = await updateJson(SOURCES_PATH, (json) => { change(json); return json; }, message);
    ls.set("sourcesCache", SOURCES); renderNav(); render(false);
    return true;
  } catch (e) { toast(`Échec : ${e.message}`); return false; }
}
function setupAddSource() {
  const box = $("addsrc");
  if (!box) return;
  const kind = () => box.querySelector("input[name=kind]:checked").value;
  const sync = () => {
    const x = kind() === "x";
    $("srcVal").placeholder = x ? "@compte ou lien x.com/compte" : "Adresse du site : exemple.com/blog";
    $("srcName").style.display = x ? "none" : "";
    $("srcHint").textContent = x ? "Claude regardera les derniers messages de ce compte X lors de la recherche web." : "Claude vérifiera ce site lors de la recherche web, aux heures choisies dans les Paramètres.";
  };
  box.querySelectorAll("input[name=kind]").forEach((r) => (r.onchange = () => { sync(); $("srcVal").focus(); }));
  sync();
  $("addOpen").onclick = () => { box.classList.add("open"); $("srcVal").focus(); };
  $("addClose").onclick = () => box.classList.remove("open");
  $("srcVal").onkeydown = $("srcName").onkeydown = (e) => { if (e.key === "Enter") $("srcAdd").click(); };
  $("srcAdd").onclick = async () => {
    const raw = $("srcVal").value.trim();
    let value;
    if (kind() === "x") {
      // @compte, compte, x.com/compte ou twitter.com/compte → @compte
      const m = raw.replace(/^https?:\/\//, "").replace(/^(www\.)?(x|twitter)\.com\//i, "").replace(/^@/, "").split(/[/?#]/)[0];
      if (!/^[A-Za-z0-9_]{1,15}$/.test(m)) { toast("Compte X invalide : écris par exemple @perplexity_ai"); return; }
      value = "@" + m;
    } else {
      value = raw.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "");
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(value)) { toast("Adresse invalide : écris par exemple exemple.com/blog"); return; }
    }
    const sr = SOURCES?.search ?? { officialSitesWithoutRss: [], xAccounts: [] };
    const all = [...sr.officialSitesWithoutRss.map((u) => u.split(" ")[0]), ...sr.xAccounts, ...(SOURCES?.rss ?? []).map((r) => r.url.replace(/^https?:\/\/(www\.)?/, ""))];
    if (all.some((a) => a.toLowerCase() === value.toLowerCase())) { toast("Cette source est déjà dans la liste"); return; }
    const name = kind() === "site" ? $("srcName").value.trim().replace(/[()]/g, "") : "";
    const entry = kind() === "x" ? value : name ? `${value} (${name})` : value;
    const btn = $("srcAdd"); btn.classList.add("busy");
    const ok = await changeSources((j) => { (kind() === "x" ? j.search.xAccounts : j.search.officialSitesWithoutRss).push(entry); }, `Source ajoutée depuis l'appli : ${value}`);
    btn.classList.remove("busy");
    if (ok) toast(`✓ ${value} ajouté${kind() === "x" ? "" : "e"} aux sources`);
  };
  $("feed").querySelectorAll(".del").forEach((b) => (b.onclick = async () => {
    const list = b.dataset.k === "x" ? "xAccounts" : "officialSitesWithoutRss", entry = b.dataset.v;
    if (!confirm(`Retirer « ${entry} » des sources ?`)) return;
    const ok = await changeSources((j) => { j.search[list] = j.search[list].filter((e) => e !== entry); }, `Source retirée depuis l'appli : ${entry}`);
    if (ok) toast(`${entry} retiré des sources`, { label: "Annuler", fn: () => changeSources((j) => { if (!j.search[list].includes(entry)) j.search[list].push(entry); }, `Source remise depuis l'appli : ${entry}`) });
  }));
}
function renderSources(feed) {
  $("title").textContent = "Sources";
  $("sum").innerHTML = SOURCES ? `<span class="dash">—</span>${srcTotal()} sources` : "";
  if (!SOURCES) { feed.innerHTML = '<div class="loading">Chargement des sources…</div>'; return; }
  const run = runHours(S), searchOn = S.autoUpdates && S.autoSearch;
  const now = new Date().getHours(), next = run.find((h) => h > now) ?? run[0];
  const hl = (a) => a.map((h) => h + " h").join(", ");
  const quietOn = S.quietStart !== S.quietEnd;
  const every = S.everyHours === 1 ? "Toutes les heures" : S.everyHours === 24 ? "Une fois par jour" : `Toutes les ${S.everyHours} h`;
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
  const feedOk = Object.fromEntries((DATA.feeds ?? []).map((f) => [f.name, f]));
  const sr = SOURCES.search;
  feed.innerHTML = `
    <div class="how">
      <div><div class="k">Flux RSS</div><div class="v">${S.autoUpdates ? `${run.length} fois par jour` : "Désactivés"}</div>
        <div class="s">${S.autoUpdates ? `${every} + heures obligatoires (${hl(S.mandatoryHours)})` : "Les mises à jour automatiques sont coupées"}</div></div>
      <div><div class="k">Recherche web par Claude</div><div class="v">${searchOn ? `${S.searchHours.length} fois par jour` : "Désactivée"}</div>
        <div class="s">${searchOn ? `À ${hl(S.searchHours)} · sites sans RSS et comptes X` : "Ne cherche pas sur le web"}${DATA.lastSearchAt ? ` · dernière ${ago(DATA.lastSearchAt)}` : ""}</div></div>
      ${PAUSED() ? `<div><div class="k">Prochaine vérification</div><div class="v">Reprise ${untilTxt(DATA.pause.until).replace(/^jusqu'(à|au) /, (m, w) => (w === "à" ? "à " : "le "))}</div>
        <div class="s">Limite de l'abonnement Claude atteinte : les news en attente seront traitées à la reprise · dernière vérification ${ago(DATA.generatedAt)}</div></div>`
      : `<div><div class="k">Prochaine vérification</div><div class="v">${run.length ? `${next <= now ? "Demain à " : "À "}${next === 0 ? "minuit" : next + " h"}` : "—"}</div>
        <div class="s">Dernière ${ago(DATA.generatedAt)}${quietOn ? ` · pause de nuit de ${S.quietStart} h à ${S.quietEnd} h` : ""}</div></div>`}
    </div>
    <div class="addsrc" id="addsrc">
      <button class="btn" id="addOpen">+ Ajouter une source</button>
      <div class="addbox">
        <h4>Ajouter une source</h4>
        <div class="kind" role="radiogroup">
          <label><input type="radio" name="kind" value="site" checked><span class="rd"></span>Site web</label>
          <label><input type="radio" name="kind" value="x"><span class="rd"></span>Compte X</label>
        </div>
        <div class="addf">
          <input id="srcVal" autocomplete="off">
          <input id="srcName" placeholder="Nom (facultatif) : « Blog de Perplexity »" autocomplete="off">
        </div>
        <p class="hint" id="srcHint"></p>
        <div class="ask-row"><button class="uv" id="srcAdd"><span class="ld"></span>Ajouter</button><button class="btn" id="addClose">Annuler</button></div>
      </div>
    </div>
    <div class="day">Flux RSS <span class="n">lus à chaque mise à jour</span></div>
    <p class="note">« Généraliste » : site qui ne parle pas que d'IA, on ne garde que les articles qui en parlent.</p>
    <div class="src-grid">${SOURCES.rss.map((r) => { const f = feedOk[r.name]; return `
      <div class="src"><div class="av">${esc(r.name[0])}</div><div class="tx"><div class="nm">${esc(r.name)}</div>
        <div class="mt">${esc(host(r.url))} · ${esc((r.lang ?? "").toUpperCase())}${f && !f.ok ? ` · ${esc(f.error ?? "erreur")}` : ""}</div></div>
        ${f && !f.ok ? '<span class="bd err" title="Ce flux n\'a pas pu être lu à la dernière mise à jour">En panne</span>' : `<span class="bd">${r.type === "officiel" ? "Officiel" : r.aiFocused ? "Média IA" : "Généraliste"}</span>`}</div>`; }).join("")}</div>
    <div class="day">Sites web sans RSS <span class="n">vérifiés par la recherche web</span></div>
    <div class="src-grid">${sr.officialSitesWithoutRss.map((u) => { const [d, ...rest] = u.split(" "); return `
      <div class="src"><div class="av">${esc(d[0].toUpperCase())}</div><div class="tx"><div class="nm">${esc(d)}</div>
        <div class="mt">${esc(rest.join(" ").replace(/[()]/g, "")) || "Site officiel"}</div></div><button class="del" data-k="site" data-v="${esc(u)}" title="Retirer cette source">✕</button></div>`; }).join("")}</div>
    <div class="day">Comptes X <span class="n">vérifiés par la recherche web</span></div>
    <div class="xs">${sr.xAccounts.map((a) => `<span>${esc(a)}<button class="del" data-k="x" data-v="${esc(a)}" title="Retirer ce compte">✕</button></span>`).join("")}</div>`;
  setupAddSource();
}

// ---------- Recherche ----------
const q = $("q");
q.oninput = () => { state.q = q.value; $("search").classList.toggle("has", !!q.value); render(false); };
$("qClr").onclick = () => { q.value = ""; q.oninput(); q.focus(); };
addEventListener("keydown", (e) => {
  if (e.key === "/" && document.activeElement !== q && !document.body.matches(".open-sheet,.open-reader") && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) { e.preventDefault(); q.focus(); }
  if (e.key === "Escape" && document.activeElement === q) { q.value ? $("qClr").click() : q.blur(); }
});

// ---------- Lecture d'une news ----------
function openReader(i, list) {
  rList = list ?? shown.slice(); rPos = i; fillReader(); $("rBody").scrollTop = 0;
  document.body.classList.add("open-reader");
  history.replaceState(null, "", "#" + rList[rPos].id);
}
function media(s) {
  const yt = ytId(s), v = s.video;
  if (yt) return `<div class="r-media"><img alt="" src="https://i.ytimg.com/vi/${yt}/hqdefault.jpg"><button class="play" data-yt="${yt}"><span>▶</span>Vidéo de démo</button></div>`;
  if (v?.type === "mp4" && /^https:\/\//.test(v.url)) return `<div class="r-media"><video src="${safeUrl(v.url)}" controls preload="none" playsinline${s.img ? ` poster="${safeUrl(s.img)}"` : ""}></video></div>`;
  const img = s.img ? `<div class="r-media"><img class="r-img" alt="" src="${safeUrl(s.img)}"></div>` : "";
  if (v?.type === "x" && /^https:\/\/x\.com\//.test(v.url)) return img + `<div class="r-media x"><a class="x-link" href="${safeUrl(v.url)}" target="_blank" rel="noopener">▶ Voir la démo vidéo sur X</a></div>`;
  return img;
}
const known = (t) => t && !/^non précisé/i.test(t.trim());
const R_FOOT = document.querySelector(".r-foot"); // gardé en mémoire : le contenu de la news est remplacé à chaque fois
function fillReader() {
  const s = rList[rPos]; if (!s) return;
  if (s.sug) { $("reader").dataset.th = ""; return fillSug(s); }
  const t = TH[s.theme] || { color: "#888", label: s.theme }, isRead = READ.has(s.id) && !FAV.has(s.id);
  $("rPos").textContent = `${rPos + 1} / ${rList.length}`;
  $("rPrev").disabled = rPos === 0; $("rNext").disabled = rPos === rList.length - 1;
  $("reader").dataset.th = s.theme;
  $("rBody").innerHTML = `
    ${media(s)}
    <div class="r-top2 v2only">${stPill(s.status)}<span class="thc">${thIcon(s.theme)}${esc(t.label)}</span>${s.importance >= 3 ? '<span class="hot">Majeur</span>' : ""}${"speechSynthesis" in window ? `<button class="listen" id="rListen" title="Écouter la news à voix haute">${SVG('<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>')}<span>Écouter</span></button>` : ""}</div>
    <div class="r-info"><span class="ri-a"><span class="sdot ${esc(s.status)}"></span>${STATUS[s.status]} · ${esc(t.label)} · </span>${when(s)} · ${s.srcs.length ? `<button class="srcbtn" id="srcBtn" aria-expanded="false" title="Voir les sources">${sources(s)}<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>` : sources(s)}${s.importance >= 3 ? ' <span class="hot">Majeur</span>' : ""}</div>
    ${s.srcs.length ? `<div class="r-src" id="rSrc"><div class="links">${s.srcs.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}<small>${esc(SRC_TYPE[x.type] ?? "")}</small><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M8 7h9v9"/></svg></a>`).join("")}</div></div>` : ""}
    <div class="ais">${V2() ? aiChips(s, 6) : aiPills(s)}</div>
    <h2>${esc(s.title)}</h2>
    ${s.intro && !knowsAi(s.intro.ai) ? `<div class="r-sec intro" id="rIntro"><h4><i>${SVG('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5h.01"/>')}</i>C'est quoi, ${esc(s.intro.ai)} ?</h4>${lines(s.intro.text)}<label class="know"><input type="checkbox" id="rKnow"><span>Je connais ${esc(s.intro.ai)}, ne plus l'expliquer</span></label></div>` : ""}
    <div class="r-sec"><h4><i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg></i>Ce que ça fait</h4>${lines(s.quoi)}</div>
    <div class="r-sec you"><h4><i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg></i>Ce que ça change pour toi</h4>${lines(s.change)}</div>
    ${known(s.dispo) || known(s.essayer) ? `<dl class="facts">${known(s.dispo) ? `<div><dt>Pour qui</dt><dd>${lines(s.dispo)}</dd></div>` : ""}${known(s.essayer) ? `<div><dt>L'essayer</dt><dd>${lines(s.essayer)}</dd></div>` : ""}</dl>` : ""}
    <div class="ask" id="ask"></div>`;
  // Les boutons Favori / Lu / Suivante sont tout en bas de la news (on les voit en descendant).
  $("rBody").appendChild(R_FOOT);
  $("rBody").querySelectorAll(".r-media img").forEach((im) => (im.onerror = () => { if (!im.nextElementSibling) im.parentElement.remove(); }));
  const kn = $("rKnow");
  if (kn) kn.onchange = () => {
    const name = s.intro.ai, key = aiKey(name);
    mark(key, "known");
    $("rIntro").classList.add("gone"); setTimeout(() => $("rIntro")?.remove(), 350);
    toast(`${name} ne sera plus expliqué`, { label: "Annuler", fn: () => { mark(key, "unknown"); if (rList[rPos] === s) fillReader(); } });
  };
  const sb = $("srcBtn");
  if (sb) sb.onclick = () => { const open = $("rSrc").classList.toggle("open"); sb.setAttribute("aria-expanded", open); };
  const play = $("rBody").querySelector(".play");
  if (play) play.onclick = () => {
    const f = document.createElement("iframe");
    f.src = `https://www.youtube-nocookie.com/embed/${play.dataset.yt}?autoplay=1&playsinline=1&rel=0`;
    f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen"; f.allowFullscreen = true;
    play.parentElement.replaceChildren(f);
  };
  renderAsk(s);
  if ($("rListen")) $("rListen").onclick = () => speak(s);
  const m = $("rMark");
  m.innerHTML = isRead ? UNDO + '<span class="l">Marquer comme non lue</span><span class="s">Non lu</span>' : CHECK + '<span class="l">Marquer comme lue</span><span class="s">Lu</span>';
  m.onclick = () => (isRead ? moveNews(s, "feed") : readNext(s));
  const f = $("rFav"), isFav = FAV.has(s.id);
  f.classList.toggle("on", isFav);
  f.innerHTML = isFav ? STAR_ON + '<span class="l">En favori</span><span class="s">Favori</span>' : STAR + '<span class="l">Garder en favori</span><span class="s">Favori</span>';
  f.title = isFav ? "Retirer des favoris" : "Garder cette news dans Favoris, sans limite de temps";
  f.onclick = () => moveNews(s, isFav ? "feed" : "fav");
}

// Lecture d'une suggestion : même fenêtre que les news (pourquoi c'est utile, étapes, source).
function fillSug(s) {
  const isFav = FAV.has(s.id), isRead = READ.has(s.id) && !isFav;
  $("rPos").textContent = `${rPos + 1} / ${rList.length}`;
  $("rPrev").disabled = rPos === 0; $("rNext").disabled = rPos === rList.length - 1;
  $("rBody").innerHTML = `
    <div class="r-info">${esc(sgDomLabel(s.domain))} · ${dayLabel(s.day + "T12:00:00")}${s.source ? ` · <a class="srcbtn" href="${safeUrl(s.source.url)}" target="_blank" rel="noopener">${esc(s.source.name)}<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M8 7h9v9"/></svg></a>` : ""}${s.importance >= 3 ? ' <span class="hot">À ne pas rater</span>' : ""}</div>
    <div class="ais">${sgPill(s)}</div>
    <h2>${esc(s.title)}</h2>
    <div class="r-sec you"><h4><i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg></i>Ce que ça change pour toi</h4>${lines(s.why)}</div>
    ${s.steps?.length ? `<div class="r-sec"><h4><i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/></svg></i>Comment faire</h4><ol class="r-steps">${s.steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></div>` : ""}`;
  $("rBody").appendChild(R_FOOT);
  const m = $("rMark");
  m.innerHTML = isRead ? UNDO + '<span class="l">Marquer comme non lue</span><span class="s">Non lu</span>' : CHECK + '<span class="l">Marquer comme lue</span><span class="s">Lu</span>';
  m.onclick = () => (isRead ? moveNews(s, "feed") : readNext(s));
  const f = $("rFav");
  f.classList.toggle("on", isFav);
  f.innerHTML = isFav ? STAR_ON + '<span class="l">En favori</span><span class="s">Favori</span>' : STAR + '<span class="l">Garder en favori</span><span class="s">Favori</span>';
  f.title = isFav ? "Retirer des favoris" : "Garder cette suggestion dans Favoris";
  f.onclick = () => moveNews(s, isFav ? "feed" : "fav");
}

// ---------- Demander plus de détails ----------
// La demande lance le workflow « details.yml » sur GitHub (avec l'abonnement Claude). Claude relit la news et ses
// sources, puis la réponse est ajoutée à docs/data/details.json. L'appli la récupère toute seule (1 à 3 minutes).
const TOPICS = ["Disponible en France ?", "Prix / abonnement", "Comment l'essayer", "Comparer avec les autres IA", "Plus de contexte"];
const DETAILS_PATH = "docs/data/details.json";
const PENDING = ls.get("asked", {}); // { idDeLaNews: [{ rid, topics, question, at }] }
let DETAILS = ls.get("detailsCache", {});
const savePending = () => ls.set("asked", PENDING);
let pollTimer = null;
async function fetchDetails() {
  try {
    DETAILS = connected() ? (await readJson(DETAILS_PATH)).json : await (await fetch(`data/details.json?t=${Date.now()}`, { cache: "no-store" })).json();
    ls.set("detailsCache", DETAILS);
  } catch { /* on garde la dernière version connue */ }
  for (const [id, list] of Object.entries(PENDING)) {
    const done = new Set((DETAILS[id] ?? []).map((d) => d.rid));
    const keep = [];
    for (const p of list) {
      if (done.has(p.rid)) {
        const st = NEWS.find((x) => x.id === id);
        toast(`✓ Claude a répondu${st ? ` : ${st.title.slice(0, 50)}${st.title.length > 50 ? "…" : ""}` : ""}`, st ? { label: "Voir", fn: () => openReader(0, [st]) } : undefined);
      } else if (Date.now() - p.at > 20 * 60e3) toast("Une demande à Claude n'a pas abouti. Tu peux la refaire.");
      else keep.push(p);
    }
    if (keep.length) PENDING[id] = keep; else delete PENDING[id];
  }
  savePending();
  const cur = rList[rPos];
  if (cur && document.body.classList.contains("open-reader") && $("askCards")) renderCards(cur);
}
function schedulePoll() {
  clearTimeout(pollTimer);
  if (Object.keys(PENDING).length) pollTimer = setTimeout(async () => { await fetchDetails(); schedulePoll(); }, 10000);
}
const fmtAt = (iso) => (dayDiff(iso) <= 0 ? "à " + fmtTime(new Date(iso)) : when({ date: iso }).replace(/^./, (c) => c.toLowerCase()));
const asked = (d) => [d.topics?.length ? d.topics.map(esc).join(" · ") : "", d.question ? `« ${esc(d.question)} »` : ""].filter(Boolean).join(" · ");
function cardsHtml(s) {
  const answers = DETAILS[s.id] ?? [], pending = PENDING[s.id] ?? [];
  return answers.map((d) => `<div class="ask-ans${d.error ? " err" : ""}">
      <div class="t">${SPARK} ${d.error ? "Pas de réponse" : "Réponse de Claude"}<span class="when">${fmtAt(d.at)}</span></div>
      ${asked(d) ? `<p class="asked">Tu as demandé : ${asked(d)}</p>` : ""}
      ${d.error ? `<p>${esc(d.error)}</p>` : `<div class="ans">${lines(d.answer ?? "")}</div>`}
      ${d.sources?.length ? `<div class="links">${d.sources.filter((x) => /^https?:\/\//.test(x.url)).map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.name)}<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M8 7h9v9"/></svg></a>`).join("")}</div>` : ""}
    </div>`).join("") + pending.map((p) => `<div class="ask-ans wait">
      <div class="t">${SPARK} <span class="pending">Claude cherche…</span><span class="when">demandé ${fmtAt(new Date(p.at).toISOString())}</span></div>
      ${asked(p) ? `<p class="asked">Tu as demandé : ${asked(p)}</p>` : ""}
      <p class="hint">La réponse arrive en général en 1 à 3 minutes. Tu peux continuer à lire, elle s'affichera ici.</p>
    </div>`).join("");
}
// Met à jour les réponses sans toucher à la question en cours d'écriture.
function renderCards(s) {
  const has = !!((DETAILS[s.id] ?? []).length || (PENDING[s.id] ?? []).length);
  $("askCards").innerHTML = cardsHtml(s);
  $("askBtn").innerHTML = `${SPARK} ${has ? "Poser une autre question" : "Demander plus de détails"}`;
  $("ask").classList.toggle("has", has);
}
function renderAsk(s) {
  const box = $("ask");
  box.classList.remove("open");
  box.innerHTML = `<div id="askCards"></div><button class="ask-btn" id="askBtn"></button>
    <div class="ask-box"><h4>${SPARK} Demander plus de détails</h4>
      <p class="hint">Choisis ce qui t'intéresse, ou pose ta propre question. Claude relit la news et ses sources, puis sa réponse s'affiche ici.</p>
      <div class="topics">${TOPICS.map((t) => `<button class="topic" aria-pressed="false">${esc(t)}</button>`).join("")}</div>
      <textarea id="askQ" maxlength="800" placeholder="Ta question (facultatif) : « Est-ce que ça marche sur Android ? »"></textarea>
      <div class="ask-row"><button class="uv" id="askSend"><span class="ld"></span>Envoyer à Claude</button><button class="btn" id="askClose">Annuler</button></div>
    </div>`;
  renderCards(s);
  $("askBtn").onclick = () => { box.classList.add("open"); $("askQ").focus({ preventScroll: true }); box.querySelector(".ask-box").scrollIntoView({ behavior: "smooth", block: "nearest" }); };
  $("askClose").onclick = () => box.classList.remove("open");
  box.querySelectorAll(".topic").forEach((b) => (b.onclick = () => b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") !== "true")));
  $("askSend").onclick = async () => {
    const topics = [...box.querySelectorAll(".topic[aria-pressed=true]")].map((b) => b.textContent), question = $("askQ").value.trim();
    if (!topics.length && !question) { toast("Choisis un sujet ou écris ta question"); return; }
    if (!connected()) { $("openSettings").click(); settings.openGh(); toast("Connecte d'abord GitHub pour demander à Claude"); return; }
    const btn = $("askSend"); if (btn.classList.contains("busy")) return;
    btn.classList.add("busy");
    const rid = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    try {
      await gh("/actions/workflows/details.yml/dispatches", {
        method: "POST",
        body: JSON.stringify({ ref: "main", inputs: { story_id: s.id, request_id: rid, topics: topics.join("|"), question } }),
      });
      (PENDING[s.id] ??= []).push({ rid, topics, question, at: Date.now() });
      savePending(); schedulePoll(); renderAsk(s);
      toast("Demande envoyée à Claude, réponse dans 1 à 3 minutes");
    } catch (e) {
      btn.classList.remove("busy");
      toast(e.status === 404 ? "Échec : le jeton GitHub doit avoir le droit « Actions »" : `Échec : ${e.message}`);
    }
  };
}
// « Marquer comme lue » dans la lecture : la news part des « à lire » et la suivante s'affiche tout de suite.
function readNext(s) {
  moveNews(s, "read");
  rList.splice(rPos, 1);
  if (!rList.length) return closeAll();
  rPos = Math.min(rPos, rList.length - 1); fillReader(); $("rBody").scrollTop = 0;
  history.replaceState(null, "", "#" + rList[rPos].id);
}
const go = (d) => { const n = rPos + d; if (n >= 0 && n < rList.length) { rPos = n; fillReader(); $("rBody").scrollTop = 0; history.replaceState(null, "", "#" + rList[rPos].id); } };
const closeAll = () => {
  const b = document.body.classList;
  if (b.contains("open-reader")) {
    history.replaceState(null, "", location.pathname + location.search);
    if (b.contains("open-tri")) { b.remove("open-reader"); renderTri(); return; } // on revient au Tri express
  }
  b.remove("open-reader", "open-sheet", "open-menu", "open-tri");
};
$("rPrev").onclick = () => go(-1);
$("rNext").onclick = () => go(1);
$("rClose").onclick = closeAll;
$("close").onclick = $("scrim").onclick = closeAll;
addEventListener("keydown", (e) => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
  if (document.body.classList.contains("open-tri") && !document.body.classList.contains("open-reader") && !typing) {
    const k = { ArrowRight: "read", ArrowLeft: "skip", ArrowUp: "fav", Enter: "open" }[e.key];
    if (k) { e.preventDefault(); return triAct(k); }
    if (e.key === "Backspace" || e.key === "z") { e.preventDefault(); return triUndo(); }
  }
  if (V2() && !typing && (e.key === "t" || e.key === "T") && !e.metaKey && !e.ctrlKey && !document.body.matches(".open-tri,.open-reader,.open-sheet")) { e.preventDefault(); return openTri(); }
  if (e.key === "Escape") { closeAll(); $("filt").classList.remove("open"); }
  if (document.body.classList.contains("open-reader") && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName)) {
    if (e.key === "ArrowLeft") go(-1);
    if (e.key === "ArrowRight") go(1);
  }
});

// Lien direct vers une news (widget iPhone : …/#id) : on l'ouvre dans le panneau de lecture.
function openHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  if (!id || !DATA) return;
  if (id === "classements") { state.view = "rank"; renderNav(); render(true); history.replaceState(null, "", location.pathname + location.search); loadRank(); return; }
  if (id === "suggestions") { state.view = "suggest"; renderNav(); render(true); history.replaceState(null, "", location.pathname + location.search); loadSuggest(); return; }
  const i = shown.findIndex((s) => s.id === id);
  if (i >= 0) return openReader(i);
  const s = NEWS.find((x) => x.id === id);
  if (s) return openReader(0, [s]);
  const g = sgAll().find((x) => x.id === id);
  if (g) return openReader(0, [{ ...g, sug: true }]);
  if (!openHash.retried) { openHash.retried = true; load({ fresh: true }); } // news toute fraîche : on recharge une fois
}
addEventListener("hashchange", () => { if (!document.body.classList.contains("open-reader")) openHash(); });

// ---------- Toasts (avec bouton « Annuler » si besoin) ----------
function toast(msg, action) {
  const box = $("toasts");
  if (action) box.querySelectorAll(".toast.act").forEach((t) => t.remove());
  const t = document.createElement("div"); t.className = "toast" + (action ? " act" : ""); t.textContent = msg;
  const hide = () => { t.classList.add("out"); setTimeout(() => t.remove(), 300); };
  if (action) { const b = document.createElement("button"); b.textContent = action.label; b.onclick = () => { hide(); action.fn(); }; t.appendChild(b); }
  box.appendChild(t);
  setTimeout(hide, action ? 4000 : 2600);
}

// ---------- Menu de gauche : ouvrir / fermer ----------
// Téléphone : le menu sort de la gauche (bouton ☰, ou glisser le doigt depuis le bord gauche ; balayer vers la gauche pour le fermer).
const mobile = matchMedia("(max-width: 899px)");
function setMenu(open) { document.body.classList.toggle("open-menu", open && mobile.matches); $("sideTg").querySelector("span").textContent = mobile.matches ? "Fermer le menu" : "Masquer le menu"; }
$("menuBtn").onclick = () => setMenu(true);
mobile.addEventListener("change", () => setMenu(false));
setMenu(false);
(() => {
  const side = document.querySelector("aside.side");
  let sx = null, sy = 0, dx = 0, mode = "", locked = false;
  addEventListener("touchstart", (e) => {
    if (!mobile.matches || document.body.matches(".open-reader,.open-sheet")) return;
    const t = e.touches[0], open = document.body.classList.contains("open-menu");
    if (!open && t.clientX > 28) return;
    sx = t.clientX; sy = t.clientY; dx = 0; mode = open ? "close" : "open"; locked = false;
  }, { passive: true });
  addEventListener("touchmove", (e) => {
    if (sx === null) return;
    const t = e.touches[0]; dx = t.clientX - sx;
    if (!locked) {
      if (Math.abs(t.clientY - sy) > Math.abs(dx) + 4) { sx = null; return; } // geste vertical : on laisse défiler
      if (Math.abs(dx) < 8) return;
      locked = true; side.classList.add("dragging");
    }
    const w = side.offsetWidth;
    side.style.transform = `translateX(${mode === "open" ? Math.min(0, -w + dx) : Math.min(0, dx)}px)`;
  }, { passive: true });
  addEventListener("touchend", () => {
    if (sx === null) return;
    sx = null; side.classList.remove("dragging"); side.style.transform = "";
    if (locked) setMenu(mode === "open" ? dx > 60 : dx > -60);
  });
})();
// ---------- Lecture sur téléphone : glisser vers le bas depuis le haut de la news pour la fermer ----------
(() => {
  const rd = $("reader"), body = $("rBody"), sheetMq = matchMedia("(max-width: 759px)");
  let sy = null, sx = 0, dy = 0, t0 = 0, drag = false;
  rd.addEventListener("touchstart", (e) => {
    if (!sheetMq.matches || e.touches.length > 1 || e.target.closest("iframe,video,input,textarea")) return;
    if (body.scrollTop > 0 && !e.target.closest(".r-head")) return;
    const t = e.touches[0]; sy = t.clientY; sx = t.clientX; dy = 0; t0 = Date.now(); drag = false;
  }, { passive: true });
  rd.addEventListener("touchmove", (e) => {
    if (sy === null) return;
    const t = e.touches[0]; dy = t.clientY - sy;
    if (!drag) {
      if (dy < 0 || Math.abs(t.clientX - sx) > Math.abs(dy)) { sy = null; return; } // vers le haut ou de côté : défilement normal
      if (dy < 8) return;
      if (body.scrollTop > 0 && !e.target.closest(".r-head")) { sy = null; return; }
      drag = true; rd.classList.add("dragging");
    }
    e.preventDefault();
    rd.style.transform = `translateY(${Math.max(0, dy)}px)`;
  }, { passive: false });
  const end = () => {
    if (sy === null) return;
    sy = null;
    if (!drag) return;
    rd.classList.remove("dragging"); rd.style.transform = "";
    const fast = dy > 40 && dy / Math.max(1, Date.now() - t0) > 0.6;
    if (dy > 110 || fast) closeAll();
  };
  rd.addEventListener("touchend", end);
  rd.addEventListener("touchcancel", end);
})();
const root = document.documentElement.style;
function setSide(off) { document.body.classList.toggle("side-off", off); ls.set("sideOff", off); }
$("sideTg").onclick = () => (mobile.matches ? setMenu(false) : setSide(true));
$("sideOpen").onclick = () => setSide(false);
setSide(ls.get("sideOff", false));

// ---------- Bords à glisser pour élargir (menu, Paramètres, lecture, barre du haut) ; double-clic = taille d'origine ----------
function resizer(el, cssVar, key, def, min, max, fromRight, vertical) {
  const apply = (w) => root.setProperty(cssVar, w + "px");
  const saved = ls.get(key, null); if (saved) apply(saved);
  el.onpointerdown = (e) => {
    e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add("drag"); document.body.classList.add(vertical ? "resizing-y" : "resizing");
    let w = null;
    el.onpointermove = (ev) => { w = Math.round(Math.min(max(), Math.max(min, vertical ? ev.clientY : fromRight ? innerWidth - ev.clientX : ev.clientX))); apply(w); };
    el.onpointerup = () => { el.onpointermove = el.onpointerup = null; el.classList.remove("drag"); document.body.classList.remove("resizing", "resizing-y"); if (w) ls.set(key, w); };
  };
  el.ondblclick = () => { apply(def); ls.set(key, null); };
}
resizer($("sideRz"), "--side", "sideW", 228, 180, () => 420, false);
resizer($("sheetRz"), "--sheet-w", "sheetW", 380, 340, () => Math.min(760, innerWidth - 120), true);
resizer($("headRz"), "--head", "headH", 56, 44, () => 96, false, true);
resizer($("readerRz"), "--reader-w", "readerW", 600, 420, () => innerWidth - 120, true);

// ---------- Écouter une news (synthèse vocale du navigateur, en français) ----------
function speak(s) {
  const synth = window.speechSynthesis, btn = $("rListen");
  if (synth.speaking) { synth.cancel(); return; }
  const u = new SpeechSynthesisUtterance([s.title, "Ce que ça fait.", s.quoi, "Ce que ça change pour toi.", s.change].filter(Boolean).join(" "));
  u.lang = "fr-FR"; u.rate = 1.03;
  const v = synth.getVoices().filter((x) => x.lang?.startsWith("fr"));
  u.voice = v.find((x) => /Amélie|Thomas|Audrey|Google/.test(x.name)) || v[0] || null;
  const set = (on) => { if (btn?.isConnected) { btn.classList.toggle("on", on); btn.querySelector("span").textContent = on ? "Arrêter" : "Écouter"; } };
  u.onend = u.onerror = () => set(false);
  synth.speak(u); set(true);
}
// On coupe la voix quand on change de news ou qu'on ferme.
const stopSpeak = () => { if (window.speechSynthesis?.speaking) speechSynthesis.cancel(); };
document.addEventListener("click", (e) => { if (e.target.closest("#rPrev,#rNext,#rClose,#rMark,.scrim")) stopSpeak(); }, true);

// ---------- Tableau de bord (colonne de droite, grands écrans) ----------
function renderRail() {
  const rail = $("rail");
  if (!rail || !V2() || !DATA) return;
  const unread = NEWS.filter((s) => !READ.has(s.id) && !FAV.has(s.id));
  const done = NEWS.filter((s) => (READ.has(s.id) || FAV.has(s.id)) && dayDiff(s.date) <= 7).length;
  const pool = unread.length + done, pct = pool ? done / pool : 1;
  const fresh = unread.filter(isFresh).length, major = unread.filter((s) => s.importance >= 3).length;
  const C = 2 * Math.PI * 34;
  const themes = DATA.themes.map((t) => ({ ...t, n: unread.filter((s) => s.theme === t.id).length, all: NEWS.filter((s) => s.theme === t.id && dayDiff(s.date) <= 7).length })).filter((t) => t.all);
  const maxT = Math.max(1, ...themes.map((t) => t.all));
  const cnt = new Map();
  NEWS.filter((s) => dayDiff(s.date) <= 7).forEach((s) => fams(s).forEach((f) => cnt.set(f, (cnt.get(f) || 0) + 1)));
  const top = [...cnt.entries()].filter(([n]) => n !== "Autre").sort((a, b) => b[1] - a[1] || pr(a[0]) - pr(b[0])).slice(0, 6), maxA = Math.max(1, ...top.map((x) => x[1]));
  const hrs = runHours(S), now = new Date(), h = now.getHours();
  const nextH = hrs.find((x) => x > h), next = nextH ?? hrs[0];
  const inMin = next == null ? null : ((nextH ?? next + 24) * 60 - (h * 60 + now.getMinutes()));
  const sug = sugToday().find((i) => !READ.has(i.id) && !FAV.has(i.id));
  rail.innerHTML = `
    <button class="side-tg rail-tg" id="railTg" title="Masquer le tableau de bord"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16"/><path d="m8 10 2 2-2 2"/></svg><span>Masquer le tableau de bord</span></button>
    <section class="rc rc-prog">
      <div class="ring"><svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="34" class="trk"/><circle cx="40" cy="40" r="34" class="val" style="stroke-dasharray:${C};stroke-dashoffset:${C * (1 - pct)}"/></svg><b>${unread.length}</b><small>à lire</small></div>
      <div class="rc-txt"><h4>${unread.length ? `${unread.length} news à lire` : "Tout est lu"}</h4>
        <p>${fresh ? `<span class="dotn"></span>${fresh} nouvelle${fresh > 1 ? "s" : ""} depuis ta visite` : "Rien de neuf depuis ta visite"}</p>
        ${major ? `<p class="maj">${major} majeure${major > 1 ? "s" : ""} à ne pas rater</p>` : ""}
        ${done ? `<p class="pc">${Math.round(pct * 100)} % traité sur 7 jours</p>` : ""}</div>
      ${unread.length ? `<button class="tri-go wide" id="railTri">${SVG('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>')}Tri express<kbd>T</kbd></button>` : ""}
    </section>
    <section class="rc"><h5>Par thème <span>7 jours</span></h5>
      ${themes.map((t) => `<button class="rt" data-t="${esc(t.id)}" data-th="${esc(t.id)}"><span class="nic">${thIcon(t.id)}</span><span class="rt-l">${esc(t.label)}</span><span class="bar"><i style="width:${(t.all / maxT) * 100}%"></i><i class="u" style="width:${(t.n / maxT) * 100}%"></i></span><span class="rt-n">${t.n ? `<b>${t.n}</b>/` : ""}${t.all}</span></button>`).join("")}
    </section>
    <section class="rc"><h5>IA les plus actives <span>7 jours</span></h5>
      ${top.map(([n, k]) => `<button class="ra" data-ai="${esc(n)}"><span class="ai2" style="--h:${hueOf(n)}"><i>${esc(n[0])}</i>${esc(n)}</span><span class="bar"><i style="width:${(k / maxA) * 100}%;background:oklch(var(--chip-l) .14 ${hueOf(n)})"></i></span><span class="rt-n">${k}</span></button>`).join("")}
    </section>
    ${sug ? `<section class="rc rc-sug" id="railSug"><h5>${BULB} Suggestion</h5><p>${esc(sug.title)}</p><small>${esc(sgDomLabel(sug.domain))}</small></section>` : ""}
    ${PAUSED() ? `<section class="rc rc-up"><span class="live paused"></span><div><b>Veille en pause ${esc(untilTxt(DATA.pause.until))}</b><small>Limite de l'abonnement Claude atteinte · dernière mise à jour ${esc(ago(DATA.generatedAt))}</small></div></section>`
    : `<section class="rc rc-up"><span class="live"></span><div><b>${inMin == null ? "Mises à jour en pause" : `Prochaine mise à jour à ${next} h`}</b><small>${inMin == null ? "" : `dans ${inMin >= 60 ? Math.floor(inMin / 60) + " h " : ""}${inMin % 60} min · `}${esc($("updated").textContent || "")}</small></div></section>`}`;
  $("railTg").onclick = () => setRail(true);
  if ($("railTri")) $("railTri").onclick = openTri;
  rail.querySelectorAll(".rt").forEach((b) => (b.onclick = () => { state.view = "feed"; state.theme = b.dataset.t; renderNav(); render(true); scrollTo({ top: 0 }); }));
  rail.querySelectorAll(".ra").forEach((b) => (b.onclick = () => { state.view = "feed"; state.theme = "all"; state.ais = new Set([b.dataset.ai]); renderNav(); render(true); scrollTo({ top: 0 }); }));
  if ($("railSug")) $("railSug").onclick = () => openReader(0, [{ ...sug, day: parisDay(), sug: true }]);
}

// Masquer / afficher le tableau de bord, comme le menu de gauche (choix gardé sur l'appareil).
function setRail(off) { document.body.classList.toggle("rail-off", off); ls.set("railOff", off); }
$("railOpen").onclick = () => setRail(false);
setRail(ls.get("railOff", false));

// ---------- Tri express : une news à la fois, on décide d'un geste ----------
let TRI = { list: [], pos: 0, hist: [], n: { read: 0, fav: 0, skip: 0 } };
function openTri() {
  const list = NEWS.filter((s) => !READ.has(s.id) && !FAV.has(s.id) && (state.view !== "feed" || state.theme === "all" || s.theme === state.theme))
    .sort((a, b) => (b.importance >= 3) - (a.importance >= 3) || new Date(b.date) - new Date(a.date));
  if (!list.length) return toast("Tout est lu 🎉");
  TRI = { list, pos: 0, hist: [], n: { read: 0, fav: 0, skip: 0 } };
  document.body.classList.add("open-tri");
  renderTri();
}
function triCard(s, k) {
  const th = thumbOf(s), f0 = family(s), t = TH[s.theme] || { label: s.theme };
  return `<article class="tc" data-k="${k}" data-th="${esc(s.theme)}">
    <div class="cover${th ? "" : " gen"}" style="--h:${hueOf(f0)}">${th ? `<img alt="" src="${safeUrl(th)}">` : `<span class="gen-ic">${thIcon(s.theme)}</span><span class="gen-t">${esc(f0)}</span>`}
      <span class="thc">${thIcon(s.theme)}${esc(t.label)}</span>${s.importance >= 3 ? '<span class="hot">Majeur</span>' : ""}</div>
    <div class="tc-body"><div class="c2-meta">${aiChips(s, 4)}<span class="time">${esc(shortWhen(s))}</span></div>
      <h3>${esc(s.title)}</h3>
      <div class="tc-line">${stPill(s.status)}<span>${sources(s)}</span></div>
      <p class="tc-what">${esc(sentences(s.quoi, 2))}</p>
      ${s.change ? `<p class="tc-you"><b>Pour toi</b>${esc(sentences(s.change, 1))}</p>` : ""}</div>
    <span class="stamp st-read">Lu</span><span class="stamp st-skip">Plus tard</span><span class="stamp st-fav">Favori</span></article>`;
}
function renderTri() {
  if (!document.body.classList.contains("open-tri")) return;
  while (TRI.list[TRI.pos] && (READ.has(TRI.list[TRI.pos].id) || FAV.has(TRI.list[TRI.pos].id)) && !TRI.hist.some((h) => h.i === TRI.pos)) { TRI.n.read++; TRI.pos++; }
  const st = $("triStack"), rest = TRI.list.slice(TRI.pos, TRI.pos + 3);
  $("triPos").innerHTML = rest.length ? `<span class="tp-bar"><i style="width:${(TRI.pos / TRI.list.length) * 100}%"></i></span>${TRI.pos + 1} / ${TRI.list.length}${TRI.hist.length ? '<button class="tri-undo" id="triUndo" title="Annuler (Retour arrière)">↶ Annuler</button>' : ""}` : "";
  if ($("triUndo")) $("triUndo").onclick = triUndo;
  $("triActs").hidden = !rest.length;
  if (!rest.length) {
    st.innerHTML = `<div class="tri-end"><div class="tri-ok">${SVG('<path d="M20 6 9 17l-5-5"/>', 2.6)}</div><h3>Tri terminé</h3>
      <p><b>${TRI.n.read}</b> lue${TRI.n.read > 1 ? "s" : ""} · <b>${TRI.n.fav}</b> en favori · <b>${TRI.n.skip}</b> pour plus tard</p>
      <div class="tri-end-b">${TRI.hist.length ? '<button class="btn" id="triBack">↶ Annuler la dernière</button>' : ""}<button class="uv" id="triDone">Fermer</button></div></div>`;
    $("triDone").onclick = closeAll;
    if ($("triBack")) $("triBack").onclick = triUndo;
    return;
  }
  st.innerHTML = rest.map((s, k) => triCard(s, k)).reverse().join("");
  st.querySelectorAll(".cover img").forEach((im) => (im.onerror = () => { const cv = im.parentElement, k = im.closest(".tc"); im.remove(); cv.classList.add("gen"); cv.insertAdjacentHTML("afterbegin", `<span class="gen-ic">${thIcon(k.dataset.th)}</span>`); }));
  swipeTri(st.querySelector('.tc[data-k="0"]'));
}
function triAct(a) {
  const s = TRI.list[TRI.pos];
  if (!s) return;
  if (a === "open") { openReader(0, [s]); return; }
  const top = $("triStack").querySelector('.tc[data-k="0"]');
  TRI.hist.push({ i: TRI.pos, s, a, r: READ.has(s.id), f: FAV.has(s.id) });
  TRI.n[a]++;
  if (a !== "skip") moveNews(s, a, null, true);
  top?.classList.add("fly-" + a);
  setTimeout(() => { TRI.pos++; renderTri(); }, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 260);
}
function triUndo() {
  const h = TRI.hist.pop();
  if (!h) return;
  TRI.n[h.a]--;
  if (h.a !== "skip") moveNews(h.s, h.f ? "fav" : h.r ? "read" : "feed", null, true);
  TRI.pos = h.i;
  renderTri();
}
function swipeTri(el) {
  if (!el) return;
  let x0 = null, y0 = 0, dx = 0, dy = 0, id = null;
  el.onpointerdown = (e) => { if (e.button > 0 || e.target.closest("a,button")) return; x0 = e.clientX; y0 = e.clientY; dx = dy = 0; id = e.pointerId; el.setPointerCapture(id); el.classList.add("drag"); };
  el.onpointermove = (e) => {
    if (x0 === null) return;
    dx = e.clientX - x0; dy = e.clientY - y0;
    el.style.transform = `translate(${dx}px,${Math.min(dy, 40)}px) rotate(${dx / 18}deg)`;
    const k = dy < -70 && Math.abs(dy) > Math.abs(dx) ? "fav" : dx > 50 ? "read" : dx < -50 ? "skip" : "";
    el.dataset.hint = k;
  };
  const up = () => {
    if (x0 === null) return;
    x0 = null; el.classList.remove("drag");
    const k = dy < -110 && Math.abs(dy) > Math.abs(dx) ? "fav" : dx > 110 ? "read" : dx < -110 ? "skip" : "";
    if (k) { el.style.transform = ""; el.dataset.hint = ""; triAct(k); }
    else if (Math.abs(dx) < 6 && Math.abs(dy) < 6) { el.style.transform = ""; triAct("open"); }
    else { el.style.transform = ""; el.dataset.hint = ""; }
  };
  el.onpointerup = up; el.onpointercancel = up;
}
$("triBtn").onclick = openTri;
$("triClose").onclick = closeAll;
$("triActs").querySelectorAll("button").forEach((b) => (b.onclick = () => triAct(b.dataset.a)));

// ---------- Interrupteur « Nouveau design (test) » ----------
function renderLook() { $("sLook").checked = V2(); $("sumLook").textContent = V2() ? "Activé" : "Design classique"; }
$("sLook").onchange = (e) => {
  document.documentElement.classList.toggle("v2", e.target.checked);
  ls.set("design", e.target.checked ? "v2" : "classic");
  renderLook(); if (DATA) { renderNav(); render(true); }
  toast(e.target.checked ? "Nouveau design activé" : "Design classique");
};
renderLook();

// ---------- Démarrage ----------
const settings = initSettings({
  getData: () => DATA,
  toast,
  onSaved: (s) => { S = s; if (state.view === "sources") render(false); },
});
$("refresh").onclick = () => { load({ fresh: true, quiet: false }); loadSources(); pullSync(); };
// Recharge à chaque retour sur l'appli (iPhone : appli rouverte depuis l'écran d'accueil)
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && DATA) { load({ fresh: true }); fetchDetails().then(schedulePoll); pullSync(); } });
fetch(`data/settings.json?t=${Date.now()}`, { cache: "no-store" }).then((r) => r.json()).then((j) => { S = normalizeSettings(j); ls.set("settingsCache", S); if (state.view === "sources") render(false); }).catch(() => {});
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");

// ---------- Notifications : une alerte sur cet appareil quand la mise à jour trouve de nouvelles news ----------
const VAPID_PUBLIC = "BCsZ-Wu8_x3rRC31Dkyq6VESW5fp7zr5T6X1iFEvSJ3dipC3YYvQhE-5OILcQbCP-gnMzbBG-0hnBGu8RNGagvQ";
const PUSH_PATH = "data/push.json";
const pushOk = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isApp = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const keyBytes = (b64) => Uint8Array.from(atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const getSub = async () => (pushOk ? (await navigator.serviceWorker.ready).pushManager.getSubscription() : null);
function notifMsg(t, err) {
  const m = $("notifMsg"); m.textContent = t; m.className = "msg" + (err ? " gh-err" : "");
  if (err) { document.querySelectorAll("#sheet .set.open").forEach((x) => x.classList.remove("open")); m.closest(".set").classList.add("open"); }
}
async function renderNotif() {
  const sub = await getSub().catch(() => null), on = !!sub && Notification.permission === "granted";
  $("sNotif").checked = on;
  $("sumNotif").textContent = on ? "Activées sur cet appareil" : window.Notification?.permission === "denied" ? "Refusées dans les réglages" : "Désactivées";
  if (!$("notifMsg").classList.contains("gh-err")) $("notifMsg").textContent = on ? "Une alerte dès que la mise à jour trouve de nouvelles news." : isIos && !isApp ? "Sur iPhone : ajoute d'abord l'app à l'écran d'accueil, puis active ici depuis l'icône." : "";
}
async function saveSub(sub, add) {
  const ep = sub.endpoint;
  await updateJson(PUSH_PATH, (j) => {
    const subs = (j?.subs ?? []).filter((s) => s.endpoint !== ep);
    if (add) subs.push({ ...sub.toJSON(), at: new Date().toISOString() });
    return { subs };
  }, add ? "Notifications : appareil ajouté" : "Notifications : appareil retiré");
}
$("sNotif").onchange = async (e) => {
  const want = e.target.checked;
  notifMsg("");
  try {
    if (want) {
      if (isIos && !isApp) throw new Error("Sur iPhone, ajoute d'abord l'app à l'écran d'accueil (Partager → Sur l'écran d'accueil), puis ouvre-la depuis son icône.");
      if (!pushOk) throw new Error("Ce navigateur ne gère pas les notifications.");
      if (!connected()) throw new Error("Connecte d'abord GitHub (plus bas), puis réessaie.");
      if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications refusées. Autorise-les dans Réglages → Notifications → Veille.");
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC) }));
      await saveSub(sub, true);
      reg.showNotification("Notifications activées", { body: "Tu seras prévenu dès qu'il y a de nouvelles news.", icon: "icons/logo3-192.png", tag: "veille-test" });
      toast("✓ Notifications activées");
    } else {
      const sub = await getSub();
      if (sub) { if (connected()) await saveSub(sub, false).catch(() => {}); await sub.unsubscribe(); }
      toast("Notifications désactivées");
    }
  } catch (err) {
    notifMsg(err.message, true);
  }
  renderNotif();
};
renderNotif();
// Appui sur une notification alors que l'app est déjà ouverte : on ouvre la news.
if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", (e) => {
  if (e.data?.type !== "open") return;
  const h = e.data.hash || "";
  if (!h) return load({ fresh: true });
  if (location.hash === h) { load({ fresh: true }); } else location.hash = h;
});
load({ fresh: true });
loadSources();
loadSuggest(); sugPoll(); loadRank(); rankPoll();
fetchDetails().then(schedulePoll);
pullSync();
