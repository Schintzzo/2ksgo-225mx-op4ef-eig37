// Classements des IA par domaine (onglet « Classements » de l'appli).
// Claude fait une recherche web approfondie (classements à l'aveugle, comparatifs, forums, X), classe les IA
// de la meilleure à la moins bonne et relève le prix de l'abonnement payant le moins cher.
// DOMAIN = un ou plusieurs identifiants (séparés par des virgules), « all » (tous) ou « auto » :
// un domaine jamais classé, sinon le plus ancien s'il date de plus de refreshDays jours.
// Un classement consomme beaucoup de l'abonnement Claude (≈ 0,7 $ en équivalent API), partagé avec les news :
// en « auto », un seul domaine par nuit, et rien si la veille est en pause ou si la semaine est déjà chargée.
// Résultat : docs/data/rankings.json.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { redFlag, safeLink } from "./lib/security.mjs";
import { addLogos } from "./lib/logos.mjs";
import { isoWeek } from "./lib/util.mjs";
import { pauseActive } from "./lib/pause.mjs";
import { loadSettings } from "./schedule.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "docs/data/rankings.json");
const read = (p, d) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8")); } catch { return d; } };
const ai = process.env.MOCK_CLAUDE === "1" ? await import("./lib/mock-claude.mjs") : await import("./lib/claude.mjs");

const cfg = read("config/rankings.json", { domains: [] });
const data = read("docs/data/rankings.json", { domains: {} });
data.domains ??= {};
const REFRESH = (cfg.refreshDays ?? 14) * 864e5;
const want = (process.env.DOMAIN || "auto").trim();

let todo;
if (want === "logos") todo = []; // logos seulement (sans Claude)
else if (want === "all") todo = cfg.domains;
else if (want === "auto") {
  const age = (d) => Date.now() - Date.parse(data.domains[d.id]?.updatedAt ?? 0);
  const never = cfg.domains.filter((d) => !data.domains[d.id]);
  todo = never.length ? never.slice(0, 1) : cfg.domains.filter((d) => age(d) > REFRESH).sort((a, b) => age(b) - age(a)).slice(0, 1);
} else todo = cfg.domains.filter((d) => want.split(",").includes(d.id)); // un ou plusieurs domaines
if (!todo.length && want !== "logos") console.log("Rien à actualiser.");

// Consommation des classements par semaine : comptée avec celle des news (repère hebdo affiché dans l'appli).
const week = isoWeek(new Date());
data.usage ??= {};
data.usage.weeks ??= {};
const state = read("data/state.json", {});
const cap = loadSettings().weeklyCapUsd || 12;
const weekUsd = () => (state.usageWeeks?.[week]?.costEquivUsd ?? 0) + (data.usage.weeks[week] ?? 0);
if (want === "auto" && todo.length) {
  if (pauseActive(state.pause)) { console.log("⏸️  Abonnement Claude en pause (limite atteinte) : classement reporté."); todo = []; }
  else if (weekUsd() >= cap / 2) { console.log(`Semaine déjà chargée (${weekUsd().toFixed(2)} $ sur un repère de ${cap} $) : classement reporté, la marge reste aux news.`); todo = []; }
}

const today = new Date().toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });

