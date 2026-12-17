// Widget iPhone « Veille IA » pour l'app gratuite Scriptable.
// 1. Installe Scriptable (App Store), crée un nouveau script, colle ce fichier (ou widget/loader-scriptable.js,
//    qui télécharge toujours la dernière version de ce widget).
// 2. Sur l'écran d'accueil : ajoute un widget Scriptable (petit, moyen ou grand), choisis ce script.
//    Facultatif : dans « Parameter », mets un thème (assistants, images, video, musique, voix, quotidien).
//
// Mêmes couleurs que l'appli. N'affiche que les news qui ne sont ni lues ni en favori
// (d'après la synchronisation de l'appli, si elle est activée).

const APP_URL = "https://schintzzo.github.io/2ksgo-225mx-op4ef-eig37/";
const READING_URL = "https://raw.githubusercontent.com/Schintzzo/2ksgo-225mx-op4ef-eig37/main/data/reading.json";

const family = config.widgetFamily ?? "large";
const themeFilter = (args.widgetParameter ?? "").trim().toLowerCase();
const MAX = { small: 1, medium: 3, large: 5, extraLarge: 7 }[family] ?? 5;

// ---------- Couleurs (clair / sombre), comme l'appli ----------
const C = (light, dark) => Color.dynamic(new Color(light), new Color(dark));
const bg = C("#ffffff", "#10141c");
const fg = C("#141a24", "#e8edf5");
const muted = C("#5f6b7d", "#8a94a6");
const faint = C("#9aa5b5", "#586274");
const line = C("#e1e6ee", "#222a38");
const pill = C("#eef2f8", "#1a2130");
const accent = C("#1f7ae0", "#5aa9ff");
const ok = new Color("#3fb27f");
const red = new Color("#e5484d");

// ---------- Données ----------
const fm = FileManager.local();
async function loadJSON(url, name, timeout = 15) {
  const cache = fm.joinPath(fm.cacheDirectory(), name);
  try {
    const req = new Request(`${url}?t=${Date.now()}`);
    req.timeoutInterval = timeout;
    const data = await req.loadJSON();
    fm.writeString(cache, JSON.stringify(data));
    return data;
  } catch (e) {
    return fm.fileExists(cache) ? JSON.parse(fm.readString(cache)) : null;
  }
}
async function loadImage(url) {
  try {
    const req = new Request(url);
    req.timeoutInterval = 8;
    return await req.loadImage();
  } catch (e) {
    return null;
  }
}

const SHOWN = ["disponible", "en_deploiement", "bientot"];
const ORDER = { disponible: 0, en_deploiement: 1, bientot: 2 };
const BRANDS = [
  ["Adobe", /adobe|photoshop|lightroom|firefly|premiere/i], ["Apple", /apple|iphone|ipad|ios \d|macos|siri/i],
  ["Microsoft", /microsoft|copilot|windows/i], ["Google", /google|android|youtube/i], ["Meta", /\bmeta\b|instagram|whatsapp/i],
  ["Amazon", /amazon|alexa/i], ["Samsung", /samsung|galaxy/i], ["Canva", /canva/i], ["Spotify", /spotify/i]];

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const dayDiff = (iso) => Math.round((startOfDay(new Date()) - startOfDay(new Date(iso))) / 864e5);
const hhmm = (d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
function when(iso) {
  const n = dayDiff(iso);
  if (n <= 0) return /T00:00:00/.test(iso) ? "auj." : hhmm(new Date(iso));
  if (n === 1) return "hier";
  return ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."][new Date(iso).getDay()];
}

const [data, reading] = await Promise.all([loadJSON(`${APP_URL}data/news.json`, "veille-ia.json"), loadJSON(READING_URL, "veille-ia-lecture.json", 8)]);
const done = new Set(Object.entries(reading?.items ?? {}).filter(([, v]) => v.s === "read" || v.s === "fav").map(([id]) => id));
// Une news fusionnée avec une autre garde l'état (lue / favori) de celle qui a disparu.
const isDone = (s) => done.has(s.id) || (!reading?.items?.[s.id] && (s.aliases ?? []).some((a) => done.has(a)));

let stories = [], fresh = 0, aiName = () => "";
if (data) {
  const names = Object.fromEntries(data.themes.flatMap((t) => t.ais.map((a) => [a.id, a.name])));
  aiName = (s) => {
    const n = names[s.ais[0]];
    if (n) return n;
    return (BRANDS.find(([, re]) => re.test(s.title)) || BRANDS.find(([, re]) => re.test(s.summary?.quoi ?? "")) || ["IA"])[0];
  };
  const all = data.stories.filter((s) => SHOWN.includes(s.status) && !isDone(s) && (!themeFilter || s.theme === themeFilter));
  fresh = all.filter((s) => dayDiff(s.date) <= 0).length;
  // Les plus récentes d'abord ; dans un même jour, « Disponible » avant « En déploiement ».
  stories = all.sort((a, b) => dayDiff(a.date) - dayDiff(b.date) || ORDER[a.status] - ORDER[b.status] || new Date(b.date) - new Date(a.date));
  stories = Object.assign(stories.slice(0, MAX), { total: all.length });
}

// ---------- Widget ----------
const w = new ListWidget();
w.backgroundColor = bg;
w.setPadding(14, 14, 12, 14);
w.url = APP_URL;
w.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);

