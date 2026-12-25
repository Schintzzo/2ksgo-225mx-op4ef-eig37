// Appels à Claude via Claude Code en mode automatique (`claude -p`).
// Fonctionne avec l'abonnement Claude (Pro/Max) grâce au jeton CLAUDE_CODE_OAUTH_TOKEN
// créé une seule fois avec `claude setup-token` : aucune clé API, aucun crédit à acheter.
import { spawn } from "node:child_process";
import { log } from "./util.mjs";
import { SECURITY_RULES, claudeEnv, cleanExternal, cleanOutput } from "./security.mjs";

// Modèles par tâche (alias "haiku", "sonnet", "opus" = dernière version). Modifiables sans toucher au code.
// - triage (contrôle anti-doublons) : Sonnet, car c'est la décision la plus délicate, et elle consomme peu
// - résumés et recherche web : Haiku, largement suffisant et bien plus léger pour l'abonnement
export const MODELS = {
  triage: process.env.MODEL_TRIAGE || process.env.CLAUDE_MODEL || "sonnet",
  summary: process.env.MODEL_SUMMARY || process.env.CLAUDE_MODEL || "haiku",
  search: process.env.MODEL_SEARCH || process.env.CLAUDE_MODEL || "haiku",
};
const TASK_MODEL = { low: MODELS.triage, medium: MODELS.summary };

// Compteurs de ce passage (affichés dans le journal et cumulés par semaine dans l'appli)
export const usage = { input: 0, output: 0, searches: 0, calls: 0, costEquivUsd: 0 };

// Limite de l'abonnement Claude atteinte (fenêtre de 5 h ou semaine), partagée avec tout ce qui utilise le compte.
// Ce n'est pas une panne : on s'arrête proprement et on reprend après l'heure de réouverture donnée par Claude.
// Messages connus : « You've hit your 5-hour limit · resets 7:10am (UTC) », « You've hit your weekly limit · resets Dec 23, 7pm (UTC) ».
export const LIMIT_RE = /hit your [\w\s-]{0,24}limit|usage limit|limit reached|limit will reset|out of (extra )?usage/i;
export class LimitError extends Error {
  constructor(message) {
    super(message);
    this.name = "LimitError";
    this.kind = /week/i.test(message) ? "semaine" : /5.hour|session/i.test(message) ? "5 h" : "";
    this.resetAt = parseReset(message);
  }
}
export const isLimit = (e) => e instanceof LimitError || LIMIT_RE.test(String(e?.message ?? ""));

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const tzOffsetMin = (tz, d) => {
  try {
    const name = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" }).formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? "";
    const m = name.match(/GMT([+-])(\d{2}):?(\d{2})?/);
    return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0;
  } catch { return 0; }
};
/** Heure de réouverture lue dans le message de Claude (null si illisible). */
export function parseReset(msg, now = new Date()) {
  const epoch = String(msg).match(/\|(\d{10})\b/); // ancien format : « usage limit reached|1734567890 »
  if (epoch) return new Date(Number(epoch[1]) * 1000);
  const m = String(msg).match(/resets?\s+(?:on\s+)?(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?:\s*\(([^)]+)\))?/i);
  if (!m) return null;
  let h = Number(m[3]);
  if (m[5]) h = (h % 12) + (m[5].toLowerCase() === "pm" ? 12 : 0);
  const min = Number(m[4] ?? 0);
  if (h > 23 || min > 59) return null;
  let d;
  if (m[1]) {
    const mo = MONTHS.indexOf(m[1].toLowerCase());
    if (mo < 0) return null;
    d = new Date(Date.UTC(now.getUTCFullYear(), mo, Number(m[2]), h, min));
    if (d < now - 2 * 864e5) d.setUTCFullYear(d.getUTCFullYear() + 1); // « resets Jan 2 » lu fin décembre
  } else {
    d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, min));
  }
  const tz = (m[6] ?? "UTC").trim();
  if (!/^(UTC|GMT)$/i.test(tz)) d = new Date(d.getTime() - tzOffsetMin(tz, d) * 60000);
  if (!m[1] && d <= now) d = new Date(d.getTime() + 864e5); // « resets 7am » déjà passé aujourd'hui = demain
  return d;
}

