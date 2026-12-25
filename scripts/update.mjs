// Pipeline de mise à jour de la veille IA.
// 1. Lecture des flux RSS  2. Recherche web autonome (2x/jour)  3. Contrôle anti-doublons
// 4. Résumés en français + vidéo de démo  5. Écriture de docs/data/news.json (lu par l'appli et le widget)
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchFeed } from "./lib/rss.mjs";
import { fetchArticle, videoFromUrl } from "./lib/article.mjs";
import { fetchPages } from "./lib/pages.mjs";
import { canonicalUrl, hash, tokens, jaccard, escapeRegex, daysAgo, log, isoWeek } from "./lib/util.mjs";
import { loadSettings } from "./schedule.mjs";
import { runHours, searchHoursActive } from "../docs/schedule-core.js";

const SETTINGS = loadSettings();
import { CONSOLIDATE_SYSTEM, consolidateSchema, TRIAGE_SYSTEM, triageSchema, SUMMARY_SYSTEM, summarySchema, SEARCH_SYSTEM, searchSchema, searchPrompt, INTRO_SYSTEM, introSchema } from "./lib/prompts.mjs";
import { redFlag, safeLink } from "./lib/security.mjs";
import { isLimit } from "./lib/claude.mjs";
import { pauseFrom, parisTime } from "./lib/pause.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const P = {
  catalog: path.join(ROOT, "config/catalog.json"),
  sources: process.env.SOURCES_FILE || path.join(ROOT, "config/sources.json"),
  state: process.env.STATE_FILE || path.join(ROOT, "data/state.json"),
  news: process.env.NEWS_FILE || path.join(ROOT, "docs/data/news.json"),
  rankings: path.join(ROOT, "docs/data/rankings.json"),
};

const CFG = {
  lookbackDays: Math.min(10, Math.max(1, Number(process.env.LOOKBACK_DAYS) || 3)), // âge max d'un article RSS pris en compte…
  maxLookbackDays: 10, // …ou plus, jusqu'à 10 jours, pour rattraper un passage interrompu (pause, trop d'articles)
  maxCandidates: Number(process.env.MAX_CANDIDATES ?? 80),
  maxNewStories: Number(process.env.MAX_NEW_STORIES ?? 25),
  retentionDays: Number(process.env.RETENTION_DAYS ?? 60),
  doSearch: process.env.DO_SEARCH === "1" || process.env.FORCE_SEARCH === "1", // décidé par scripts/schedule.mjs
  slot: process.env.SLOT || null,
  // Garde-fou abonnement : au-delà de ce repère hebdomadaire (équivalent tarif API, en $), la recherche web
  // est suspendue jusqu'à la semaine suivante ; les flux RSS continuent (ils consomment peu).
  weeklyCapUsd: Number(process.env.WEEKLY_CAP_USD) || SETTINGS.weeklyCapUsd, // réglable dans l'appli
};

const ai = process.env.MOCK_CLAUDE === "1" ? await import("./lib/mock-claude.mjs") : await import("./lib/claude.mjs");

const readJSON = async (p, fallback) => {
  try {
    return JSON.parse(await fs.readFile(p, "utf8"));
  } catch {
    return fallback;
  }
};

const SOURCE_RANK = { officiel: 0, media: 1, x: 2, recherche: 3 };

// Limite de l'abonnement Claude atteinte pendant ce passage : on enregistre l'heure de reprise et on s'arrête proprement.
let pause = null;

