// Envoie une notification aux téléphones abonnés quand la mise à jour a trouvé de nouvelles news.
// Usage : node scripts/notify.mjs <ancien news.json>
// Clé privée : secret GitHub VAPID_PRIVATE_KEY. Abonnements : data/push.json (enregistrés par l'appli).
import fs from "node:fs";
import webpush from "web-push";

const VAPID_PUBLIC = "BCsZ-Wu8_x3rRC31Dkyq6VESW5fp7zr5T6X1iFEvSJ3dipC3YYvQhE-5OILcQbCP-gnMzbBG-0hnBGu8RNGagvQ";
const SUBS = "data/push.json";
const SHOWN = ["disponible", "en_deploiement", "bientot"];
const read = (p, d) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return d; } };

const priv = process.env.VAPID_PRIVATE_KEY;
if (!priv) { console.log("Pas de secret VAPID_PRIVATE_KEY : notifications désactivées."); process.exit(0); }
const subs = read(SUBS, { subs: [] }).subs ?? [];
if (!subs.length) { console.log("Aucun appareil abonné."); process.exit(0); }

const before = new Set((read(process.argv[2], {}).stories ?? []).map((s) => s.id));
const now = read("docs/data/news.json", {});
const names = Object.fromEntries((now.themes ?? []).flatMap((t) => t.ais.map((a) => [a.id, a.name])));
const fresh = (now.stories ?? [])
  .filter((s) => SHOWN.includes(s.status) && !before.has(s.id))
  .sort((a, b) => (b.importance ?? 1) - (a.importance ?? 1));
if (!fresh.length) { console.log("Pas de nouvelle news."); process.exit(0); }

const who = (s) => (s.ais ?? []).map((id) => names[id] ?? id).slice(0, 2).join(", ");
const one = fresh.length === 1;
const payload = JSON.stringify({
  title: one ? who(fresh[0]) || "Nouvelle news" : `${fresh.length} nouvelles news`,
  body: one ? fresh[0].title : fresh.slice(0, 3).map((s) => (who(s) ? `${who(s)} : ` : "") + s.title).join("\n"),
  url: one ? `./#${encodeURIComponent(fresh[0].id)}` : "./",
  tag: one ? fresh[0].id : "veille-" + Date.now(),
});

webpush.setVapidDetails("https://github.com/Schintzzo/2ksgo-225mx-op4ef-eig37", VAPID_PUBLIC, priv);
const dead = new Set();
let sent = 0;
await Promise.all(subs.map(async (s) => {
  try { await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, payload, { TTL: 6 * 3600, urgency: "normal" }); sent++; }
  catch (e) {
    if (e.statusCode === 404 || e.statusCode === 410) dead.add(s.endpoint); // appareil désabonné
    else console.log("Envoi refusé :", e.statusCode ?? e.message);
  }
}));
console.log(`${fresh.length} nouvelle(s) news → ${sent}/${subs.length} appareil(s).`);
if (dead.size) fs.writeFileSync(SUBS, JSON.stringify({ subs: subs.filter((s) => !dead.has(s.endpoint)) }, null, 2) + "\n");
