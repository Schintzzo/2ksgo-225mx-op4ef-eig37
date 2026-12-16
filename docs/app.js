import { initSettings } from "./settings.js";

const DATA_URL = "data/news.json";
const STATUS_LABEL = { disponible: "Disponible", en_deploiement: "En déploiement", bientot: "Bientôt", en_test: "En test" };
const SOURCE_TYPE = { officiel: "officiel", media: "média", x: "X", recherche: "web" };

const $ = (sel) => document.querySelector(sel);
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => localStorage.setItem(k, JSON.stringify(v)),
};

const state = {
  data: null,
  theme: store.get("theme", "all"),
  ai: "all",
  query: "",
  favOnly: false,
  favs: new Set(store.get("favs", [])),
  lastVisit: store.get("lastVisit", null),
};

// La dernière visite est enregistrée quand on quitte l'appli : les news arrivées depuis sont marquées « Nouveau ».
const saveVisit = () => store.set("lastVisit", new Date().toISOString());
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && saveVisit());
addEventListener("pagehide", saveVisit);

async function load({ fresh = false } = {}) {
  const btn = $("#refresh");
  btn.classList.add("spin");
  try {
    const res = await fetch(DATA_URL + (fresh ? `?t=${Date.now()}` : ""), { cache: fresh ? "no-store" : "default" });
    state.data = await res.json();
    render();
  } catch (e) {
    $("#updated").textContent = "Hors ligne : impossible de charger les news";
  } finally {
    btn.classList.remove("spin");
  }
}

const themeById = (id) => state.data.themes.find((t) => t.id === id);
const aiName = (id) => state.data.themes.flatMap((t) => t.ais).find((a) => a.id === id)?.name ?? (id === "autre" ? "Autre" : id);

function relTime(iso) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `il y a ${h} h`;
  return new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
}

