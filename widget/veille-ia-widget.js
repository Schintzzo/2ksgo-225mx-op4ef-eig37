// Widget iPhone « Veille IA » pour l'app gratuite Scriptable.
// 1. Installe Scriptable (App Store), crée un nouveau script, colle ce fichier (ou widget/loader-scriptable.js,
//    qui télécharge toujours la dernière version de ce widget).
// 2. Sur l'écran d'accueil : ajoute un widget Scriptable (petit, moyen ou grand), choisis ce script.
//    Facultatif : dans « Parameter », mets un thème (assistants, images, video, musique, voix, quotidien, pro).
//
// Mêmes couleurs que le nouveau design de l'appli (thèmes, IA, statuts). N'affiche que les news qui ne sont ni lues ni en favori
// (d'après la synchronisation de l'appli, si elle est activée).

const APP_URL = "https://schintzzo.github.io/2ksgo-225mx-op4ef-eig37/";
const READING_URL = "https://raw.githubusercontent.com/Schintzzo/2ksgo-225mx-op4ef-eig37/main/data/reading.json";

const family = config.widgetFamily ?? "large";
const themeFilter = (args.widgetParameter ?? "").trim().toLowerCase();
const MAX = { small: 1, medium: 2, large: 4, extraLarge: 5 }[family] ?? 5;

