// Pause de la veille quand l'abonnement Claude a atteint sa limite (fenêtre de 5 h ou limite de la semaine).
// L'abonnement est partagé par tout ce qui utilise le compte Claude (news, classements, et l'usage personnel) :
// ce n'est pas une panne. On s'arrête sans erreur (donc sans mail « run failed »), on garde les articles en attente,
// et le premier passage après la réouverture rattrape tout.

/** Pause à enregistrer d'après l'erreur de limite (heure de réouverture + 5 min, bornée entre 5 min et 8 jours). */
export function pauseFrom(e, prev = null, now = new Date()) {
  const min = now.getTime() + 5 * 60000, max = now.getTime() + 8 * 864e5;
  const reset = e?.resetAt instanceof Date && !isNaN(e.resetAt) ? e.resetAt.getTime() + 5 * 60000 : null;
  const fallback = now.getTime() + (e?.kind === "semaine" ? 6 : 1) * 3600e3; // heure illisible : on réessaie plus tard
  const until = Math.min(max, Math.max(min, reset ?? fallback));
  return { until: new Date(until).toISOString(), kind: e?.kind || "", since: prev?.since ?? now.toISOString() };
}

export const pauseActive = (p, now = new Date()) => !!p?.until && Date.parse(p.until) > now.getTime();

export const parisTime = (iso) =>
  new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
