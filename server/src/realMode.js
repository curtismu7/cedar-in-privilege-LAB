// Real mode, owner-gated: the server runs the real cases (realCases.js) on the page's behalf, only when a valid local .env exists and only while a
// run is in flight. The case table, the runner and the classifier live in realCases.js; this file reads and validates the lab's own .env.
// Everything leans on scripts/real-probe-lib.mjs untouched (it is shared byte for byte with cedar-act-sub-LAB): the same parseEnv/validateEnv gate,
// the same redact() on every string that leaves the lab.
//
// Guard contract (the whole point of this file):
//   - When no case has valid keys, NOTHING here is active: /api/info says every case is unavailable and the netguard stays fully closed.
//   - A valid case opens exactly the hosts it needs (realCases.hostsFor: the PF issuer and the door, or the hold door) in the netguard,
//     allowlisted, not "network on", and only while one run is in flight.
//   - The allowlist is recomputed only from validated .env values, never from a request. A request can trigger a run; it cannot widen the hole.
//   - Secrets never leave this module except through redact(); the client secret, the Basic value and the agent key are never returned.
import { readFileSync, existsSync } from "node:fs";
import { parseEnv } from "../../scripts/real-probe-lib.mjs";
import { REAL_ENV_KEYS, checkEnv, caseStatuses, hostsFor } from "./realCases.js";

// A .env file and a process environment carry the same KEY=VALUE shape: when the file is absent but a known key is set in the process
// environment (docker compose env_file: .env, the owner's optional supply), use that instead. The same checks run on either source, so a
// placeholder value is refused wherever it came from.
export function realModeState(envPath, processEnv = process.env) {
  if (!existsSync(envPath)) {
    const fromProcess = {};
    for (const k of REAL_ENV_KEYS) if (String(processEnv[k] ?? "").trim()) fromProcess[k] = processEnv[k];
    if (Object.keys(fromProcess).length) return checked(fromProcess);
    return { available: false, reason: "no .env file", cases: caseStatuses(checkEnv({})) };
  }
  return checked(parseEnv(readFileSync(envPath, "utf8")));
}

function checked(env) {
  const chk = checkEnv(env);
  const cases = caseStatuses(chk);
  const available = Object.values(cases).some((c) => c.real !== "simulated" && c.available);
  if (!available) {
    const why = [chk.pf.configured ? chk.pf.problem : null, chk.hold.configured ? chk.hold.problem : null].filter(Boolean);
    const reason = why.length ? why.join(" ") : ".env sets none of the keys a real case needs: set the five PF_* keys (act.sub, scope, block) and/or HOLD_DOOR_URL and HOLD_AGENT_KEY (hold). See .env.example";
    return { available: false, reason, cases };
  }
  return { available: true, env, cases, chk };
}

// The origins a case may reach, as a predicate for the netguard (hostnames, from the validated .env only). Returns a restore() function.
export function openScopedHole(netguard, state, caseId) {
  const allowed = hostsFor(caseId, state.env);
  return netguard.addAllowlist((h) => allowed.has(String(h)));
}
