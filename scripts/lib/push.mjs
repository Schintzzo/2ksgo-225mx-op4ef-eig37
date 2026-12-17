// Envoi des notifications aux appareils abonnés (data/push.json, rempli par l'appli).
import fs from "node:fs";
import webpush from "web-push";

export const VAPID_PUBLIC = "BCsZ-Wu8_x3rRC31Dkyq6VESW5fp7zr5T6X1iFEvSJ3dipC3YYvQhE-5OILcQbCP-gnMzbBG-0hnBGu8RNGagvQ";
const SUBS = "data/push.json";

/** Envoie { title, body, url, tag } à tous les appareils. Retire ceux qui se sont désabonnés. */
export async function sendPush(payload) {
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!priv) return console.log("Pas de secret VAPID_PRIVATE_KEY : pas de notification.");
  let subs = [];
  try { subs = JSON.parse(fs.readFileSync(SUBS, "utf8")).subs ?? []; } catch { /* aucun abonné */ }
  if (!subs.length) return console.log("Aucun appareil abonné.");
  webpush.setVapidDetails("https://github.com/Schintzzo/2ksgo-225mx-op4ef-eig37", VAPID_PUBLIC, priv);
  const dead = new Set(); let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(payload), { TTL: 6 * 3600, urgency: "normal" }); sent++; }
    catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) dead.add(s.endpoint);
      else console.log("Envoi refusé :", e.statusCode ?? e.message);
    }
  }));
  console.log(`Notification envoyée à ${sent}/${subs.length} appareil(s).`);
  if (dead.size) fs.writeFileSync(SUBS, JSON.stringify({ subs: subs.filter((s) => !dead.has(s.endpoint)) }, null, 2) + "\n");
}
