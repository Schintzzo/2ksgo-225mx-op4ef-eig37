// « Demander plus de détails » : lancé depuis l'appli (workflow details.yml).
// Claude relit la news et ses sources, répond à la question, et la réponse est ajoutée à docs/data/details.json.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { detailsJSON, usage, isLimit } from "./lib/claude.mjs";
import { pauseFrom } from "./lib/pause.mjs";
import { redFlag, safeLink } from "./lib/security.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NEWS = path.join(ROOT, "docs/data/news.json");
const OUT = path.join(ROOT, "docs/data/details.json");

const id = (process.env.STORY_ID || "").trim();
const rid = (process.env.REQUEST_ID || "").trim().slice(0, 40);
const question = (process.env.QUESTION || "").trim().slice(0, 800);
const topics = (process.env.TOPICS || "").split("|").map((t) => t.trim()).filter(Boolean).slice(0, 8);

const SYSTEM = `Tu aides quelqu'un qui suit l'actualité des IA grand public. Il lit une news et veut plus de détails.
Règles :
- Réponds en français, simplement, en tutoyant, comme à un ami pas spécialiste.
- Vérifie dans les sources de la news (ouvre-les) et, si besoin, avec quelques recherches web. N'invente rien : si une info n'est pas trouvée, dis-le.
- Réponds à chaque point demandé, dans l'ordre. Phrases courtes. Pas de Markdown (pas de **, de #, ni de listes à puces) : du texte simple, une idée par phrase.
- 120 à 250 mots maximum.
- Donne les liens que tu as vraiment utilisés (2 à 5).
- Sois économe : au maximum 4 recherches web et 4 pages ouvertes au total, puis réponds.`;

const schema = {
  type: "object",
  properties: {
    answer: { type: "string" },
    sources: { type: "array", items: { type: "object", properties: { name: { type: "string" }, url: { type: "string" } }, required: ["name", "url"] } },
  },
  required: ["answer", "sources"],
};

function save(entry) {
  let all = {};
  try { all = JSON.parse(fs.readFileSync(OUT, "utf8")); } catch { /* premier passage */ }
  (all[id] ??= []).push(entry);
  fs.writeFileSync(OUT, JSON.stringify(all, null, 1) + "\n");
}

const base = { rid, topics, question, at: new Date().toISOString() };
const story = JSON.parse(fs.readFileSync(NEWS, "utf8")).stories.find((s) => s.id === id);
if (!id || !rid || !story) {
  save({ ...base, error: "News introuvable (elle a peut-être été retirée du fil)." });
  process.exit(0);
}
const user = [
  `News : « ${story.title} » (publiée le ${story.date.slice(0, 10)})`,
  `Ce que ça fait : ${story.summary.quoi}`,
  `Ce que ça change : ${story.summary.change}`,
  `Pour qui : ${story.summary.dispo}`,
  `L'essayer : ${story.summary.essayer}`,
  `Sources : ${story.sources.map((s) => `${s.name} ${s.url}`).join(" ; ")}`,
  "",
  topics.length ? `Ce qui l'intéresse : ${topics.join(", ")}.` : "",
  question ? `Sa question : ${question}` : "",
].filter((l, i, a) => l || a[i - 1]).join("\n");

try {
  const r = await detailsJSON({ system: SYSTEM, user, schema });
  const sources = (r.sources ?? []).map((s) => ({ name: s.name, url: safeLink(s.url) })).filter((s) => s.url).slice(0, 6);
  const flag = redFlag(r.answer);
  if (flag) throw new Error(`réponse écartée par la protection (${flag})`);
  save({ ...base, answer: String(r.answer ?? "").trim(), sources, at: new Date().toISOString() });
  console.log(`Réponse ajoutée (${usage.calls} appel, repère ${usage.costEquivUsd.toFixed(3)})`);
} catch (e) {
  console.error("Échec :", e.message);
  const back = isLimit(e) ? new Date(pauseFrom(e).until).toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", hour: "2-digit", minute: "2-digit" }) : "";
  save({ ...base, error: back ? `La limite de l'abonnement Claude est atteinte : réessaie ${back.replace(/^(\S+) /, "$1 à ")}.` : "Claude n'a pas pu répondre cette fois. Réessaie dans quelques minutes." });
}
