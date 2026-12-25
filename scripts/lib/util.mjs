import { cleanExternal, dropHiddenHtml } from "./security.mjs";
import crypto from "node:crypto";

const TRACKING_PARAMS = /^(utm_|fbclid|gclid|mc_cid|mc_eid|ref$|ref_src|ref_url|source$|s$|cmpid|xtor|at_medium|at_campaign|ocid|taid)/i;

/** URL canonique : sans paramètres de suivi, sans ancre, sans "www.", sans "/" final. */
export function canonicalUrl(raw) {
  try {
    const u = new URL(raw.trim());
    u.hash = "";
    u.hostname = u.hostname.replace(/^www\./, "").replace(/^mobile\./, "").toLowerCase();
    if (u.hostname === "twitter.com") u.hostname = "x.com";
    for (const key of [...u.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(key)) u.searchParams.delete(key);
    }
    u.protocol = "https:";
    let s = u.toString();
    if (s.endsWith("/")) s = s.slice(0, -1);
    return s;
  } catch {
    return (raw || "").trim();
  }
}

export function hash(text) {
  return crypto.createHash("sha1").update(text).digest("hex").slice(0, 12);
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", hellip: "…", ndash: "–", mdash: "—", eacute: "é", egrave: "è", agrave: "à", ccedil: "ç", ecirc: "ê" };

export function decodeEntities(s) {
  return String(s ?? "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m);
}

export function stripHtml(html) {
  // Texte masqué, commentaires et caractères invisibles retirés : ce que l'humain ne voit pas n'est pas montré à l'IA.
  return cleanExternal(decodeEntities(
    dropHiddenHtml(html)
      .replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>|<\/p>|<\/h\d>|<\/li>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  ))
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

const STOPWORDS = new Set(
  "le la les un une des de du d l et ou en au aux pour par sur avec sans dans ce cette ces son sa ses leur leurs qui que quoi est sont a ont plus moins tout tous nouveau nouvelle nouveaux nouvelles the a an of to for and or in on with by is are its it this that new now from at as be how what why your you can will".split(" ")
);

export function tokens(text) {
  return new Set(
    String(text ?? "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9.]+/g, " ")
      .split(" ")
      .filter((w) => w.length > 1 && !STOPWORDS.has(w))
  );
}

export function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  return inter / (a.size + b.size - inter);
}

export function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function fetchText(url, { timeoutMs = 20000, accept = "*/*" } = {}) {
  const res = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; VeilleIA/1.0; lecteur RSS personnel)",
      Accept: accept,
      "Accept-Language": "fr-FR,fr;q=0.9,en;q=0.8",
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { text: await res.text(), finalUrl: res.url };
}

export function daysAgo(n) {
  return new Date(Date.now() - n * 86400000);
}

export function log(...args) {
  console.log(new Date().toISOString().slice(11, 19), ...args);
}

/** Semaine ISO, ex. « 2026-S52 » (consommation cumulée par semaine). */
export function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const y = t.getUTCFullYear();
  return `${y}-S${String(Math.ceil(((t - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7)).padStart(2, "0")}`;
}
