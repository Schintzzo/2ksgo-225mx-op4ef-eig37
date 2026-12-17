// Vérifie que chaque source (flux RSS et pages officielles) répond depuis les serveurs GitHub.
// Aucun appel à Claude, aucune écriture : lancé à la main (workflow « Vérifier les sources »).
import fs from "node:fs/promises";
import { fetchFeed } from "./lib/rss.mjs";
import { fetchText } from "./lib/util.mjs";
import { extractLinks } from "./lib/pages.mjs";
import { fetchArticle } from "./lib/article.mjs";

const sources = JSON.parse(await fs.readFile(new URL("../config/sources.json", import.meta.url), "utf8"));
let bad = 0;
for (const s of sources.rss) {
  try {
    const items = await fetchFeed(s);
    console.log(`✅ RSS  ${s.name} : ${items.length} articles, dernier ${items[0]?.date?.slice(0, 10) ?? "?"}`);
  } catch (e) {
    bad++;
    console.log(`❌ RSS  ${s.name} : ${e.message}`);
  }
}
for (const p of sources.pages ?? []) {
  try {
    const { text } = await fetchText(p.url, { accept: "text/html,*/*" });
    const links = extractLinks(text, p.url, p.match);
    let first = "";
    if (links[0]) {
      const a = await fetchArticle(links[0].url).catch((e) => ({ title: `(article illisible : ${e.message})` }));
      first = ` · 1er : « ${(a.title || links[0].text).slice(0, 70)} » ${a.date?.slice(0, 10) ?? "sans date"}`;
    }
    if (!links.length) bad++;
    console.log(`${links.length ? "✅" : "❌"} PAGE ${p.name} : ${links.length} liens${first}`);
  } catch (e) {
    bad++;
    console.log(`❌ PAGE ${p.name} : ${e.message}`);
  }
}
console.log(`\n${bad} source(s) en échec`);
