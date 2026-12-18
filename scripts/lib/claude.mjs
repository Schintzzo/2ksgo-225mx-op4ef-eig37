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
      try { res = JSON.parse(out); } catch { return reject(new Error(`Sortie illisible (code ${code}) : ${(err || out).slice(0, 400)}`)); }
      track(res);
      if (res.is_error) return reject(new Error(`Claude : ${res.result ?? res.subtype ?? "erreur"}`));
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
      if (attempt >= 2) throw e;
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