const SYSTEM = `Tu es un analyste indépendant et très rigoureux du marché de l'IA. Tu établis un classement des meilleures IA d'un domaine, de la plus performante à la moins performante, pour un utilisateur français (usage personnel + travail dans un cabinet d'expertise comptable, pas développeur).

Méthode (recherche approfondie, obligatoire) :
1. Liste les outils qui comptent aujourd'hui dans ce domaine, y compris les nouveaux venus forts des dernières semaines. Ne garde que ceux qu'un particulier ou une entreprise en France peut utiliser.
2. Croise plusieurs types de preuves, du plus fiable au moins fiable :
   - classements par votes à l'aveugle et tests indépendants (LMArena, Artificial Analysis — arènes texte, image, vidéo, voix —, TTS Arena, benchmarks reconnus), en notant la date ;
   - comparatifs de médias reconnus qui ont réellement testé (The Verge, Tom's Guide, Les Numériques, Numerama, Frandroid, BDM, 01net, Wired, PCMag, Zapier blog…) ;
   - avis d'utilisateurs (si une page ne s'ouvre pas, comme Reddit ou X, utilise les extraits des résultats de recherche, ex. requête avec « site:reddit.com ») : Reddit (r/singularity, r/ChatGPT, r/ClaudeAI, r/aivideo, r/StableDiffusion, r/midjourney, r/SunoAI, r/Accounting, r/comptabilite…), forums spécialisés, discussions sur X ;
   - pages officielles de prix.
3. Écarte les « top 10 » sponsorisés, les sites d'affiliation et les avis invérifiables. En cas de désaccord, privilégie les tests à l'aveugle et le consensus récent.
4. Vérifie le prix sur la page officielle de tarifs : abonnement PAYANT le moins cher qui donne accès à l'outil (prix mensuel en France, en euros TTC si affiché, sinon en dollars), et s'il existe une version gratuite utile.

Résultat :
- 6 à 12 outils, classés du meilleur au moins bon. La note (score sur 100) doit suivre l'ordre du classement.
- Pour chaque critère donné, une note sur 10 (dans l'ordre des critères).
- verdict : une phrase claire. bestFor : pour qui / pour quoi c'est le meilleur choix. strengths : 2 à 3 forces. weaknesses : 1 à 2 faiblesses.
- price : { plan (nom COURT de l'offre, 25 caractères max, ex. "Google AI Plus", "Standard" ; aucun commentaire), text (ex. "8 €/mois", "20 $/mois", "Sur devis", "À l'usage"), monthlyEur (nombre, converti en euros si besoin ; null si sur devis ou à l'usage), note (remarque utile sur le prix en une courte phrase, ex. "accès limité", "prix non confirmé", "via un partenaire" ; "" si rien) }. free : true si une version gratuite utile existe.
- url : page officielle de l'outil.
- method : 1 à 2 phrases sur ce qui fonde le classement (quels tests, quelles sources).
- sources : 4 à 10 sources réellement consultées (nom + URL).
En français, simple, tutoiement, sans jargon. N'invente rien : pas de prix ni de score de test inventé. Pas de Markdown.
Tu peux faire jusqu'à 30 recherches web et ouvrir jusqu'à 20 pages. Prends le temps de bien vérifier, puis réponds.`;

const schema = {
  type: "object",
  properties: {
    method: { type: "string" },
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" }, maker: { type: "string" }, score: { type: "integer" },
          subscores: { type: "array", items: { type: "integer" } },
          verdict: { type: "string" }, bestFor: { type: "string" },
          strengths: { type: "array", items: { type: "string" } }, weaknesses: { type: "array", items: { type: "string" } },
          price: { type: "object", properties: { plan: { type: "string" }, text: { type: "string" }, monthlyEur: { type: ["number", "null"] }, note: { type: "string" } }, required: ["plan", "text", "monthlyEur", "note"] },
          free: { type: "boolean" }, url: { type: "string" },
        },
        required: ["name", "maker", "score", "subscores", "verdict", "bestFor", "strengths", "weaknesses", "price", "free", "url"],
      },
    },
    sources: { type: "array", items: { type: "object", properties: { name: { type: "string" }, url: { type: "string" } }, required: ["name", "url"] } },
  },
  required: ["method", "items", "sources"],
};

// Coupe proprement (à la fin d'un mot, avec « … ») un texte trop long.
const clip = (s, n) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); if (t.length <= n) return t; const c = t.slice(0, n - 1); return c.slice(0, Math.max(c.lastIndexOf(" "), n * 0.6)).replace(/[\s,;:(–-]+$/, "") + "…"; };
const clamp = (n, a, b) => Math.max(a, Math.min(b, Math.round(Number(n) || 0)));

