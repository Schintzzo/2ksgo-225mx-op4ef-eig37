// Lecture directe des pages officielles qui n'ont pas de flux RSS (Anthropic, Claude, Mistral, xAI…).
// On lit la page « actualités » du site, on repère les liens d'articles, et on ne garde que ceux
// qu'on n'avait encore jamais vus sur cette page. Aucun appel à Claude ici : c'est gratuit.
import { fetchText, decodeEntities, stripHtml, canonicalUrl } from "./util.mjs";
import { fetchArticle } from "./article.mjs";
import { safeLink, redFlag } from "./security.mjs";

const MAX_LINKS = 40; // liens lus par page (les plus récents sont en haut)
const MAX_NEW = 6; // articles ouverts par page et par passage
const MEMORY = 300; // liens mémorisés par page

/** Liens d'articles trouvés dans la page, dans l'ordre d'apparition. */
export function extractLinks(html, pageUrl, pattern) {
  const base = new URL(pageUrl);
  const re = new RegExp(pattern);
  const out = new Map();
  for (const m of html.matchAll(/<a\b[^>]*\bhref=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let u;
    try {
      u = new URL(decodeEntities(m[1]), base);
    } catch {
      continue;
    }
    if (u.hostname.replace(/^www\./, "") !== base.hostname.replace(/^www\./, "")) continue;
    if (!re.test(u.pathname)) continue;
    const key = canonicalUrl(u.href);
    const text = stripHtml(decodeEntities(m[2])).replace(/\s+/g, " ").trim();
    const prev = out.get(key);
    if (!prev) out.set(key, { url: u.href, key, text });
    else if (text.length > prev.text.length) prev.text = text;
    if (out.size >= MAX_LINKS) break;
  }
  return [...out.values()];
}

/**
 * Lit toutes les pages configurées et renvoie les nouveaux articles (même forme que les items RSS).
 * state.pageLinks garde, pour chaque page, les liens déjà vus. Au premier passage sur une page,
 * tout est mémorisé et seuls les articles de moins de `since` sont proposés.
 */
export async function fetchPages(pages, state, since, knownUrls = new Set()) {
  state.pageLinks ??= {};
  const items = [];
  const status = [];
  await Promise.all(
    pages.map(async (p) => {
      try {
        const { text } = await fetchText(p.url, { accept: "text/html,*/*" });
        const links = extractLinks(text, p.url, p.match);
        if (!links.length) throw new Error("aucun lien d'article trouvé");
        const known = state.pageLinks[p.url];
        const first = !known;
        const seen = new Set(known ?? []);
        // Mémorisés (plus jamais regardés) : les liens écartés ici et ceux déjà traités par la veille.
        // Un article proposé n'est PAS mémorisé ici : tant que la veille ne l'a pas traité (pause, trop d'articles),
        // il est reproposé au passage suivant ; une fois traité, il est dans les URL déjà vues.
        const done = new Set();
        const unseen = links.filter((l) => !seen.has(l.key));
        for (const l of unseen) if (knownUrls.has(l.key)) done.add(l.key);
        const todo = unseen.filter((l) => !done.has(l.key));
        const fresh = todo.slice(0, first ? 4 : MAX_NEW);
        if (first) for (const l of todo.slice(4)) done.add(l.key); // premier passage : seuls les plus récents comptent
        let kept = 0;
        for (const l of fresh) {
          if (!safeLink(l.url)) { done.add(l.key); continue; }
          let art = null;
          try {
            art = await fetchArticle(l.url);
          } catch {}
          const date = art?.date ? new Date(art.date) : null;
          // Article ancien remonté dans la liste, ou premier passage sans date fiable : on ne le propose pas.
          if ((date && date < since) || (first && !date)) { done.add(l.key); continue; }
          const title = (art?.title || l.text).replace(/\s+/g, " ").trim().slice(0, 200);
          if (title.length < 8 || redFlag(title, art?.description)) { done.add(l.key); continue; }
          items.push({
            title,
            url: l.url,
            description: (art?.description || art?.text || "").slice(0, 600),
            date: (date ?? new Date()).toISOString(),
            image: art?.image || "",
            sourceName: p.name,
            sourceType: p.type || "officiel",
            lang: p.lang || "",
            aiFocused: p.aiFocused !== false,
            origin: "page",
          });
          kept++;
        }
        state.pageLinks[p.url] = [...new Set([...done, ...(known ?? [])])].slice(0, MEMORY);
        status.push({ name: p.name, ok: true, items: links.length, kept, first });
      } catch (e) {
        status.push({ name: p.name, ok: false, error: String(e.message ?? e) });
      }
    })
  );
  return { items, status };
}
