// Règles du calendrier, partagées par l'appli (écran Paramètres) et par GitHub (scripts/schedule.mjs).
// Les réglages viennent de docs/data/settings.json, modifiable depuis l'appli.

export const DEFAULT_SETTINGS = {
  autoUpdates: true, // mises à jour automatiques (flux RSS + résumés)
  autoSearch: true, // recherche web automatique (comptes X, sites sans RSS)
  everyHours: 2, // fréquence de base
  quietStart: 1, // pause de nuit : de quietStart h…
  quietEnd: 8, // …jusqu'à quietEnd h (exclu). Identiques = pas de pause.
  mandatoryHours: [8, 12, 17, 18, 19], // toujours faites, même pendant la pause
  searchHours: [8, 12, 18], // créneaux avec recherche web
  weeklyCapUsd: 12, // garde-fou : au-delà, la recherche web se met en pause jusqu'à la semaine suivante
};

const clampHours = (a) => [...new Set((Array.isArray(a) ? a : []).map(Number).filter((h) => Number.isInteger(h) && h >= 0 && h <= 23))].sort((x, y) => x - y);

export function normalizeSettings(raw = {}) {
  const s = { ...DEFAULT_SETTINGS, ...raw };
  return {
    autoUpdates: s.autoUpdates !== false,
    autoSearch: s.autoSearch !== false,
    everyHours: [1, 2, 3, 4, 6, 8, 12, 24].includes(Number(s.everyHours)) ? Number(s.everyHours) : 2,
    quietStart: Math.min(23, Math.max(0, Number(s.quietStart) || 0)),
    quietEnd: Math.min(23, Math.max(0, Number(s.quietEnd) || 0)),
    mandatoryHours: clampHours(s.mandatoryHours),
    searchHours: clampHours(s.searchHours),
    weeklyCapUsd: Math.max(0, Number(s.weeklyCapUsd) || DEFAULT_SETTINGS.weeklyCapUsd),
  };
}

export function isQuiet(hour, s) {
  if (s.quietStart === s.quietEnd) return false;
  return s.quietStart < s.quietEnd
    ? hour >= s.quietStart && hour < s.quietEnd
    : hour >= s.quietStart || hour < s.quietEnd; // pause qui passe minuit (ex. 23 h → 7 h)
}

/** Heures de mise à jour : fréquence de base hors pause de nuit, + heures obligatoires, + heures de recherche. */
export function runHours(settings) {
  const s = normalizeSettings(settings);
  if (!s.autoUpdates) return [];
  const hours = new Set(s.mandatoryHours);
  for (let h = 0; h < 24; h += s.everyHours) if (!isQuiet(h, s)) hours.add(h);
  if (s.autoSearch) s.searchHours.forEach((h) => hours.add(h));
  return [...hours].sort((a, b) => a - b);
}

export function searchHoursActive(settings) {
  const s = normalizeSettings(settings);
  return s.autoUpdates && s.autoSearch ? s.searchHours : [];
}