for (const d of todo) {
  const before = ai.usage.costEquivUsd;
  const t0 = Date.now();
  try {
    const prev = data.domains[d.id]?.items?.map((i, k) => `${k + 1}. ${i.name}`).join(", ");
    const user = [
      `Date : ${today}`,
      `Domaine : ${d.label} — ${d.hint}`,
      `Critères (note sur 10, dans cet ordre) : ${d.criteria.join(", ")}`,
      prev ? `Classement précédent (à revoir entièrement, pas à recopier) : ${prev}` : "",
    ].filter(Boolean).join("\n");
    const r = await ai.researchJSON({ system: SYSTEM, user, schema });
    const items = (r.items ?? [])
      .filter((i) => i.name && !redFlag(i.name, i.verdict, i.bestFor, i.strengths, i.weaknesses, i.price?.text, i.price?.note))
      .sort((a, b) => b.score - a.score)
      .slice(0, 12)
      .map((i) => {
        const was = data.domains[d.id]?.items?.findIndex((p) => p.name.toLowerCase() === i.name.toLowerCase());
        return {
          name: clip(i.name, 40), maker: clip(i.maker, 40), score: clamp(i.score, 0, 100),
          subscores: d.criteria.map((_, k) => clamp(i.subscores?.[k], 0, 10)),
          verdict: clip(i.verdict, 260), bestFor: clip(i.bestFor, 200),
          strengths: (i.strengths ?? []).map((x) => clip(x, 160)).filter(Boolean).slice(0, 3),
          weaknesses: (i.weaknesses ?? []).map((x) => clip(x, 160)).filter(Boolean).slice(0, 2),
          price: { plan: clip(i.price?.plan, 30), text: clip(i.price?.text, 30), note: clip(i.price?.note, 140), monthlyEur: Number.isFinite(i.price?.monthlyEur) ? Math.round(i.price.monthlyEur * 100) / 100 : null },
          free: !!i.free,
          url: safeLink(i.url) || "",
          prevRank: was >= 0 ? was + 1 : null,
        };
      });
    if (items.length < 3) throw new Error(`classement trop court (${items.length})`);
    data.domains[d.id] = {
      updatedAt: new Date().toISOString(),
      method: clip(r.method, 400),
      criteria: d.criteria,
      items,
      sources: (r.sources ?? []).map((s) => ({ name: clip(s.name, 60), url: safeLink(s.url) })).filter((s) => s.url).slice(0, 10),
      costEquivUsd: Math.round((ai.usage.costEquivUsd - before) * 1000) / 1000,
    };
    console.log(`✅ ${d.label} : ${items.map((i) => i.name).join(" > ")} (${Math.round((Date.now() - t0) / 60000)} min, ≈ ${(ai.usage.costEquivUsd - before).toFixed(2)} $)`);
  } catch (e) {
    console.log(`⚠️  ${d.label} : ${e.message} — l'ancien classement est gardé`);
    if (ai.isLimit?.(e) ?? /limit/i.test(e.message)) { console.log("⏸️  Limite de l'abonnement atteinte : arrêt, la suite sera faite plus tard."); break; }
  } finally {
    const spent = ai.usage.costEquivUsd - before;
    if (spent > 0) data.usage.weeks[week] = Math.round(((data.usage.weeks[week] ?? 0) + spent) * 1000) / 1000;
    for (const k of Object.keys(data.usage.weeks).sort().slice(0, -8)) delete data.usage.weeks[k];
  }
  data.generatedAt = new Date().toISOString();
  data.list = cfg.domains.map(({ id, label }) => ({ id, label })); // ordre et noms des onglets dans l'appli
  fs.writeFileSync(OUT, JSON.stringify(data, null, 1) + "\n"); // écrit après chaque domaine : rien n'est perdu si la suite échoue
}

// Logos des IA classées (téléchargés ici, servis par l'appli)
const n = await addLogos(data, path.join(ROOT, "docs"));
console.log(`Logos : ${n} ajouté(s), ${Object.values(data.logos).filter((l) => l.file).length} au total`);
data.list = cfg.domains.map(({ id, label }) => ({ id, label }));
fs.writeFileSync(OUT, JSON.stringify(data, null, 1) + "\n");
