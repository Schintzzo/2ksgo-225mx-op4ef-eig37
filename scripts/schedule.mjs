// Calendrier des mises à jour, à l'heure de Paris (heure d'été/hiver gérée automatiquement).
// GitHub lance ce script 2 fois par heure (à :35 et :55) ; il décide s'il faut travailler,
// d'après les réglages de docs/data/settings.json (modifiables depuis l'appli, écran ⚙︎ Paramètres).
// - Le passage de :35 prépare les news pour l'heure pile ; celui de :55 rattrape un éventuel raté.
// - Un créneau déjà traité n'est jamais refait (pas de consommation en double).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeSettings, runHours, searchHoursActive } from "../docs/schedule-core.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SETTINGS_FILE = process.env.SETTINGS_FILE || path.join(ROOT, "docs/data/settings.json");

export function loadSettings() {
  try {
    return normalizeSettings(JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")));
  } catch {
    return normalizeSettings();
  }
}

/** Créneau visé : l'heure de Paris dans 30 minutes (7 h 35 → créneau de 8 h). */
export function targetSlot(now = new Date()) {
  const t = new Date(now.getTime() + 30 * 60 * 1000);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(t)
      .map((p) => [p.type, p.value])
  );
  return { hour: Number(parts.hour), key: `${parts.year}-${parts.month}-${parts.day}T${parts.hour}` };
}

export function decide({ now = new Date(), lastSlot = null, manual = false, forceSearch = false, settings = loadSettings() } = {}) {
  const slot = targetSlot(now);
  if (manual) return { run: true, search: forceSearch, slot: "" }; // un lancement manuel ne remplace pas un créneau prévu
  const run = runHours(settings).includes(slot.hour) && lastSlot !== slot.key;
  return { run, search: run && searchHoursActive(settings).includes(slot.hour), slot: slot.key };
}

// Utilisation en ligne de commande (étape GitHub Actions)
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let lastSlot = null;
  try { lastSlot = JSON.parse(fs.readFileSync(path.join(ROOT, "data/state.json"), "utf8")).lastSlot ?? null; } catch {}
  const d = decide({ lastSlot, manual: process.env.MANUAL === "1", forceSearch: process.env.FORCE_SEARCH === "1" });
  console.log(`Créneau ${d.slot} → ${d.run ? `mise à jour${d.search ? " + recherche web" : ""}` : "rien à faire"}`);
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `run=${d.run}\nsearch=${d.search}\nslot=${d.slot}\n`);
  }
}