// ---------- Couleurs (clair / sombre) : celles du nouveau design de l'appli ----------
const C = (light, dark) => Color.dynamic(new Color(light), new Color(dark));
const bg = C("#f4f6f9", "#0d1016");
const fg = C("#181d27", "#f2f3f7");
const muted = C("#555b66", "#a9aeb8");
const line = C("#e3e6ec", "#1e232d");
const accent = C("#236ade", "#7ab3ff");
const accentTint = C("#e4edfc", "#172338");
const faint = C("#7b808a", "#757a84");
// Couleur d'une teinte (OKLCH → hex), même luminosité pour toutes : comme les thèmes et les IA dans l'appli.
function oklch(L, Cc, h) {
  h *= Math.PI / 180; const a = Cc * Math.cos(h), b = Cc * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const f = (x) => { x = Math.max(0, Math.min(1, x)); x = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055; return Math.round(x * 255).toString(16).padStart(2, "0"); };
  return "#" + f(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s) + f(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s) + f(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
}
const hueColor = (h) => C(oklch(0.55, 0.15, h), oklch(0.78, 0.13, h));
const hueTint = (h) => C(oklch(0.93, 0.04, h), oklch(0.27, 0.05, h));
const TH = { assistants: [277, "bubble.left.fill"], images: [350, "photo.fill"], video: [45, "video.fill"], musique: [182, "music.note"], voix: [86, "waveform"], quotidien: [145, "wrench.and.screwdriver.fill"], pro: [215, "briefcase.fill"] };
const AI_HUE = { ChatGPT: 165, OpenAI: 165, Claude: 38, Anthropic: 38, Gemini: 255, Google: 255, Meta: 232, Apple: 300, Microsoft: 205, Copilot: 205, Mistral: 55, Grok: 0, xAI: 0, Adobe: 18,
  ElevenLabs: 280, Perplexity: 190, Midjourney: 325, Runway: 140, Suno: 30, Kling: 100, DeepSeek: 245, Samsung: 225, Amazon: 70, Canva: 185, CapCut: 350 };
const hueOf = (n) => AI_HUE[n] ?? AI_HUE[Object.keys(AI_HUE).find((k) => n.startsWith(k))] ?? [...String(n)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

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
async function loadIcon() {
  const cache = fm.joinPath(fm.cacheDirectory(), "veille-ia-logo-4.png");
  if (fm.fileExists(cache)) return fm.readImage(cache);
  try { const img = await new Request(`${APP_URL}icons/logo3-192.png`).loadImage(); fm.writeImage(cache, img); return img; } catch (e) { return null; }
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
// Sobre et lisible : un en-tête discret, des titres en grand, une seule ligne d'infos (IA en couleur · heure).
const big = family === "large" || family === "extraLarge";
const w = new ListWidget();
w.backgroundColor = bg;
w.setPadding(big ? 16 : 14, 16, big ? 16 : 14, 16);
w.url = APP_URL;
w.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);

function text(stack, str, font, color, lines = 1) {
  const t = stack.addText(str);
  t.font = font; t.textColor = color; t.lineLimit = lines;
  return t;
}
// Petit carré teinté avec l'icône du thème
function themeTile(stack, s, size) {
  const [h, icon] = TH[s.theme] ?? [264, "sparkles"];
  const t = stack.addStack();
  t.size = new Size(size, size);
  t.cornerRadius = size * 0.3;
  t.backgroundColor = hueTint(h);
  t.centerAlignContent();
  t.addSpacer();
  const i = t.addImage(SFSymbol.named(icon).image);
  i.imageSize = new Size(size * 0.5, size * 0.5);
  i.tintColor = hueColor(h);
  t.addSpacer();
}
function meta(stack, s, size) {
  const m = stack.addStack();
  m.centerAlignContent();
  const ai = aiName(s).replace(/\s*\(.*\)$/, ""); // « Photos IA (Google Photos, Apple Photos) » → « Photos IA »
  text(m, ai, Font.semiboldSystemFont(size), hueColor(hueOf(ai)));
  m.addSpacer(5);
  text(m, "·", Font.mediumSystemFont(size), faint);
  m.addSpacer(5);
  text(m, when(s.date), Font.mediumSystemFont(size), faint);
}
function empty(msg) {
  w.addSpacer();
  const t = text(w, msg, Font.semiboldSystemFont(15), muted);
  t.centerAlignText();
  w.addSpacer();
}

// En-tête : icône de l'appli, nom, et pastille « N à lire »
const icon = await loadIcon();
const head = w.addStack();
head.centerAlignContent();
if (icon) {
  const im = head.addImage(icon);
  im.imageSize = new Size(20, 20);
  im.cornerRadius = 6;
  head.addSpacer(7);
}
if (family !== "small" || !icon) text(head, "Veille IA", Font.boldSystemFont(15), fg); // petit widget : l'icône suffit
head.addSpacer();
if (data && stories.total) {
  const p = head.addStack();
  p.backgroundColor = accentTint;
  p.cornerRadius = 10;
  p.setPadding(3, 9, 3, 9);
  p.centerAlignContent();
  text(p, String(stories.total), Font.boldSystemFont(12), accent);
  if (family !== "small") { p.addSpacer(3); text(p, "à lire", Font.semiboldSystemFont(12), accent); }
}
w.addSpacer(big ? 16 : family === "small" ? 12 : 11);

if (!data) empty("Impossible de charger les news");
else if (!stories.length) empty("Tout est lu");
else if (family === "small") {
  // Petit : la news la plus récente
  const s = stories[0];
  w.url = `${APP_URL}#${s.id}`;
  text(w, s.title, Font.semiboldSystemFont(14.5), fg, 4);
  w.addSpacer();
  meta(w, s, 11);
} else {
  // Moyen : 2 news, grand : 4 news, chacune sur 2 lignes, bien espacées et séparées par un trait fin
  const gap = big ? 12 : 9;
  stories.slice(0, big ? 4 : 2).forEach((s, i) => {
    if (i) {
      w.addSpacer(gap);
      const sep = w.addStack();
      sep.size = new Size(0, 1);
      sep.backgroundColor = line;
      w.addSpacer(gap);
    }
    const row = w.addStack();
    row.url = `${APP_URL}#${s.id}`;
    row.topAlignContent();
    themeTile(row, s, big ? 26 : 24);
    row.addSpacer(11);
    const col = row.addStack();
    col.layoutVertically();
    text(col, s.title, Font.semiboldSystemFont(big ? 15 : 14), fg, big ? 2 : 1);
    col.addSpacer(3);
    meta(col, s, 11.5);
    row.addSpacer();
  });
  w.addSpacer();
}

Script.setWidget(w);
if (config.runsInApp) await (family === "small" ? w.presentSmall() : family === "medium" ? w.presentMedium() : w.presentLarge());
Script.complete();
