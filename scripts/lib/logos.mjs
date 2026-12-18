// Logos des IA pour l'onglet Classements : téléchargés sur GitHub (jamais depuis le téléphone)
// et stockés dans docs/logos/, servis par l'appli elle-même. Seules de vraies images sont gardées.
import fs from "node:fs";
import path from "node:path";
import { fetchText, decodeEntities } from "./util.mjs";
import { safeLink } from "./security.mjs";

const MAX_BYTES = 200 * 1024;
const TYPES = [
  ["png", (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47],
  ["jpg", (b) => b[0] === 0xff && b[1] === 0xd8],
  ["gif", (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46],
  ["webp", (b) => b.slice(8, 12).toString() === "WEBP"],
  ["ico", (b) => b[0] === 0 && b[1] === 0 && b[2] === 1 && b[3] === 0],
];

export const logoSlug = (name) => name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\([^)]*\)/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

async function getImage(url) {
  const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(15000), headers: { "User-Agent": "Mozilla/5.0 (compatible; VeilleIA/1.0)" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 100 || buf.length > MAX_BYTES) throw new Error("taille");
  const type = TYPES.find(([, test]) => test(buf))?.[0];
  if (!type) throw new Error("pas une image");
  return { buf, type };
}

/** Icônes déclarées par la page d'accueil, la plus grande d'abord. */
async function siteIcons(origin) {
  const { text } = await fetchText(origin, { accept: "text/html,*/*", timeoutMs: 15000 });
  const out = [];
  for (const m of text.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const rel = tag.match(/\brel=["']([^"']+)["']/i)?.[1]?.toLowerCase() ?? "";
    if (!/icon/.test(rel) || /mask-icon/.test(rel)) continue;
    const href = tag.match(/\bhref=["']([^"']+)["']/i)?.[1];
    if (!href || /\.svg(\?|$)/i.test(href)) continue;
    const size = Number(tag.match(/\bsizes=["'](\d+)/i)?.[1] ?? (/apple/.test(rel) ? 180 : 32));
    try { out.push({ url: new URL(decodeEntities(href), origin).href, size }); } catch {}
  }
  return out.sort((a, b) => b.size - a.size);
}

/** Ajoute `logo` (chemin relatif à docs/) aux IA classées ; essaie de nouveau les échecs après 7 jours. */
export async function addLogos(data, docsDir) {
  data.logos ??= {};
  const dir = path.join(docsDir, "logos");
  fs.mkdirSync(dir, { recursive: true });
  const items = Object.values(data.domains).flatMap((d) => d.items);
  let added = 0;
  for (const it of items) {
    const slug = logoSlug(it.name);
    const known = data.logos[slug];
    if (known?.file && fs.existsSync(path.join(docsDir, known.file))) { it.logo = known.file; continue; }
    if (known && Date.now() - Date.parse(known.tried) < 7 * 864e5) continue;
    const site = safeLink(it.url);
    data.logos[slug] = { file: "", tried: new Date().toISOString() };
    if (!site) continue;
    const origin = new URL(site).origin;
    const tries = [];
    try { tries.push(...(await siteIcons(origin)).slice(0, 3).map((i) => i.url)); } catch {}
    tries.push(`${origin}/apple-touch-icon.png`);
    // Service d'icônes de Google, appelé ici depuis GitHub : le téléphone n'y fait jamais appel.
    tries.push(`https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&size=128&url=${encodeURIComponent(origin)}`);
    for (const u of tries) {
      try {
        const { buf, type } = await getImage(u);
        const file = `logos/${slug}.${type}`;
        fs.writeFileSync(path.join(docsDir, file), buf);
        data.logos[slug] = { file, tried: new Date().toISOString() };
        it.logo = file;
        added++;
        break;
      } catch {}
    }
  }
  return added;
}
