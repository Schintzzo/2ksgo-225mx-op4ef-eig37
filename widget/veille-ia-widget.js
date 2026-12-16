// Widget iPhone « Veille IA » pour l'app gratuite Scriptable.
// 1. Installe Scriptable (App Store), crée un nouveau script, colle ce fichier.
// 2. APP_URL contient déjà l'adresse de ton appli.
// 3. Sur l'écran d'accueil : ajoute un widget Scriptable (moyen ou grand), choisis ce script.
//    Facultatif : dans « Parameter », mets un thème (assistants, images, video, musique, voix, quotidien).

const APP_URL = "https://schintzzo.github.io/2ksgo-225mx-op4ef-eig37/";

const family = config.widgetFamily ?? "large";
const themeFilter = (args.widgetParameter ?? "").trim().toLowerCase();
const MAX = { small: 1, medium: 3, large: 6, extraLarge: 8 }[family] ?? 6;

const bg = Color.dynamic(new Color("#ffffff"), new Color("#15171f"));
const text = Color.dynamic(new Color("#15171f"), new Color("#eceef4"));
const muted = Color.dynamic(new Color("#646b7d"), new Color("#9aa1b2"));

async function loadData() {
  const fm = FileManager.local();
  const cache = fm.joinPath(fm.cacheDirectory(), "veille-ia.json");
  try {
    const req = new Request(`${APP_URL}data/news.json?t=${Date.now()}`);
    req.timeoutInterval = 15;
    const data = await req.loadJSON();
    fm.writeString(cache, JSON.stringify(data));
    return data;
  } catch (e) {
    return fm.fileExists(cache) ? JSON.parse(fm.readString(cache)) : null;
  }
}

function ago(iso) {
  const h = Math.round((Date.now() - Date.parse(iso)) / 3.6e6);
  if (h < 1) return "à l'instant";
  if (h < 24) return `${h} h`;
  return `${Math.round(h / 24)} j`;
}

const data = await loadData();
const w = new ListWidget();
w.backgroundColor = bg;
w.setPadding(14, 14, 12, 14);
w.url = APP_URL;
w.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);

const head = w.addStack();
head.centerAlignContent();
const title = head.addText("✨ Veille IA");
title.font = Font.boldSystemFont(14);
title.textColor = new Color("#8b5cf6");
head.addSpacer();
if (data) {
  const upd = head.addText(ago(data.generatedAt));
  upd.font = Font.systemFont(11);
  upd.textColor = muted;
}
w.addSpacer(8);

if (!data) {
  const t = w.addText("Impossible de charger les news.");
  t.font = Font.systemFont(13);
  t.textColor = muted;
} else {
  const themes = Object.fromEntries(data.themes.map((t) => [t.id, t]));
  const stories = data.stories.filter((s) => !themeFilter || s.theme === themeFilter).slice(0, MAX);
  if (!stories.length) {
    const t = w.addText("Pas de nouveauté pour l'instant.");
    t.font = Font.systemFont(13);
    t.textColor = muted;
  }
  stories.forEach((s, i) => {
    const th = themes[s.theme] ?? { emoji: "•", color: "#6366f1", label: "" };
    const row = w.addStack();
    row.url = `${APP_URL}#${s.id}`;
    row.layoutHorizontally();
    row.topAlignContent();
    const bar = row.addStack();
    bar.size = new Size(3, family === "small" ? 60 : 34);
    bar.backgroundColor = new Color(th.color);
    bar.cornerRadius = 2;
    row.addSpacer(7);
    const col = row.addStack();
    col.layoutVertically();
    const meta = col.addText(`${th.emoji} ${th.label} · ${ago(s.date)}${s.importance === 3 ? " · 🔥" : ""}`);
    meta.font = Font.mediumSystemFont(10);
    meta.textColor = new Color(th.color);
    const t = col.addText(s.title);
    t.font = Font.semiboldSystemFont(family === "small" ? 13 : 12.5);
    t.textColor = text;
    t.lineLimit = family === "small" ? 4 : 2;
    if (i < stories.length - 1) w.addSpacer(7);
  });
}
w.addSpacer();

Script.setWidget(w);
if (config.runsInApp) await w.presentLarge();
Script.complete();