// En-tête : « Veille » + nombre de nouvelles du jour (en bleu) ou de news à lire
const head = w.addStack();
head.centerAlignContent();
const brand = head.addText("Veille");
brand.font = Font.boldSystemFont(family === "small" ? 13 : 14);
brand.textColor = fg;
head.addSpacer(5);
const ia = head.addStack();
ia.borderWidth = 1;
ia.borderColor = muted;
ia.cornerRadius = 4;
ia.setPadding(0, 3, 0, 3);
const iat = ia.addText("IA");
iat.font = Font.heavySystemFont(8);
iat.textColor = muted;
head.addSpacer();
if (data) {
  const n = fresh ? `${fresh} nouvelle${fresh > 1 ? "s" : ""}` : stories.total ? `${stories.total} à lire` : "";
  if (n) {
    const c = head.addText(n);
    c.font = Font.semiboldSystemFont(11);
    c.textColor = fresh ? accent : muted;
  }
}
w.addSpacer(family === "small" ? 8 : 10);

function empty(msg) {
  w.addSpacer();
  const t = w.addText(msg);
  t.font = Font.mediumSystemFont(13);
  t.textColor = muted;
  t.centerAlignText();
  w.addSpacer();
}

// Petite pastille avec le nom de l'IA
function aiPill(stack, s, size) {
  const p = stack.addStack();
  p.backgroundColor = pill;
  p.cornerRadius = 5;
  p.setPadding(1, 6, 1, 6);
  const t = p.addText(aiName(s));
  t.font = Font.boldSystemFont(size);
  t.textColor = fg;
  t.lineLimit = 1;
}
function statusDot(stack, s) {
  const d = stack.addText(s.status === "disponible" ? "●" : "○");
  d.font = Font.systemFont(8);
  d.textColor = s.status === "disponible" ? ok : faint;
}

if (!data) empty("Impossible de charger les news.");
else if (!stories.length) empty("Tout est lu 🎉");
else if (family === "small") {
  // Petit widget : la dernière news, en grand
  const s = stories[0];
  w.url = `${APP_URL}#${s.id}`;
  const meta = w.addStack();
  meta.centerAlignContent();
  aiPill(meta, s, 10);
  meta.addSpacer(5);
  statusDot(meta, s);
  if (s.importance >= 3) { meta.addSpacer(3); const m = meta.addText("●"); m.font = Font.systemFont(8); m.textColor = red; }
  w.addSpacer(6);
  const t = w.addText(s.title);
  t.font = Font.semiboldSystemFont(13);
  t.textColor = fg;
  t.lineLimit = 4;
  w.addSpacer();
  const tm = w.addText(when(s.date));
  tm.font = Font.mediumSystemFont(10);
  tm.textColor = faint;
} else {
  // Moyen / grand : une ligne par news, avec sa miniature
  const thumb = family === "medium" ? 34 : 40;
  const imgs = await Promise.all(stories.map((s) => {
    const yt = s.video?.type === "youtube" && /^[\w-]{11}$/.test(s.video.id) ? `https://i.ytimg.com/vi/${s.video.id}/mqdefault.jpg` : null;
    const url = yt || (/^https:\/\//.test(s.image ?? "") ? s.image : null);
    return url ? loadImage(url) : null;
  }));
  stories.forEach((s, i) => {
    if (i) {
      w.addSpacer(family === "medium" ? 5 : 7);
      const sep = w.addStack();
      sep.size = new Size(0, 1);
      sep.backgroundColor = line;
      w.addSpacer(family === "medium" ? 5 : 7);
    }
    const row = w.addStack();
    row.url = `${APP_URL}#${s.id}`;
    row.centerAlignContent();
    const col = row.addStack();
    col.layoutVertically();
    const meta = col.addStack();
    meta.centerAlignContent();
    aiPill(meta, s, 10);
    meta.addSpacer(5);
    statusDot(meta, s);
    if (s.importance >= 3) {
      meta.addSpacer(4);
      const m = meta.addText("Majeur");
      m.font = Font.boldSystemFont(9);
      m.textColor = red;
    }
    meta.addSpacer();
    const tm = meta.addText(when(s.date));
    tm.font = Font.mediumSystemFont(10);
    tm.textColor = faint;
    col.addSpacer(3);
    const t = col.addText(s.title);
    t.font = Font.semiboldSystemFont(family === "medium" ? 12 : 12.5);
    t.textColor = fg;
    t.lineLimit = family === "medium" ? 1 : 2;
    if (imgs[i]) {
      row.addSpacer(8);
      const im = row.addImage(imgs[i]);
      im.imageSize = new Size(thumb, thumb);
      im.cornerRadius = 7;
      im.applyFillingContentMode();
    }
  });
  w.addSpacer();
}

Script.setWidget(w);
if (config.runsInApp) await (family === "small" ? w.presentSmall() : family === "medium" ? w.presentMedium() : w.presentLarge());
Script.complete();
