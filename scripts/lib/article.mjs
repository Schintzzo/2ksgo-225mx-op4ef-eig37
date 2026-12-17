import { fetchText, stripHtml, decodeEntities } from "./util.mjs";

const MAX_CHARS = 20000; // un article de presse tient largement dans cette limite

function meta(html, prop) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*>`, "i");
  const tag = html.match(re)?.[0];
  return tag ? decodeEntities(tag.match(/content=["']([^"']*)["']/i)?.[1] ?? "") : "";
}

function youtubeId(url) {
  const m = String(url).match(/(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?v=|shorts\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

/** Cherche une vidéo de démo dans la page : YouTube intégré, vidéo HTML5, og:video, ou post X. */
export function findVideo(html, pageUrl) {
  const body = html.match(/<article[\s\S]*?<\/article>/i)?.[0] ?? html;
  // 1. YouTube intégré ou lié dans le corps de l'article
  for (const m of body.matchAll(/(?:src|href|data-src)=["']([^"']*(?:youtube(?:-nocookie)?\.com|youtu\.be)[^"']*)["']/gi)) {
    const id = youtubeId(decodeEntities(m[1]));
    if (id) return { type: "youtube", id, url: `https://www.youtube.com/watch?v=${id}` };
  }
  // 2. Vidéo HTML5 (mp4) — fréquent sur les blogs officiels
  const src = body.match(/<video[\s\S]*?(?:src=["']([^"']+\.(?:mp4|webm)[^"']*)["'])/i)?.[1];
  if (src) return { type: "mp4", url: new URL(decodeEntities(src), pageUrl).toString() };
  // 3. og:video
  const og = meta(html, "og:video:secure_url") || meta(html, "og:video:url") || meta(html, "og:video");
  if (og) {
    const id = youtubeId(og);
    if (id) return { type: "youtube", id, url: `https://www.youtube.com/watch?v=${id}` };
    if (/\.(mp4|webm)(\?|$)/i.test(og)) return { type: "mp4", url: og };
  }
  // 4. Post X/Twitter intégré (souvent une démo vidéo)
  const tweet = body.match(/https?:\/\/(?:twitter|x)\.com\/\w+\/status\/\d+/i)?.[0];
  if (tweet) return { type: "x", url: tweet.replace("twitter.com", "x.com") };
  return null;
}

export function videoFromUrl(url) {
  if (!url) return null;
  const id = youtubeId(url);
  if (id) return { type: "youtube", id, url: `https://www.youtube.com/watch?v=${id}` };
  if (/^https?:\/\/(x|twitter)\.com\/\w+\/status\/\d+/i.test(url)) return { type: "x", url: url.replace("twitter.com", "x.com") };
  if (/\.(mp4|webm)(\?|$)/i.test(url)) return { type: "mp4", url };
  return null;
}

/** Date de publication indiquée dans la page (balises meta, <time>, JSON-LD), ou null. */
export function pageDate(html) {
  const cands = [
    meta(html, "article:published_time"),
    meta(html, "og:published_time"),
    meta(html, "datePublished"),
    meta(html, "date"),
    html.match(/"datePublished"\s*:\s*"([^"]+)"/)?.[1],
    html.match(/<time[^>]+datetime=["']([^"']+)["']/i)?.[1],
  ];
  for (const c of cands) {
    const d = c ? new Date(c) : null;
    if (d && !isNaN(d) && d.getFullYear() > 2015 && d <= new Date(Date.now() + 86400000)) return d.toISOString();
  }
  return null;
}

/** Télécharge un article et en extrait le texte principal, l'image et une éventuelle vidéo. */
export async function fetchArticle(url) {
  const { text: html, finalUrl } = await fetchText(url, { accept: "text/html,*/*" });
  const main =
    html.match(/<article[\s\S]*?<\/article>/i)?.[0] ??
    html.match(/<main[\s\S]*?<\/main>/i)?.[0] ??
    html.match(/<body[\s\S]*?<\/body>/i)?.[0] ??
    html;
  const cleaned = main.replace(/<(nav|header|footer|aside|form|figure)[\s\S]*?<\/\1>/gi, " ");
  let text = stripHtml(cleaned);
  const truncated = text.length > MAX_CHARS;
  if (truncated) text = text.slice(0, MAX_CHARS);
  return {
    url: finalUrl,
    title: meta(html, "og:title"),
    description: meta(html, "og:description") || meta(html, "description"),
    date: pageDate(html),
    text,
    truncated,
    image: meta(html, "og:image") || meta(html, "twitter:image"),
    video: findVideo(html, finalUrl),
  };
}
