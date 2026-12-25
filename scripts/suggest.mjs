// Suggestions : à chaque mise à jour des news (workflow update.yml, même horaires), Claude cherche 0 à 3 conseils vraiment utiles
// dans les domaines choisis dans l'appli (config/suggestions.json). Résultat : docs/data/suggestions.json.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { detailsJSON, usage, isLimit } from "./lib/claude.mjs";
import { pauseActive } from "./lib/pause.mjs";
import { sendPush } from "./lib/push.mjs";
import { redFlag, safeLink } from "./lib/security.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "docs/data/suggestions.json");
const read = (p, d) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8")); } catch { return d; } };

const catalog = read("docs/data/suggest-domains.json", []);
const cfg = read("config/suggestions.json", { domains: [] });
const domains = [...catalog, ...(cfg.custom ?? []).map((c) => ({ ...c, hint: c.hint || "nouveautés et astuces utiles" }))].filter((d) => (cfg.domains ?? []).includes(d.id));
if (!domains.length) { console.log("Aucun domaine choisi : rien à faire."); process.exit(0); }
// Veille en pause (limite de l'abonnement Claude atteinte) : les suggestions attendent la reprise, comme les news.
if (pauseActive(read("data/state.json", {}).pause)) { console.log("⏸️  Abonnement Claude en pause : suggestions au prochain créneau."); process.exit(0); }

const all = read("docs/data/suggestions.json", { days: {} });
all.days ??= {};
const now = new Date();
const day = now.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" }); // AAAA-MM-JJ, heure de Paris
const past = Object.entries(all.days).sort().slice(-45).flatMap(([, d]) => (d.items ?? []).map((i) => `- ${i.title}`));
const MORE = process.env.MORE === "1"; // demandé depuis l'appli : on en veut au moins une

const SYSTEM = `Tu prépares les « suggestions du jour » d'un particulier français (iPhone, PC Windows, voiture avec CarPlay).
Ce qu'il veut : des recommandations tirées de l'actualité récente qui FACILITENT, OPTIMISENT ou AMÉLIORENT son quotidien : nouvelle fonction utile, refonte ou amélioration du design d'une application, nouvel outil, optimisation ou astuce concrète qui fait gagner du temps.
Ce qu'il ne veut pas : la réglementation, les obligations légales, les échéances administratives, les news sans bénéfice pratique.
Règles :
- Uniquement dans les domaines demandés. Privilégie les nouveautés des dernières semaines ; à défaut, une astuce concrète peu connue.
- Qualité avant quantité : ${MORE ? "donne au moins 1 suggestion, au plus 3" : "0 à 3 suggestions ; s'il n'y a rien d'assez utile aujourd'hui, renvoie une liste vide"}.
- Vérifie avec la recherche web (sources fiables : sites officiels, service-public.fr, impots.gouv.fr, Apple, Microsoft, médias reconnus). N'invente rien.
- Ne répète pas une suggestion déjà donnée (liste fournie).
- En français, en tutoyant, simple, sans jargon. Pas de Markdown.
- Pour chaque suggestion : domain (identifiant du domaine), title (court et concret, max 90 caractères), why (1 à 2 phrases : pourquoi c'est utile pour lui), steps (2 à 5 étapes courtes pour le faire), importance (1 = sympa, 2 = utile, 3 = important / à ne pas rater), source (nom + URL vraiment consultée).
- Sois économe : au maximum 6 recherches web et 4 pages ouvertes au total, puis réponds.`;

const schema = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          domain: { type: "string", enum: domains.map((d) => d.id) },
          title: { type: "string" }, why: { type: "string" },
          steps: { type: "array", items: { type: "string" } },
          importance: { type: "integer", enum: [1, 2, 3] },
          source: { type: "object", properties: { name: { type: "string" }, url: { type: "string" } }, required: ["name", "url"] },
        },
        required: ["domain", "title", "why", "steps", "importance", "source"],
      },
    },
  },
  required: ["items"],
};

const user = [
  `Date : ${now.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long", year: "numeric" })}`,
  "Domaines :", ...domains.map((d) => `- ${d.id} = ${d.label} (${d.hint})`),
  cfg.note ? `Précision de sa part : ${String(cfg.note).slice(0, 400)}` : "",
  "", "Déjà suggéré (ne pas répéter) :", past.length ? past.join("\n") : "(rien)",
].filter((l, i, a) => l || a[i - 1]).join("\n");

let items = [];
try {
  const r = await detailsJSON({ system: SYSTEM, user, schema });
  const seen = new Set((all.days[day]?.items ?? []).map((i) => i.title.toLowerCase()));
  items = (r.items ?? [])
    .filter((i) => i.title && !seen.has(i.title.toLowerCase()))
    .filter((i) => { const f = redFlag(i.title, i.why, i.steps); if (f) console.log(`🛡️  Suggestion écartée (${f}) : ${i.title}`); return !f; })
    .slice(0, 3)
    .map((i, k) => ({
      id: `${day}-${Date.now().toString(36)}-${k}`,
      domain: i.domain, title: i.title.trim(), why: i.why.trim(),
      steps: (i.steps ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 6),
      importance: i.importance ?? 2,
      source: safeLink(i.source?.url) ? { name: i.source.name, url: safeLink(i.source.url) } : null,
    }));
  console.log(`${items.length} suggestion(s) (${usage.calls} appel, repère ${usage.costEquivUsd.toFixed(3)})`);
} catch (e) {
  if (isLimit(e)) { console.log("⏸️  Limite de l'abonnement Claude atteinte : suggestions au prochain créneau."); process.exit(0); }
  console.error("Échec :", e.message);
}

const entry = (all.days[day] ??= { items: [] });
entry.items.push(...items);
entry.at = now.toISOString();
// On garde 60 jours ; au-delà, seules les suggestions en favori restent (jusqu'à ce qu'on les enlève).
const favs = new Set(Object.entries(read("data/reading.json", { items: {} }).items ?? {}).filter(([, v]) => v?.s === "fav").map(([id]) => id));
for (const k of Object.keys(all.days).sort().slice(0, -60)) {
  all.days[k].items = (all.days[k].items ?? []).filter((i) => favs.has(i.id));
  if (!all.days[k].items.length) delete all.days[k];
}
fs.writeFileSync(OUT, JSON.stringify(all, null, 1) + "\n");

if (items.length) {
  const top = [...items].sort((a, b) => b.importance - a.importance)[0];
  await sendPush({ title: "Nouvelle suggestion", body: top.title + (items.length > 1 ? ` (+${items.length - 1})` : ""), url: "./#suggestions", tag: "suggest-" + day });
}
