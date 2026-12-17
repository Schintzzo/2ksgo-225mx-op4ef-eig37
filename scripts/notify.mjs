// Envoie une notification aux téléphones abonnés quand la mise à jour a trouvé de nouvelles news.
// Usage : node scripts/notify.mjs <ancien news.json>
import fs from "node:fs";
import { sendPush } from "./lib/push.mjs";

const SHOWN = ["disponible", "en_deploiement", "bientot"];
const read = (p, d) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return d; } };

const before = new Set((read(process.argv[2], {}).stories ?? []).map((s) => s.id));
const now = read("docs/data/news.json", {});
const names = Object.fromEntries((now.themes ?? []).flatMap((t) => t.ais.map((a) => [a.id, a.name])));
const fresh = (now.stories ?? [])
  .filter((s) => SHOWN.includes(s.status) && !before.has(s.id))
  .sort((a, b) => (b.importance ?? 1) - (a.importance ?? 1));
if (!fresh.length) { console.log("Pas de nouvelle news."); process.exit(0); }

const who = (s) => (s.ais ?? []).map((id) => names[id] ?? id).slice(0, 2).join(", ");
const one = fresh.length === 1;
await sendPush({
  title: one ? who(fresh[0]) || "Nouvelle news" : `${fresh.length} nouvelles news`,
  body: one ? fresh[0].title : fresh.slice(0, 3).map((s) => (who(s) ? `${who(s)} : ` : "") + s.title).join("\n"),
  url: one ? `./#${encodeURIComponent(fresh[0].id)}` : "./",
  tag: one ? fresh[0].id : "veille-" + Date.now(),
});
