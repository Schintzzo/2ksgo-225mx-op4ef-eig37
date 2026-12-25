// Fusion de deux versions de docs/data/rankings.json (deux passages du workflow qui se croisent) :
// pour chaque domaine on garde le classement le plus récent ; les logos connus sont réunis.
// Usage : node scripts/merge-rankings.mjs <le nôtre> <celui du dépôt> > résultat
import fs from "node:fs";
const [a, b] = process.argv.slice(2).map((p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return { domains: {} }; } });
const out = { ...b, ...a, domains: { ...b.domains }, logos: { ...(b.logos ?? {}) } };
for (const [id, d] of Object.entries(a.domains ?? {}))
  if (!out.domains[id] || Date.parse(d.updatedAt) > Date.parse(out.domains[id].updatedAt)) out.domains[id] = d;
for (const [k, l] of Object.entries(a.logos ?? {})) if (l.file || !out.logos[k]) out.logos[k] = l;
out.list = (a.list?.length ?? 0) >= (b.list?.length ?? 0) ? a.list : b.list;
// Consommation par semaine : chaque passage repart du dépôt à jour et y ajoute la sienne → on garde la plus grande.
const weeks = { ...(b.usage?.weeks ?? {}) };
for (const [k, v] of Object.entries(a.usage?.weeks ?? {})) weeks[k] = Math.max(weeks[k] ?? 0, v);
out.usage = { ...(b.usage ?? {}), ...(a.usage ?? {}), weeks };
process.stdout.write(JSON.stringify(out, null, 1) + "\n");
