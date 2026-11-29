// hopsOf: map what the mock door really did in one run to demo-hop/1 hops (AGENT-RUN-ADOPTION-GUIDE section 6). Nothing is invented: every label is
// the engine's own sentence (the reason of the sign-in, the Cedar check or the call), the requests and responses are the traces cedarTrace.js built, and
// the token request is the exchange agent.js's tokenExchange() shows. The old fields of the run are never touched; the caller adds `hops` beside them.
//
// Order: [prompt] [token request] then per call gateway sign-in, Cedar policy check, tool result; per approval [step-up] and the receipt; [reply];
// then the checks a refusal never reached, as `skip` hops with an empty request and response (hop-detail README: listed after every hop that ran).
// A held call is `held`; once a human approval recorded AFTER it, that call's hops are `obligation` (needs approval, satisfied) so the reveal carries on.
import { enrichHop } from "./vendor/hopDetail.mjs";
import catalog from "./vendor/hop-catalog.json" with { type: "json" };
import { tokenExchange } from "./agent.js";
import { DOOR, DOOR_URL, ISSUER } from "./cedar.js";

export { catalog };

const NOT_REACHED = "not reached: an earlier check refused the call";
const NO_RESPONSE = { status: null, headers: {}, body: null }; // a step with no HTTP answer of its own (the answer comes with the tool hop)
const JSON_HEADERS = { "content-type": "application/json" };
const STEP_UP_DONE = /after completing the PingID step-up/; // the engine's own words for an approval that went through the step-up (index.js)

// The tool a call's result hop is about, by the door's verdict.
const TOOL_KIND = { allowed: "tool-dispatched", refused: "tool-refused", held: "tool-held" };