function runClaude(args, stdin, timeoutMs = 10 * 60 * 1000) {
  return new Promise((resolve, reject) => {
    const child = spawn("claude", args, { stdio: ["pipe", "pipe", "pipe"], env: claudeEnv() }); // sans les secrets inutiles à Claude
    let out = "", err = "";
    const timer = setTimeout(() => { child.kill("SIGTERM"); reject(new Error("Délai dépassé")); }, timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      let res;
      try { res = JSON.parse(out); } catch {
        const text = (err || out).slice(0, 400);
        return reject(LIMIT_RE.test(text) ? new LimitError(`Claude : ${text}`) : new Error(`Sortie illisible (code ${code}) : ${text}`));
      }
      track(res);
      if (res.is_error) {
        const msg = `Claude : ${res.result ?? res.subtype ?? "erreur"}`;
        return reject(LIMIT_RE.test(msg) ? new LimitError(msg) : new Error(msg));
      }
      resolve(res);
    });
    child.stdin.end(cleanExternal(stdin));
  });
}

function track(res) {
  usage.calls++;
  // modelUsage additionne tous les modèles utilisés pendant l'appel (y compris l'outil de recherche web)
  for (const m of Object.values(res.modelUsage ?? {})) {
    usage.input += (m.inputTokens ?? 0) + (m.cacheReadInputTokens ?? 0) + (m.cacheCreationInputTokens ?? 0);
    usage.output += m.outputTokens ?? 0;
    usage.searches += m.webSearchRequests ?? 0;
  }
  usage.costEquivUsd += res.total_cost_usd ?? 0; // équivalent tarif API : sert de repère de consommation
}

const BASE = ["-p", "--output-format", "json", "--no-session-persistence", "--strict-mcp-config"];

/** Tri et résumés : aucune outil, réponse JSON validée par un schéma. */
export async function callJSON({ system, user, schema, effort = "medium" }) {
  const model = TASK_MODEL[effort] ?? MODELS.summary;
  const args = [...BASE, "--model", model, "--effort", effort, "--tools", "", "--system-prompt", system + SECURITY_RULES, "--json-schema", JSON.stringify(schema)];
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await runClaude(args, user);
      return cleanOutput(res.structured_output ?? JSON.parse(res.result));
    } catch (e) {
      if (attempt >= 2 || isLimit(e)) throw e; // limite atteinte : inutile de réessayer
      log(`↻ nouvel essai après : ${e.message}`);
    }
  }
}

/** Recherche web autonome : Claude utilise ses outils WebSearch/WebFetch puis rend un JSON validé. */
export async function webSearchJSON({ system, user, schema }) {
  const args = [
    ...BASE, "--model", MODELS.search, "--effort", "medium",
    "--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch", "WebFetch",
    "--system-prompt", system + SECURITY_RULES, "--json-schema", JSON.stringify(schema),
  ];
  try {
    const res = await runClaude(args, user, 15 * 60 * 1000);
    return cleanOutput(res.structured_output ?? JSON.parse(res.result));
  } catch (e) {
    if (isLimit(e)) throw e; // remonte : tout le passage se met en pause
    log("⚠️  Recherche web :", e.message);
    return null;
  }
}

export const estimateCost = () => usage.costEquivUsd;

/** « Demander plus de détails » depuis l'appli : Claude peut ouvrir les sources et chercher sur le web. */
export async function detailsJSON({ system, user, schema }) {
  const model = process.env.MODEL_DETAILS || process.env.CLAUDE_MODEL || "sonnet";
  const args = [
    ...BASE, "--model", model, "--effort", "medium",
    "--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch", "WebFetch",
    "--system-prompt", system + SECURITY_RULES, "--json-schema", JSON.stringify(schema),
  ];
  const res = await runClaude(args, user, 8 * 60 * 1000);
  return cleanOutput(res.structured_output ?? JSON.parse(res.result));
}

/** Classements des IA : recherche web approfondie (comparatifs, classements à l'aveugle, forums), plus longue. */
export async function researchJSON({ system, user, schema }) {
  const model = process.env.MODEL_RANK || process.env.CLAUDE_MODEL || "sonnet";
  const args = [
    ...BASE, "--model", model, "--effort", "high",
    "--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch", "WebFetch",
    "--system-prompt", system + SECURITY_RULES, "--json-schema", JSON.stringify(schema),
  ];
  const res = await runClaude(args, user, 25 * 60 * 1000);
  return cleanOutput(res.structured_output ?? JSON.parse(res.result));
}
