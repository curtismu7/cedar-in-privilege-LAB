// Read-only data preparation for the shared ConsoleViews. The lab already owns these hop and token records:
// Mock comes from hopsOf; Real comes from hopsOfReal with all upstreams redacted at capture. Do not rebuild either here.
// No token is decoded or verified in this adapter, and selecting a prompt has no execution or network side effect.

export const CONSOLE_TOKENS_EMPTY = "No run yet. Run a use case and its recorded token state appears here.";
const NO_CALL_TOKEN = "The agent made no API call, so no token was requested.";
const REDACTED_BEARER = /^\[bearer redacted, [0-9]+ chars\]$/;
const REAL_TOKEN_ERROR = /^PingFederate (did not issue a token \(HTTP [0-9]+\)|could not be reached): /;

const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function copyClaims(claims) {
  if (!record(claims)) return null;
  try { return structuredClone(claims); } catch { return null; }
}

function mockToken(run, hops) {
  const issued = hops.find((h) => h.kind === "actor-token" && h.verdict !== "skip");
  const token = run.token;
  if (!issued || !record(token) || typeof token.token !== "string" || !token.token) return null;
  return {
    id: token.token,
    mock: true,
    raw: token.token,
    claims: copyClaims(token.claims),
    edited: token.edited === true,
    label: "MOCK · issued by the lab's in-process PingFederate stand-in. Decoding is not signature verification.",
    hopN: issued.n ?? null
  };
}

function realToken(token, hopN) {
  const claims = {};
  if (Array.isArray(token.scopes) && token.scopes.length) claims.scope = token.scopes.filter((s) => typeof s === "string").join(" ");
  if (typeof token.actSub === "string" && token.actSub) claims.act = { sub: token.actSub };
  return {
    id: token.id,
    mock: false,
    ok: token.ok === true,
    raw: null,
    claims,
    label: token.ok ? token.bearer || "Bearer stays on the server" : token.error || "No token was issued",
    hopN
  };
}

function realTokens(run, hops) {
  // Issuance hops are already in the runner's token order. Never associate by the redacted display label: equal-length tokens share it.
  // HTTP 200 is not proof of issuance: the runner records an error when its JSON has no valid access_token.
  const issue = hops.filter((h) => h.kind === "actor-token" && h.verdict === "ok");
  const failed = hops.filter((h) => h.kind === "actor-token" && h.verdict === "error");
  if (issue.length !== run.tokens.filter((t) => t.ok === true).length || failed.length !== run.tokens.filter((t) => t.ok !== true).length) return null;
  let next = 0;
  return run.tokens.map((token) => {
    const hop = token.ok === true ? issue[next++] : null;
    return realToken(token, hop?.n ?? null);
  });
}

function validRealToken(token) {
  if (typeof token.id !== "string" || !token.id) return false;
  if (token.ok === true) return typeof token.bearer === "string" && REDACTED_BEARER.test(token.bearer) && token.raw === undefined;
  return token.ok === false && typeof token.error === "string" && REAL_TOKEN_ERROR.test(token.error) && token.bearer === undefined && (token.raw === undefined || token.raw === null);
}

function validRealHops(hops, tokens) {
  if (!hops.every((h) => h.kind !== "actor-token" || ((h.verdict === "ok" || h.verdict === "error") && record(h.response) && record(h.response.body)))) return false;
  return tokens.every((token) => {
    const verdict = token.ok === true ? "ok" : "error";
    const bodyKey = token.ok === true ? "bearer" : "error";
    const value = token[bodyKey];
    return hops.some((h) => h.kind === "actor-token" && h.verdict === verdict && h.response.body[bodyKey] === value);
  });
}

function validRealTrace(trace) {
  return record(trace) && trace.source === "real" && record(trace.request) && (trace.response === null || (record(trace.response) && typeof trace.response.status === "number")) && Array.isArray(trace.decisions) && trace.decisions.every((d) => record(d) && (d.basis === "observed" || d.basis === "inferred"));
}

function mockExchanges(run, exchanges) {
  if (Array.isArray(exchanges)) return exchanges.every((e) => record(e) && record(e.trace)) ? exchanges : [];
  if (!Array.isArray(run.calls)) return null;
  const calls = run.calls.filter((c) => record(c) && c.trace);
  if (calls.some((c) => !record(c.trace))) return null;
  return calls.map((c, i) => ({
    step: i + 1,
    title: `Agent calls the door: tools/call ${c.tool} (${c.action})`,
    status: c.trace.response ? c.trace.response.status : null,
    trace: c.trace
  }));
}