export function hopsOf(run, { mode = "mock", prompt, reply, stepUp, trace } = {}) {
  const mock = mode === "mock";
  const calls = Array.isArray(run.calls) ? run.calls : [];
  const span = () => (trace ? trace.child() : run.traceparent);
  const ran = [];
  const skipped = [];
  const add = (hop, extra) => ran.push({ hop: { mock, ...hop }, extra });
  const skip = (hop, note) => skipped.push({ hop: { mock, verdict: "skip", note, request: {}, response: {}, ...hop }, extra: {} });

  // A hold becomes an obligation once an approval recorded after it (a failed step-up never recorded, so its hold stands).
  const satisfied = (c) => calls.some((a) => a.kind === "approval" && a.ok && a.index > c.index);

  const tools = [...new Set(calls.filter((c) => c.kind === "call").map((c) => c.tool))];
  if (typeof prompt === "string") {
    add({
      kind: "prompt", from: "browser", to: "agent", verdict: "ok", traceparent: span(),
      label: "The viewer sends a prompt to the scripted agent (it only picks tools: it cannot change a policy, a token or a verdict)",
      request: { method: "POST", url: "/api/agent/ask", headers: JSON_HEADERS, body: { prompt, scenario: run.scenario } },
      response: { status: 200, headers: JSON_HEADERS, body: { plan: { tools } } }
    }, { kv: [["planned tools", tools.length ? tools.join(", ") : "none"]] });
  }

  // The token request: the agent gets a token from the mock PingFederate. A forged run shows what the issuer GENUINELY signed (run.issued);
  // the edited token only appears at the gateway. No call, or no token, means no request was made (askAgent makes none either).
  const issuedToken = run.issued || run.token;
  if (issuedToken && calls.some((c) => c.kind === "call")) {
    const tex = tokenExchange({ token: issuedToken, scope: (issuedToken.claims || {}).scope, traceparent: span() });
    add({
      kind: "actor-token", from: "agent", to: "idp", verdict: "ok", traceparent: tex.request.headers.traceparent,
      label: "Agent asks the mock PingFederate for a token",
      request: tex.request, response: tex.response,
      ...(run.issued ? { note: "this is the token the issuer really signed; the agent edits it afterwards, and the gateway sees the edited one" } : {})
    }, { after: issuedToken.claims, kv: [["token", "MOCK, signs nothing real"], ["issuer", ISSUER], ["audience", DOOR_URL]] });
  }

  for (const c of calls) {
    if (c.kind === "approval") {
      const approver = c.approver;
      const body = { approval_id: c.approvalId, approver };
      if (c.stepUpFailed || STEP_UP_DONE.test(c.reason)) {
        const factor = stepUp && typeof stepUp.factor === "string" ? { factor: stepUp.factor } : {};
        add({
          kind: "step-up", from: "hitl", to: "idp", verdict: c.ok ? "ok" : "deny", traceparent: span(),
          label: c.ok ? "The approver completes the PingID step-up (simulated)" : c.reason,
          note: "simulated: the lab models the PingID gate itself; this is not a captured request",
          request: { method: "POST", url: "https://pingid.example/mock/step-up", headers: JSON_HEADERS, body: { ...body, ...factor } },
          response: { status: c.ok ? 200 : 401, headers: JSON_HEADERS, body: c.ok ? { completed: true } : { completed: false, reason: c.reason } }
        });
      }
      if (c.ok) {
        add({
          kind: "hitl-receipt", from: "hitl", to: "gateway", verdict: "ok", traceparent: span(),
          label: c.reason,
          note: "simulated: the lab records the approval itself; the URL is this lab's own label, not a captured request",
          request: { method: "POST", url: `${DOOR_URL}/approvals/${c.approvalId}`, headers: JSON_HEADERS, body: { ...body, decision: "approve" } },
          response: { status: 200, headers: JSON_HEADERS, body: { recorded: true, approval_count: c.approvals } }
        }, { kv: [["approval_count", String(c.approvals)]] });
      } else {
        skip({ kind: "hitl-receipt", from: "hitl", to: "gateway", label: "The approval is not recorded: the step-up failed, so the hold stands" }, "the step-up failed, so no approval was recorded");
      }
      continue;
    }

    const signin = c.hops.find((h) => h.stage === "signin");
    const cedar = c.hops.find((h) => h.stage === "cedar");
    const held = c.verdict === "held";
    const hold = held ? (satisfied(c) ? "obligation" : "held") : null;
    const claims = run.token ? run.token.claims : null;

    add({
      kind: "gateway-check", from: "agent", to: "gateway", verdict: signin.ok ? "ok" : "deny", traceparent: signin.traceparent,
      label: signin.reason,
      request: c.trace.request, response: signin.ok ? NO_RESPONSE : c.trace.response,
      ...(signin.ok ? {} : { note: signin.reason })
    }, {
      ...(run.issued && run.token ? { before: run.issued.claims, after: run.token.claims } : {}),
      stages: [{ name: "Workload token (sign-in)", result: signin.ok ? "pass" : "fail", note: signin.reason }],
      kv: [["tool", c.tool], ["action", c.action]]
    });

    if (cedar) {
      const outcome = held ? "HOLD" : cedar.ok ? "PERMIT" : "DENY";
      add({
        kind: "policy-check", from: "gateway", to: "authorize", verdict: held ? hold : cedar.ok ? "ok" : "deny", traceparent: cedar.traceparent,
        label: cedar.reason,
        note: "in-process evaluation by the lab's mock door, not an HTTP call",
        request: {
          method: "EVALUATE", url: `in-process://${DOOR}/cedar`, headers: {},
          body: { action: c.action, resource: `Tool::${c.tool}`, context: { app: DOOR, approval_count: c.approvals, token: claims ? { mock: true, claims } : null } }
        },
        response: { status: null, headers: {}, body: { decision: outcome, ...(cedar.policy ? { policy: cedar.policy } : {}), reason: cedar.reason } }
      }, {
        decision: { outcome, by: cedar.policy ? `Cedar policy ${cedar.policy}` : "no Active policy forbids it", reasons: [cedar.reason] },
        kv: [["action", c.action], ["approval_count", String(c.approvals)]]
      });
    } else {
      skip({
        kind: "policy-check", from: "gateway", to: "authorize",
        label: `AI policy (Cedar), action ${c.action}: ${NOT_REACHED}`
      }, NOT_REACHED);
    }

    add({
      kind: TOOL_KIND[c.verdict], from: "gateway", to: "mcp",
      verdict: held ? hold : c.verdict === "allowed" ? "ok" : "deny",
      traceparent: c.trace.request.headers.traceparent,
      label: c.reason,
      request: c.trace.request, response: c.trace.response
    }, { kv: [["tool", c.tool], ["http", String(c.http)]] });
  }

  if (typeof reply === "string" && reply) {
    add({
      kind: "agent-reply", from: "agent", to: "browser", verdict: "ok", traceparent: span(),
      label: "The agent answers in the chat (the text comes from what the door decided)",
      request: { method: "POST", url: "/api/agent/ask", headers: JSON_HEADERS, body: { prompt: typeof prompt === "string" ? prompt : null } },
      response: { status: 200, headers: JSON_HEADERS, body: { reply } }
    });
  }

  // Only the LAST hold of a run is a hold the reveal waits on. An earlier hold hop (the policy's decision, the held answer a retry followed) is
  // "obligation": it needed an approval, and the hops after it show what came of that. Otherwise the page would stop at the first held hop
  // and never draw the step-up, the retry or the receipt (the failed step-up demo).
  let lastHeld = -1;
  ran.forEach((r, i) => { if (r.hop.verdict === "held") lastHeld = i; });
  ran.forEach((r, i) => { if (r.hop.verdict === "held" && i !== lastHeld) r.hop.verdict = "obligation"; });

  const opts = { tokens: mock ? "raw" : "redact" };
  return [...ran, ...skipped].map(({ hop, extra }, i) => enrichHop({ ...hop, n: i + 1 }, catalog, extra || {}, opts));
}
