// The shared evidence views of ONE real run. Every request, response, verdict and decision below is already in the redacted
// Real result: this derives a view, never another call or a gateway check the door did not report. The existing Real payload stays untouched.
import { enrichHop } from "./vendor/hopDetail.mjs";
import catalog from "./vendor/hop-catalog.json" with { type: "json" };

const JSON_HEADERS = { "content-type": "application/json" };
const NO_RESPONSE = { status: null, headers: {}, body: null };
const TOOL_KIND = { allowed: "tool-dispatched", held: "tool-held", refused: "tool-refused", "retry-refused": "tool-refused" };
const CREDENTIAL = "Agent key or bearer: kept on the server";

function tokenHop(token) {
  const after = {
    ...(Array.isArray(token.scopes) && token.scopes.length ? { scope: token.scopes.join(" ") } : {}),
    ...(token.actSub ? { act: { sub: token.actSub } } : {})
  };
  return {
    raw: {
      kind: "actor-token", from: "bff", to: "idp", verdict: token.ok ? "ok" : "error", mock: false,
      label: token.ok ? `The lab server requested token ${token.id}; the bearer stays on the server` : `PingFederate did not issue token ${token.id}: ${token.error || "no token"}`,
      request: { url: token.request.url, method: token.request.method, headers: { authorization: token.request.authorization }, body: token.request.form },
      response: { status: token.status, headers: JSON_HEADERS, body: token.ok ? { bearer: token.bearer, scopes: token.scopes || [], actSub: token.actSub || null } : { error: token.error || "no token" } }
    },
    extra: { after, kv: [["bearer", token.bearer || "none issued"], ["credential", CREDENTIAL]] }
  };
}

const NAMES = {
  bff: "Lab server",
  idp: "PingFederate",
  agent: "Lab agent",
  gateway: "Privilege agent gateway",
  mcp: "MCP tool server",
  authorize: "AI policy decision point"
};

function stepHops(step) {
  const trace = step.trace;
  const decisions = Array.isArray(trace?.decisions) ? trace.decisions : [];
  const stages = decisions.map((d) => ({ name: d.label, result: d.outcome === "info" || d.outcome === "skipped" ? "skip" : d.outcome, note: `${d.basis}: ${d.evidence}` }));
  const request = trace?.request || {};
  const response = trace?.response || NO_RESPONSE;
  const credential = decisions.find((d) => d.id === "authenticated");
  const auth = {
    raw: {
      kind: "gateway-check", from: "agent", to: "gateway", verdict: credential?.outcome === "fail" ? "deny" : step.http === null || step.observed === "unreadable" ? "error" : "ok", mock: false,
      label: credential ? `${credential.label}: ${credential.evidence}` : step.http === null ? `${step.tool}: no door response: ${step.reason}` : step.observed === "unreadable" ? `${step.tool}: no authentication or dispatch decision was reported: ${step.reason}` : `${step.tool}: the Real door answered`,
      request, response: credential?.outcome === "fail" || step.observed === "unreadable" ? response : NO_RESPONSE
    },
    extra: { stages, kv: [["tool", step.tool], ["basis", "observed or inferred; never checked"]] }
  };
  const hops = [auth];
  // Authentication failure, an unreadable reply and no HTTP answer end at the gateway: none reports
  // authentication or tool dispatch. A skipped policy stage cannot become a policy exchange.
  if (step.observed === "token-rejected" || step.observed === "unreadable" || step.http === null) return hops;
  if (step.method === "tools/list") {
    hops.push({
      raw: { kind: "tools-list", from: "gateway", to: "mcp", verdict: step.observed === "allowed" ? "ok" : "error", mock: false, label: step.reason, request, response },
      extra: { kv: [["tools", (step.tools || []).join(", ") || "none recorded"]] }
    });
    return hops;
  }
  const policy = decisions.find((d) => ["policy", "grant", "hold"].includes(d.id));
  if (policy) {
    const held = step.observed === "held";
    hops.push({
      raw: {
        kind: "policy-check", from: "gateway", to: "authorize", verdict: held ? "held" : policy.outcome === "fail" ? "deny" : "ok", mock: false,
        label: `${policy.label}: ${policy.evidence}`,
        note: "A depiction of the one Real door reply, not a separate HTTP call or a per-check report from the gateway.",
        request: { method: "OBSERVE", url: trace.request.url, headers: {}, body: { tool: step.tool, replyDecision: policy.id } },
        response: { status: step.http, headers: JSON_HEADERS, body: { outcome: step.observed, basis: policy.basis, reason: step.reason } }
      },
      extra: { decision: { outcome: step.observed, by: `${policy.label} (${policy.basis})`, reasons: [policy.evidence] } }
    });
  } else {
    // A rejected retry, an unreadable response and a status without a policy breakdown claim no policy layer.
    hops.push({
      raw: { kind: "policy-check", from: "gateway", to: "authorize", verdict: "skip", mock: false, label: `No separate policy check was reported for ${step.tool}: ${step.reason}`, note: "The Real reply does not identify a policy check.", request: {}, response: {} },
      extra: {}
    });
  }
  const kind = TOOL_KIND[step.observed] || (step.observed?.startsWith("refused") ? "tool-refused" : "tool-dispatched");
  const verdict = step.observed === "held" ? "held" : kind === "tool-refused" ? "deny" : step.observed === "allowed" ? "ok" : "error";
  hops.push({
    raw: { kind, from: "gateway", to: "mcp", verdict, mock: false, label: step.reason || `${step.tool}: ${step.observed || "no answer"}`, request, response },
    extra: { kv: [["tool", step.tool], ["http", String(step.http)], ["credential", CREDENTIAL]] }
  });
  return hops;
}