async function main() {
  const startedAt = new Date().toISOString();
  let complete = true; // tous les articles en attente ont été traités (sinon le prochain passage élargit sa fenêtre)
  const catalog = await readJSON(P.catalog);
  const sources = await readJSON(P.sources);
  const state = await readJSON(P.state, { seenUrls: {}, lastSearchAt: null });
  const onLimit = (e) => {
    pause = pauseFrom(e, state.pause);
    log(`⏸️  Limite de l'abonnement Claude atteinte${pause.kind ? ` (${pause.kind})` : ""} : pause jusqu'au ${parisTime(pause.until)} (heure de Paris). Rien n'est perdu : les articles en attente seront traités à la reprise.`);
  };
  const news = await readJSON(P.news, { stories: [] });
  const stories = news.stories ?? [];

  const themeIds = catalog.themes.map((t) => t.id);
  const allAis = catalog.themes.flatMap((t) => t.ais.map((a) => ({ ...a, theme: t.id })));
  const keywordRe = new RegExp(`\\b(${allAis.flatMap((a) => a.keywords).map(escapeRegex).join("|")})\\b`, "i");

  const knownUrls = new Set(Object.keys(state.seenUrls));
  for (const s of stories) for (const src of s.sources) knownUrls.add(canonicalUrl(src.url));

  // ---------- 1. Flux RSS ----------
  // Fenêtre : les 3 derniers jours, ou depuis le dernier passage complet s'il est plus ancien (rattrapage après une pause).
  const lastFull = state.lastFullAt ? Date.parse(state.lastFullAt) - 6 * 3600e3 : Infinity;
  const since = new Date(Math.max(daysAgo(CFG.maxLookbackDays).getTime(), Math.min(daysAgo(CFG.lookbackDays).getTime(), lastFull)));
  if (since < daysAgo(CFG.lookbackDays)) log(`Rattrapage : articles publiés depuis le ${parisTime(since.toISOString())}`);
  const feedStatus = [];
  const rssItems = [];
  await Promise.all(
    sources.rss.map(async (src) => {
      try {
        const items = await fetchFeed(src);
        const kept = items.filter(
          (it) =>
            (!it.date || new Date(it.date) >= since) &&
            (it.aiFocused || keywordRe.test(`${it.title} ${it.description}`))
        );
        rssItems.push(...kept);
        feedStatus.push({ name: src.name, ok: true, items: items.length, kept: kept.length });
      } catch (e) {
        feedStatus.push({ name: src.name, ok: false, error: String(e.message ?? e) });
      }
    })
  );
  log(`RSS : ${rssItems.length} articles IA récents sur ${sources.rss.length} flux`);

  // ---------- 1b. Pages officielles sans flux RSS (lecture directe, gratuite) ----------
  const pages = await fetchPages(sources.pages ?? [], state, since, knownUrls);
  const pageItems = pages.items.filter((it) => it.aiFocused || keywordRe.test(`${it.title} ${it.description}`));
  for (const s of pages.status) feedStatus.push({ ...s, name: `${s.name} (page)` });
  log(`Pages officielles : ${pageItems.length} nouveaux articles sur ${(sources.pages ?? []).length} pages${pages.status.filter((s) => !s.ok).map((s) => ` · ⚠️ ${s.name} : ${s.error}`).join("")}`);

  // ---------- 2. Recherche web autonome (comptes X, sites sans RSS) ----------
  const searchItems = [];
  // Repère hebdo : news + classements (les deux puisent dans le même abonnement Claude).
  const rankWeeks = (await readJSON(P.rankings, {})).usage?.weeks ?? {};
  const weekSoFar = (state.usageWeeks?.[isoWeek(new Date())]?.costEquivUsd ?? 0) + (rankWeeks[isoWeek(new Date())] ?? 0);
  if (CFG.doSearch && weekSoFar >= CFG.weeklyCapUsd) log(`⏸️  Recherche web suspendue : repère hebdo atteint (${weekSoFar.toFixed(2)} / ${CFG.weeklyCapUsd} $)`);
  if (CFG.doSearch && weekSoFar < CFG.weeklyCapUsd) {
    // 2 appels (au lieu de 4) : la recherche coûtait ≈ 0,5 $ par passage pour très peu de résultats.
    const groups = [["assistants", "pro"], ["images", "video", "musique", "voix", "quotidien"]];
    const sinceSearch = state.lastSearchAt ? new Date(state.lastSearchAt) : daysAgo(2);
    let okCount = 0;
    for (const g of groups) {
      if (pause) break;
      const themes = catalog.themes.filter((t) => g.includes(t.id));
      const known = stories.filter((s) => g.includes(s.theme) && new Date(s.date) >= daysAgo(5)).map((s) => s.title);
      try {
        const out = await ai.webSearchJSON({
          system: SEARCH_SYSTEM,
          schema: searchSchema,
          user: searchPrompt({
            now: new Date().toLocaleDateString("fr-FR", { dateStyle: "full", timeZone: "Europe/Paris" }),
            since: sinceSearch.toLocaleDateString("fr-FR", { dateStyle: "long", timeZone: "Europe/Paris" }),
            themes,
            sources: sources.search,
            known,
          }),
        });
        if (out) okCount++;
        for (const it of out?.items ?? []) {
          if (!it?.url || !it?.title) continue;
          if (!safeLink(it.url) || redFlag(it.title, it.snippet)) { log(`🛡️  Résultat de recherche écarté (lien ou texte suspect) : ${String(it.url).slice(0, 80)}`); continue; }
          searchItems.push({
            title: it.title,
            url: it.url,
            description: it.snippet ?? "",
            date: it.date && !isNaN(Date.parse(it.date)) ? new Date(it.date).toISOString() : new Date().toISOString(),
            image: "",
            sourceName: it.sourceName || new URL(it.url).hostname,
            sourceType: ["officiel", "media", "x"].includes(it.sourceType) ? it.sourceType : "media",
            lang: "",
            origin: "recherche",
            videoUrl: it.videoUrl || "",
          });
        }
      } catch (e) {
        if (isLimit(e)) { onLimit(e); break; }
        log(`⚠️  Recherche ${g.join("+")} : ${e.message}`);
      }
    }
    if (okCount > 0) state.lastSearchAt = new Date().toISOString();
    log(`Recherche web : ${searchItems.length} résultats`);
  }
  if (pause) return finish(); // rien n'a été traité : tout sera repris après la pause

  // ---------- 3a. Anti-doublons, étape 1 : URL déjà vue ----------
  const byUrl = new Map();
  for (const it of [...rssItems, ...pageItems, ...searchItems]) {
    const key = canonicalUrl(it.url);
    if (knownUrls.has(key)) continue;
    const prev = byUrl.get(key);
    if (!prev || SOURCE_RANK[it.sourceType] < SOURCE_RANK[prev.sourceType]) byUrl.set(key, { ...it, key });
  }
  let candidates = [...byUrl.values()]
    .sort((a, b) => SOURCE_RANK[a.sourceType] - SOURCE_RANK[b.sourceType] || (b.date ?? "").localeCompare(a.date ?? ""))
    .slice(0, CFG.maxCandidates);
  if (byUrl.size > candidates.length) complete = false; // le reste passera au prochain passage
  log(`Après contrôle des URL déjà vues : ${candidates.length} candidats${byUrl.size > candidates.length ? ` (${byUrl.size - candidates.length} gardés pour le prochain passage)` : ""}`);

  if (candidates.length === 0) return finish();

  // ---------- 3b. Anti-doublons, étape 2 : titres très proches (indice pour Claude) ----------
  const toks = candidates.map((c) => tokens(c.title));
  const similarHints = [];
  for (let i = 0; i < candidates.length; i++)
    for (let j = i + 1; j < candidates.length; j++)
      if (jaccard(toks[i], toks[j]) >= 0.45) similarHints.push(`${i}≈${j}`);

  // ---------- 3c. Anti-doublons, étape 3 : tri éditorial par Claude ----------
  const recent = stories.filter((s) => new Date(s.date) >= daysAgo(14));
  const decisions = [];
  try {
  for (let start = 0; start < candidates.length; start += 40) {
    const chunk = candidates.slice(start, start + 40);
    const user = [
      "## Stories déjà publiées (14 derniers jours)",
      recent.length ? recent.map((s) => `- [${s.id}] ${s.date.slice(0, 10)} · ${s.ais.join(", ")} · ${s.title}`).join("\n") : "(aucune)",
      "",
      "## Candidats",
      chunk
        .map((c, k) => `### ${start + k}\nTitre : ${c.title}\nSource : ${c.sourceName} (${c.sourceType})\nDate : ${c.date?.slice(0, 10) ?? "?"}\nExtrait : ${c.description.slice(0, 400)}`)
        .join("\n\n"),
      "",
      similarHints.length ? `## Paires aux titres très proches (probables doublons)\n${similarHints.join(", ")}` : "",
    ].join("\n");
    const out = await ai.callJSON({ system: TRIAGE_SYSTEM, user, schema: triageSchema, effort: "low" });
    decisions.push(...out.decisions);
  }
  } catch (e) {
    if (!isLimit(e)) throw e;
    onLimit(e);
    return finish(); // aucun article n'est marqué comme vu : tout sera trié à la reprise
  }

  const storyById = new Map(stories.map((s) => [s.id, s]));
  const groups = new Map();
  let merged = 0, ignored = 0;
  for (const d of decisions) {
    const c = candidates[d.candidate];
    if (!c) continue;
    c.decided = true;
    if (d.action === "merge" && storyById.has(d.storyId)) {
      addSource(storyById.get(d.storyId), c);
      merged++;
    } else if (d.action === "new" || (d.action === "merge" && !storyById.has(d.storyId))) {
      const key = d.group || `c${d.candidate}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(c);
    } else { ignored++; log(`  ignoré : ${c.title.slice(0, 90)} — ${d.reason ?? ""}`); }
  }
  log(`Tri : ${groups.size} nouvelles annonces, ${merged} fusionnées avec l'existant, ${ignored} ignorées`);

  // ---------- 4. Résumés + vidéo ----------
  const aiIds = allAis.map((a) => a.id);
  const aiCatalogText = catalog.themes.map((t) => `${t.id} : ${t.ais.map((a) => `${a.id} = ${a.name}`).join(", ")}`).join("\n");
  const newGroups = [...groups.values()].slice(0, CFG.maxNewStories);
  for (const group of groups.values()) if (!newGroups.includes(group)) group.forEach((c) => (c.decided = false)); // traité au prochain passage
  if (groups.size > newGroups.length) complete = false;

  for (const group of newGroups) {
    if (pause) { group.forEach((c) => (c.decided = false)); continue; } // limite atteinte : résumé fait à la reprise
    group.sort((a, b) => SOURCE_RANK[a.sourceType] - SOURCE_RANK[b.sourceType]);
    const docs = [];
    let video = null, image = "";
    for (const c of group.slice(0, 3)) {
      video ??= videoFromUrl(c.videoUrl);
      image ||= c.image;
      if (docs.length >= 2) continue;
      try {
        const art = await fetchArticle(c.url);
        docs.push({ c, text: art.text });
        video ??= art.video;
        image ||= art.image;
      } catch {
        docs.push({ c, text: c.description });
      }
    }
    const user = [
      "Identifiants des IA (thème : id = nom) :",
      aiCatalogText,
      "",
      ...docs.map((d, i) => `## Source ${i + 1} — ${d.c.sourceName} (${d.c.sourceType}), ${d.c.date?.slice(0, 10) ?? ""}\nTitre : ${d.c.title}\n\n${d.text}`),
    ].join("\n");
    try {
      const s = await ai.callJSON({ system: SUMMARY_SYSTEM, user, schema: summarySchema(themeIds, aiIds), effort: "medium" });
      const flag = redFlag(s.title, s.quoi, s.change, s.dispo, s.essayer, s.presentation);
      if (flag) { log(`🛡️  Fiche écartée (${flag}) : « ${group[0].title} »`); continue; } // source probablement piégée
      const dates = group.map((c) => c.date).filter(Boolean).sort();
      const story = {
        id: hash(group[0].key),
        title: s.title,
        theme: s.theme,
        ais: [...new Set(s.ais)],
        status: s.status,
        importance: s.importance,
        summary: { quoi: s.quoi, change: s.change, dispo: s.dispo, essayer: s.essayer, intro: makeIntro(s.presentationIa, s.presentation) },
        date: dates[0] ?? new Date().toISOString(),
        addedAt: new Date().toISOString(),
        image,
        video,
        sources: [],
      };
      group.forEach((c) => addSource(story, c));
      stories.push(story);
      storyById.set(story.id, story);
    } catch (e) {
      if (isLimit(e)) onLimit(e);
      else log(`⚠️  Résumé impossible pour « ${group[0].title} » : ${e.message}`);
      group.forEach((c) => (c.decided = false));
    }
  }

  // Les URL traitées ne seront plus jamais reproposées
  const now = new Date().toISOString();
  for (const c of candidates) if (c.decided) state.seenUrls[c.key] = now;

  return finish();

  async function finish() {
    if (!pause) await consolidate(stories, onLimit);
    if (!pause) await backfillIntros(stories, allAis, onLimit);
    const cutoff = daysAgo(CFG.retentionDays).toISOString();
    for (const [u, t] of Object.entries(state.seenUrls)) if (t < cutoff) delete state.seenUrls[u];
    // Les favoris (data/reading.json, rempli par l'appli) ne sont jamais retirés : ils restent jusqu'à ce qu'on les enlève.
    const reading = await readJSON(path.join(ROOT, "data/reading.json"), { items: {} });
    const favs = new Set(Object.entries(reading.items ?? {}).filter(([, v]) => v?.s === "fav").map(([id]) => id));
    const isFav = (s) => favs.has(s.id) || (s.aliases ?? []).some((a) => favs.has(a));
    const kept = stories.filter((s) => s.date >= cutoff || isFav(s)).sort((a, b) => b.date.localeCompare(a.date));
    // Consommation cumulée par jour et par semaine (écran Paramètres de l'appli)
    const addUsage = (bucket, key, keep) => {
      state[bucket] ??= {};
      const u = (state[bucket][key] ??= { runs: 0, calls: 0, input: 0, output: 0, searches: 0, costEquivUsd: 0 });
      u.runs++;
      for (const k of ["calls", "input", "output", "searches"]) u[k] += ai.usage[k];
      u.costEquivUsd = Math.round((u.costEquivUsd + ai.estimateCost()) * 1000) / 1000;
      for (const k of Object.keys(state[bucket]).sort().slice(0, -keep)) delete state[bucket][k];
      return u;
    };
    const week = isoWeek(new Date());
    // Affichage dans l'appli : la consommation des classements s'ajoute à celle des news.
    const rankUsd = (await readJSON(P.rankings, {})).usage?.weeks ?? {};
    const withRank = (k, u) => ({ ...u, rankingsUsd: rankUsd[k] ?? 0, costEquivUsd: Math.round((u.costEquivUsd + (rankUsd[k] ?? 0)) * 1000) / 1000 });
    const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(new Date());
    const w = addUsage("usageWeeks", week, 8);
    addUsage("usageDays", day, 14);
    if (pause) {
      state.pause = pause; // le calendrier (scripts/schedule.mjs) attend la reprise, puis rattrape aussitôt
    } else {
      delete state.pause;
      if (complete) state.lastFullAt = startedAt;
      if (CFG.slot) state.lastSlot = CFG.slot; // en pause, le créneau reste à faire
    }

    const out = {
      generatedAt: new Date().toISOString(),
      themes: catalog.themes.map(({ id, label, emoji, color, ais }) => ({ id, label, emoji, color, ais: ais.map(({ id, name, maker }) => ({ id, name, maker })) })),
      feeds: feedStatus.sort((a, b) => a.name.localeCompare(b.name)),
      lastSearchAt: state.lastSearchAt,
      pause: pause ? { until: pause.until, kind: pause.kind, since: pause.since } : null,
      usageThisWeek: { week, ...withRank(week, w), capUsd: CFG.weeklyCapUsd },
      usage: { weeks: Object.fromEntries(Object.entries(state.usageWeeks).map(([k, u]) => [k, withRank(k, u)])), days: state.usageDays, capUsd: CFG.weeklyCapUsd },
      schedule: { runHours: runHours(SETTINGS), searchHours: searchHoursActive(SETTINGS) },
      stories: kept,
    };
    await fs.mkdir(path.dirname(P.news), { recursive: true });
    await fs.mkdir(path.dirname(P.state), { recursive: true });
    await fs.writeFile(P.news, JSON.stringify(out, null, 1));
    await fs.writeFile(P.state, JSON.stringify(state, null, 1));
    const u = ai.usage;
    log(`✅ ${kept.length} news dans l'appli · appels Claude : ${u.calls}, recherches : ${u.searches}, tokens lus : ${u.input}, écrits : ${u.output} (≈ ${ai.estimateCost().toFixed(3)} $ en tarif API, payé ici par l'abonnement)`);
  }
}

// ---------- Anti-doublons, étape 4 : contrôle final ----------
// Une fois les fiches écrites, Claude relit les nouvelles fiches à côté des news récentes
// et fusionne celles qui parlent de la même annonce (ex. deux articles écrits différemment).
// Présentation d'une IA peu connue ({ ai, text }), ou null pour une IA très connue.
function makeIntro(name, text) {
  const bare = (x) => String(x ?? "").replace(/^["'«»\s]+|["'«»\s]+$/g, ""); // « "" » renvoyé au lieu d'un champ vide
  name = String(name ?? "").trim().slice(0, 40);
  text = String(text ?? "").trim().slice(0, 400);
  return bare(name).length > 1 && bare(text).length > 20 ? { ai: bare(name), text } : null;
}

// News publiées avant la fonction « C'est quoi ? » : présentation ajoutée par lots de 15 (un petit appel par passage).
async function backfillIntros(stories, allAis, onLimit) {
  const nameOf = Object.fromEntries(allAis.map((a) => [a.id, a.name]));
  const todo = stories.filter((s) => s.summary && s.summary.intro === undefined).slice(0, 15);
  if (!todo.length) return;
  try {
    const user = todo.map((s) => `- id: ${s.id}\n  titre: ${s.title}\n  IA: ${s.ais.map((id) => nameOf[id] ?? id).join(", ")}\n  résumé: ${String(s.summary.quoi).slice(0, 300)}`).join("\n");
    const out = await ai.callJSON({ system: INTRO_SYSTEM, user, schema: introSchema, effort: "low" });
    const byId = new Map((out?.items ?? []).map((x) => [x.id, x]));
    let n = 0;
    for (const s of todo) {
      const x = byId.get(s.id);
      if (!x) continue;
      s.summary.intro = redFlag(x.presentationIa, x.presentation) ? null : makeIntro(x.presentationIa, x.presentation);
      if (s.summary.intro) n++;
    }
    log(`Présentations ajoutées aux anciennes news : ${n} sur ${todo.length}`);
  } catch (e) {
    if (isLimit(e)) onLimit(e);
    else log(`⚠️  Présentations : ${e.message}`);
  }
}

async function consolidate(stories, onLimit) {
  const fresh = stories.filter((s) => !s.checked);
  if (!fresh.length) return;
  const recent = stories.filter((s) => new Date(s.date) >= daysAgo(14));
  const line = (s) => `- [${s.id}] ${s.date.slice(0, 10)} · ${s.ais.join(", ")} · ${s.title} — ${s.summary.quoi.split(". ")[0]}`;
  const user = `## Fiches à vérifier\n${fresh.map(line).join("\n")}\n\n## Toutes les fiches récentes\n${recent.map(line).join("\n")}`;
  let out;
  try {
    out = await ai.callJSON({ system: CONSOLIDATE_SYSTEM, user, schema: consolidateSchema, effort: "low" });
  } catch (e) {
    if (isLimit(e)) onLimit(e);
    else log(`⚠️  Contrôle final impossible : ${e.message}`);
    return;
  }
  const byId = new Map(stories.map((s) => [s.id, s]));
  let merged = 0;
  for (const { duplicateId, keepId } of out.duplicates) {
    const dup = byId.get(duplicateId), keep = byId.get(keepId);
    if (!dup || !keep || dup === keep || !stories.includes(dup)) continue;
    dup.sources.forEach((src) => addSource(keep, { url: src.url, sourceName: src.name, sourceType: src.type, origin: src.origin }));
    keep.video ??= dup.video;
    keep.image ||= dup.image;
    if (dup.date < keep.date) keep.date = dup.date;
    // L'appli retrouve ainsi l'état « lue » ou « favori » de la fiche disparue.
    keep.aliases = [...new Set([...(keep.aliases ?? []), dup.id, ...(dup.aliases ?? [])])];
    stories.splice(stories.indexOf(dup), 1);
    merged++;
  }
  fresh.forEach((s) => (s.checked = true));
  log(`Contrôle final : ${merged} doublon(s) fusionné(s)`);
}

function addSource(story, c) {
  const key = canonicalUrl(c.url);
  if (story.sources.some((s) => canonicalUrl(s.url) === key)) return;
  story.sources.push({ name: c.sourceName, url: c.url, type: c.sourceType, origin: c.origin });
  story.sources.sort((a, b) => SOURCE_RANK[a.type] - SOURCE_RANK[b.type]);
  story.updatedAt = new Date().toISOString();
}

main().catch((e) => {
  console.error(e);
  process.exit(1); // vraie panne (pas une limite de l'abonnement, gérée plus haut sans erreur)
});