function realExchanges(steps) {
  return steps.filter((s) => record(s) && s.trace).map((s, i) => ({
    step: i + 1,
    title: `Frame ${i + 1}: ${s.method} ${s.tool}`,
    status: s.trace.response ? s.trace.response.status : null,
    trace: s.trace
  }));
}

// Each entry is one of the scenario's existing suggestions. Its id is only a stable data key: the existing
// prompt-pick flow still selects the scenario and sends the text through the same ask/Real branch as Details.
export function consolePromptsOf(scenarios, cases) {
  if (!Array.isArray(scenarios) || !Array.isArray(cases)) return [];
  const titles = new Map(cases.map((c) => [c?.id, c?.title]));
  return scenarios.flatMap((s) => Array.isArray(s?.prompts) ? s.prompts.flatMap((text, i) =>
    typeof text !== "string" || !titles.has(s.case) ? [] : [{ id: `${s.id}-${i + 1}`, text, category: titles.get(s.case), case: s.case, scenarioId: s.id }]
  ) : []);
}

export function consolePromptScenarioOf(scenarios, prompts, id) {
  // The three-argument form is consolePromptScenarioOf(scenarios, prompts, id). When no prompt list was
  // prepared, an id cannot select a scenario on its own (it is a prompt id, not a scenario id).
  if (!Array.isArray(scenarios) || !Array.isArray(prompts) || typeof id !== "string") return null;
  const prompt = prompts.find((p) => record(p) && p.id === id);
  if (!prompt) return null;
  return scenarios.find((s) => record(s) && s.id === prompt.scenarioId && s.case === prompt.case && Array.isArray(s.prompts) && s.prompts.some((text) => text === prompt.text)) || null;
}

export function consoleDataOf(run, exchanges = null) {
  if (!record(run)) {
    return { source: null, mode: null, runKey: null, hops: [], trace: [], tokens: [], tokensEmpty: CONSOLE_TOKENS_EMPTY, traceparent: null, empty: true };
  }
  const hopsValid = Array.isArray(run.hops) && run.hops.every((h) => record(h));
  const hops = hopsValid ? run.hops : [];
  if (run.source === "real") {
    const tokensValid = Array.isArray(run.tokens) && run.tokens.every((t) => record(t) && validRealToken(t));
    const stepsValid = Array.isArray(run.steps) && run.steps.every((s) => record(s) && (s.trace === null || validRealTrace(s.trace)));
    const evidenceValid = hopsValid && tokensValid && stepsValid && (run.tokens.length > 0 || hops.every((h) => h.kind !== "actor-token")) && validRealHops(hops, run.tokens);
    const projectedTokens = evidenceValid ? realTokens(run, hops) : null;
    const valid = evidenceValid && projectedTokens !== null;
    const tokens = valid ? projectedTokens : [];
    const trace = valid ? realExchanges(run.steps) : [];
    const empty = !valid || hops.length === 0;
    return {
      source: "real", mode: "real", runKey: run.runId ?? null, hops: valid ? hops : [], trace, tokens,
      tokensEmpty: tokens.length ? null : empty ? CONSOLE_TOKENS_EMPTY : "This run uses an agent key kept on the server. No PingFederate token was requested.",
      traceparent: null, empty
    };
  }
  const tokens = hopsValid ? [mockToken(run, hops)].filter(Boolean) : [];
  const callsValid = run.calls === undefined || (Array.isArray(run.calls) && run.calls.every((c) => record(c)));
  const hasCalls = callsValid && Array.isArray(run.calls) && run.calls.some((c) => c.kind === "call");
  const tokenValid = run.token === undefined || run.token === null || record(run.token);
  const valid = hopsValid && callsValid && tokenValid;
  const trace = valid ? mockExchanges(run, exchanges) || [] : [];
  const shownTokens = valid ? tokens : [];
  const tokensEmpty = shownTokens.length ? null : !valid || run.calls === undefined ? "This run carries no tokens." : !hasCalls ? NO_CALL_TOKEN : run.token === null ? "This run was configured to send no token." : "Token issuance failed or was not recorded.";
  return {
    source: "mock", mode: "mock", runKey: run.id ?? null, hops: valid ? hops : [], trace, tokens: shownTokens, tokensEmpty,
    traceparent: typeof run.traceparent === "string" ? run.traceparent : null, empty: !valid || hops.length === 0
  };
}