export function hopsOfReal(result) {
  if (!result || result.source !== "real") return [];
  const hops = [];
  const tokens = result.tokens || [];
  const shown = new Set();
  for (const step of result.steps || []) {
    // A token belongs immediately before its first dependent step, not before an earlier call's evidence.
    const token = tokens.find((t) => t.id === step.tokenId && !shown.has(t.id));
    if (token) { hops.push(tokenHop(token)); shown.add(token.id); }
    if (step.verdict === "not_run") {
      hops.push({ raw: { kind: "exchange-skipped", from: "lab", to: "agent", verdict: "skip", mock: false, label: `${step.tool}: ${step.reason}`, note: "Not sent: there is no gateway, policy or tool request to draw.", request: {}, response: {} }, extra: {} });
      continue;
    }
    if (!step.trace) continue;
    hops.push(...stepHops(step));
  }
  // Only a completed final allowed call gains a comparison reply. A terminal refusal, hold or incomplete run
  // stops with what the door (or, before a call, the issuer) answered, just as mock hopsOf omits an empty reply.
  const finalStep = (result.steps || []).at(-1);
  if (finalStep?.observed === "allowed" && !result.partial) hops.push({
    raw: {
      kind: "agent-reply", from: "agent", to: "browser", verdict: result.verdict === "fail_open" ? "deny" : "ok", mock: false,
      label: "The lab reports the comparison verdict of the observed Real replies",
      request: {},
      response: { status: 200, headers: JSON_HEADERS, body: { verdict: result.verdict, summary: result.summary } }
    }, extra: { kv: [["case", result.case], ["phase", result.phase || "run"]] }
  });
  return hops.map(({ raw, extra }, i) => {
    const hop = enrichHop({ ...raw, n: i + 1, narrative: raw.label }, catalog, extra, { tokens: "redact", names: NAMES });
    // A skipped step has no RFC exchange to teach; enrichHop otherwise supplies the catalog's forwarding example.
    if (raw.kind === "exchange-skipped") hop.spec = { none: true, why: "No exchange was attempted; no token was forwarded and no policy or tool result is claimed.", failure: "Drawing a gateway call, token forwarding, or tool reply that never occurred." };
    return hop;
  });
}