function dayLabel(iso) {
  const d = new Date(iso);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((today - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  if (diff <= 0) return "Aujourd'hui";
  if (diff === 1) return "Hier";
  return d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
}

function filtered() {
  const q = state.query.trim().toLowerCase();
  return state.data.stories.filter((s) =>
    (state.theme === "all" || s.theme === state.theme) &&
    (state.ai === "all" || s.ais.includes(state.ai)) &&
    (!state.favOnly || state.favs.has(s.id)) &&
    (!q || [s.title, s.summary.quoi, s.summary.change, ...s.ais.map(aiName)].join(" ").toLowerCase().includes(q))
  );
}

function renderThemes() {
  const nav = $("#themes");
  nav.replaceChildren();
  nav.setAttribute("role", "tablist");
  const counts = {};
  for (const s of state.data.stories) counts[s.theme] = (counts[s.theme] ?? 0) + 1;
  const tabs = [{ id: "all", label: "Tout", emoji: "✨", color: "#6366f1" }, ...state.data.themes];
  for (const t of tabs) {
    const b = document.createElement("button");
    b.className = "theme-tab";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(state.theme === t.id));
    b.style.setProperty("--tab-color", t.color);
    const n = t.id === "all" ? state.data.stories.length : counts[t.id] ?? 0;
    b.append(`${t.emoji} ${t.label}`);
    const c = document.createElement("span"); c.className = "count"; c.textContent = n;
    b.append(c);
    b.onclick = () => {
      state.theme = t.id; state.ai = "all"; store.set("theme", t.id);
      render(); b.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
    };
    nav.append(b);
  }
}

function renderAiFilter() {
  const sel = $("#aiFilter");
  const themes = state.theme === "all" ? state.data.themes : [themeById(state.theme)].filter(Boolean);
  sel.replaceChildren(new Option("Toutes les IA", "all"));
  for (const t of themes) {
    const g = document.createElement("optgroup"); g.label = `${t.emoji} ${t.label}`;
    for (const a of t.ais) g.append(new Option(a.name, a.id));
    sel.append(g);
  }
  sel.value = state.ai;
}

function mediaFor(story, el) {
  const v = story.video;
  const yt = v?.type === "youtube" && /^[\w-]{11}$/.test(v.id) ? v.id : null;
  if (yt) {
    const img = new Image();
    img.loading = "lazy"; img.alt = ""; img.src = `https://i.ytimg.com/vi/${yt}/hqdefault.jpg`;
    const play = document.createElement("button");
    play.className = "play"; play.setAttribute("aria-label", "Lire la vidéo de démo");
    play.innerHTML = "<span>▶</span><small>Vidéo de démo</small>";
    play.onclick = () => {
      const f = document.createElement("iframe");
      f.src = `https://www.youtube-nocookie.com/embed/${yt}?autoplay=1&playsinline=1&rel=0`;
      f.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
      f.allowFullscreen = true;
      el.replaceChildren(f);
    };
    el.append(img, play);
  } else if (v?.type === "mp4" && /^https:\/\//.test(v.url)) {
    const vid = document.createElement("video");
    vid.src = v.url; vid.controls = true; vid.preload = "none"; vid.playsInline = true;
    if (story.image) vid.poster = story.image;
    el.append(vid);
  } else if (v?.type === "x" && /^https:\/\/x\.com\//.test(v.url)) {
    const a = document.createElement("a");
    a.className = "x-link"; a.href = v.url; a.target = "_blank"; a.rel = "noopener";
    a.textContent = "▶  Voir la démo vidéo sur X";
    el.style.background = "none";
    el.append(a);
  } else if (story.image && /^https:\/\//.test(story.image)) {
    const img = new Image();
    img.loading = "lazy"; img.alt = ""; img.src = story.image;
    img.onerror = () => el.remove();
    el.classList.add("image-only");
    el.append(img);
  }
}

function card(story) {
  const node = $("#cardTpl").content.firstElementChild.cloneNode(true);
  const theme = themeById(story.theme) ?? { emoji: "•", label: story.theme, color: "#6366f1" };
  node.id = `s-${story.id}`;
  node.style.setProperty("--theme-color", theme.color);
  node.querySelector(".theme-badge").textContent = `${theme.emoji} ${theme.label}`;
  const ais = node.querySelector(".ais");
  for (const id of story.ais) {
    const p = document.createElement("span"); p.className = "ai-pill"; p.textContent = aiName(id); ais.append(p);
  }
  const st = node.querySelector(".status");
  st.textContent = STATUS_LABEL[story.status] ?? story.status;
  st.classList.add(story.status);
  if (state.lastVisit && (story.addedAt ?? story.date) > state.lastVisit) node.querySelector(".new-badge").hidden = false;

  const fav = node.querySelector(".fav");
  const syncFav = () => { const on = state.favs.has(story.id); fav.textContent = on ? "★" : "☆"; fav.classList.toggle("on", on); };
  fav.onclick = () => {
    state.favs.has(story.id) ? state.favs.delete(story.id) : state.favs.add(story.id);
    store.set("favs", [...state.favs]); syncFav();
  };
  syncFav();

  const title = node.querySelector(".title");
  if (story.importance === 3) {
    const hot = document.createElement("span"); hot.className = "hot"; hot.title = "Annonce majeure"; hot.textContent = "🔥"; title.append(hot);
  }
  title.append(story.title);
  mediaFor(story, node.querySelector(".media"));
  node.querySelector(".quoi").textContent = story.summary.quoi;
  node.querySelector(".change").textContent = story.summary.change;
  node.querySelector(".dispo").textContent = story.summary.dispo;
  node.querySelector(".essayer").textContent = story.summary.essayer;

  const src = node.querySelector(".sources");
  const label = document.createElement("span"); label.className = "label";
  label.textContent = story.sources.length > 1 ? `Vu dans ${story.sources.length} sources :` : "Source :";
  src.append(label);
  for (const s of story.sources) {
    if (!/^https?:\/\//.test(s.url)) continue;
    const a = document.createElement("a");
    a.className = `src ${s.type}`; a.href = s.url; a.target = "_blank"; a.rel = "noopener";
    a.textContent = s.name; a.title = `Source ${SOURCE_TYPE[s.type] ?? ""}`;
    src.append(a);
  }
  return node;
}

function render() {
  const d = state.data;
  $("#updated").textContent = `Mis à jour ${relTime(d.generatedAt)}`;
  renderThemes();
  renderAiFilter();
  const feed = $("#feed");
  feed.replaceChildren();
  const list = filtered();
  if (!list.length) {
    const p = document.createElement("p"); p.className = "empty";
    p.textContent = state.favOnly ? "Aucun favori pour l'instant. Touche ☆ sur une news pour la garder." : "Aucune nouveauté pour ce filtre.";
    feed.append(p);
  }
  let currentDay = "";
  for (const s of list) {
    const day = dayLabel(s.date);
    if (day !== currentDay) {
      const h = document.createElement("h2"); h.className = "day"; h.textContent = day; feed.append(h);
      currentDay = day;
    }
    feed.append(card(s));
  }
  renderSources();
  openHash();
}

function renderSources() {
  const box = $("#sourcesInfo");
  box.replaceChildren();
  const ul = document.createElement("ul"); ul.className = "feeds";
  for (const f of state.data.feeds ?? []) {
    const li = document.createElement("li");
    li.textContent = `${f.ok ? "🟢" : "🔴"} ${f.name}${f.ok ? "" : ` — ${f.error}`}`;
    ul.append(li);
  }
  const p = document.createElement("p"); p.className = "small muted";
  p.textContent = state.data.lastSearchAt
    ? `Dernière recherche web (comptes X, sites sans RSS) : ${relTime(state.data.lastSearchAt)}.`
    : "Recherche web : pas encore lancée.";
  box.append(ul, p);
  const sch = state.data.schedule;
  if (sch) {
    const q = document.createElement("p"); q.className = "small muted";
    q.textContent = `Mises à jour automatiques à ${sch.runHours.map((h) => `${h} h`).join(", ")} · recherche web à ${sch.searchHours.map((h) => `${h} h`).join(", ")}.`;
    box.append(q);
  }
  const u = state.data.usageThisWeek;
  if (u) {
    const r = document.createElement("p"); r.className = "small muted";
    r.textContent = `Consommation de ton abonnement Claude cette semaine : ${u.runs} passages, ${u.calls} appels, ${Math.round(u.input / 1000)} k mots-jetons lus · repère ${u.costEquivUsd.toFixed(2)} / ${u.capUsd} (au-delà, la recherche web se met en pause jusqu'à la semaine suivante).`;
    box.append(r);
  }
}

function openHash() {
  const id = location.hash.slice(1);
  if (!id) return;
  const el = document.getElementById(`s-${id}`) ?? document.getElementById(id);
  if (!el && (state.theme !== "all" || state.ai !== "all" || state.favOnly || state.query) && state.data.stories.some((s) => s.id === id)) {
    // La news ouverte depuis le widget est masquée par un filtre : on les retire.
    Object.assign(state, { theme: "all", ai: "all", favOnly: false, query: "" });
    $("#search").value = ""; $("#favToggle").setAttribute("aria-pressed", "false");
    return render();
  }
  if (el) { el.scrollIntoView({ block: "start" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 2000); }
}

$("#refresh").onclick = () => load({ fresh: true });
$("#aiFilter").onchange = (e) => { state.ai = e.target.value; render(); };
$("#search").oninput = (e) => { state.query = e.target.value; render(); };
$("#favToggle").onclick = (e) => {
  state.favOnly = !state.favOnly; e.currentTarget.setAttribute("aria-pressed", String(state.favOnly)); render();
};
addEventListener("hashchange", openHash);

// Recharge à chaque retour sur l'appli (iPhone : appli rouverte depuis l'écran d'accueil)
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && state.data && load({ fresh: true }));

initSettings(() => state.data);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
load({ fresh: true });
