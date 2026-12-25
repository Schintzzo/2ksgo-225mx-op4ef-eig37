// Faux Claude pour tester le pipeline sans clé API (MOCK_CLAUDE=1). Aucune intelligence : simple et déterministe.
import { tokens, jaccard } from "./util.mjs";
import { LimitError, isLimit } from "./claude.mjs";
export { isLimit };

export const usage = { input: 0, output: 0, searches: 0, calls: 0, costEquivUsd: 0 };

// Tests : MOCK_LIMIT=search|triage|summary|summary2|consolidate simule « limite de l'abonnement atteinte » à cette étape.
const LIMIT_MSG = process.env.MOCK_LIMIT_MSG || "Claude : You've hit your 5-hour limit · resets 7:10am (UTC)";
let summaries = 0;
const limitAt = (step) => { if (process.env.MOCK_LIMIT === step) throw new LimitError(LIMIT_MSG); };
export const estimateCost = () => 0;

export async function callJSON({ user, schema }) {
  usage.calls++;
  if (schema.properties.duplicates) { limitAt("consolidate"); return { duplicates: [] }; }
  if (schema.properties.decisions) limitAt("triage");
  if (schema.properties.quoi) { summaries++; limitAt("summary"); if (summaries >= 2) limitAt("summary2"); }
  if (schema.properties.items) // rattrapage des présentations : une IA sur deux est « peu connue »
    return { items: [...user.matchAll(/- id: (\w+)\n  titre: .*\n  IA: ([^,\n]*)/g)].map((m, i) => ({ id: m[1], presentationIa: i % 2 ? "" : m[2], presentation: i % 2 ? "" : `${m[2]} est un outil d'IA (texte de test).` })) };
  if (schema.properties.decisions) {
    const blocks = [...user.matchAll(/### (\d+)\nTitre : (.*)/g)].map((m) => ({ i: Number(m[1]), t: tokens(m[2]) }));
    const existing = [...user.matchAll(/- \[(\w+)\] [^·]+· [^·]+· (.*)/g)].map((m) => ({ id: m[1], t: tokens(m[2]) }));
    const groupOf = [];
    return {
      decisions: blocks.map((b, k) => {
        const hit = existing.find((e) => jaccard(e.t, b.t) >= 0.4);
        if (hit) return { candidate: b.i, action: "merge", group: "", storyId: hit.id, reason: "même annonce" };
        const prev = blocks.slice(0, k).find((p) => jaccard(p.t, b.t) >= 0.4);
        const group = prev ? groupOf[prev.i] : `g${b.i}`;
        groupOf[b.i] = group;
        return { candidate: b.i, action: "new", group, storyId: "", reason: "nouveau" };
      }),
    };
  }
  const title = user.match(/Titre : (.*)/)?.[1] ?? "Nouveauté";
  const body = user.split(/Titre : .*\n\n/)[1]?.slice(0, 260) ?? "";
  const ids = schema.properties.ais.items.enum;
  const low = user.toLowerCase();
  const ai = ids.find((id) => id !== "autre" && low.includes(id)) ?? "autre";
  return {
    title,
    quoi: body || "Non précisé",
    change: "Résumé de test (mode MOCK) : le vrai texte sera écrit par Claude.",
    dispo: "Non précisé",
    essayer: "Non précisé",
    theme: schema.properties.theme.enum[0],
    ais: [ai],
    status: "disponible",
    importance: 2,
    presentationIa: "",
    presentation: "",
  };
}

export async function webSearchJSON() {
  usage.calls++;
  limitAt("search");
  return { items: [] };
}

export async function researchJSON({ user }) {
  usage.calls++;
  const n = (user.match(/Critères[^:]*: (.*)/)?.[1] ?? "").split(",").length;
  const names = ["Alpha IA", "Beta Studio", "Gamma Pro", "Delta", "Epsilon", "Zeta Lab"];
  return {
    method: "Classement de test (mode MOCK).",
    items: names.map((name, k) => ({ name, maker: "Test", score: 92 - k * 7, subscores: Array.from({ length: n }, (_, j) => 9 - ((k + j) % 4)),
      verdict: `${name} est un outil de test.`, bestFor: "Les tests", strengths: ["Rapide", "Simple"], weaknesses: ["Fictif"],
      price: k === 3 ? { plan: "Entreprise", text: "Sur devis", monthlyEur: null, note: "" } : { plan: "Pro", text: `${8 + k * 4} €/mois`, monthlyEur: 8 + k * 4, note: k === 1 ? "accès limité" : "" }, free: k % 2 === 0, url: "https://example.com/" })),
    sources: [{ name: "Exemple", url: "https://example.com/test" }],
  };
}
