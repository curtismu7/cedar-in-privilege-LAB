import { describe, it, expect, vi, afterEach, beforeAll } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import React from "react";
import RealRunPanel, { RealResult } from "../web/src/RealRunPanel.jsx";
import { VERDICT_LABEL } from "../web/src/realKinds.js";
import realEvidence from "./fixtures/real-evidence.json";

// The Real run panel against a stubbed fetch: every verdict is drawn in plain words (never a pass banner), the redacted bearer label is the only
// token shown, the real trace is titled "What the real door answered", and the hold box offers a retry with the approval id (the page never approves).

beforeAll(() => {
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false;
  if (!HTMLElement.prototype.releasePointerCapture) HTMLElement.prototype.releasePointerCapture = () => {};
});
afterEach(() => { vi.unstubAllGlobals(); cleanup(); });

const trace = (status, body) => ({
  source: "real",
  request: { method: "POST", url: "https://door.example/mcp", headers: { authorization: "Bearer <token, 375 characters, kept on the server>" }, body: { jsonrpc: "2.0", id: 1, method: "tools/call" } },
  response: { status, headers: { "content-type": "application/json" }, body },
  decisions: [{ id: "authenticated", label: "Workload token", outcome: "pass", basis: "inferred", evidence: "the gateway answered after the caller was known" }],
  record: null
});
const step = (o = {}) => ({ index: 0, tool: "CountTool", method: "tools/call", tokenId: "t1", expected: "allowed", expectedText: "served", observed: "allowed", basis: "observed", http: 200, reason: "served", verdict: "matches", matches: true, note: null, trace: trace(200, { result: {} }), ...o });
const token = (o = {}) => ({ id: "t1", scope: "openid index:list-example", request: { method: "POST", url: "https://pf.example/as/token.oauth2", authorization: "Basic <client credentials, kept on the server>", form: {} }, status: 200, ok: true, bearer: "[bearer redacted, 375 chars]", scopes: ["openid", "index:list-example"], actType: "object", actSub: "agent-client-example", mock: false, ...o });
// Small hand-built hops remain only for the mixed-summary layout checks; the mutation-sensitive checks below use server-generated Real evidence.
const evidenceHops = [
  { n: 1, kind: "actor-token", from: "bff", to: "idp", verdict: "ok", mock: false, title: "Token request", narrative: "Token request", label: "Token request", request: {}, response: {}, spec: { none: true, why: "Observed request.", failure: "No token." } },
  { n: 2, kind: "tool-refused", from: "gateway", to: "mcp", verdict: "deny", mock: false, title: "Refusal", narrative: "Refusal", label: "Refusal", request: {}, response: {}, spec: { none: true, why: "Observed refusal.", failure: "No reply." } },
];
const result = (o = {}) => ({
  runId: "real-1", at: "2026-11-29T12:00:00.000Z", label: "real", source: "real", case: "actsub", phase: "run",
  verdict: "matches", matches: true, summary: "Matches what this case expects (read from the live door in this run: one observation).",
  expected: "CountTool served and ListIndexTool refused", notes: [], issuerOrigin: "https://pf.example", doorOrigin: "https://door.example",
  tokens: [token()], steps: [step()], partial: false, traceBasis: "Every decision in a real trace is observed or inferred.", act: "object", actSub: "agent-client-example", ...o
});
const holdResult = (o = {}) => result({
  case: "hold", verdict: "held", matches: true, summary: "Held for a human, as this case expects: waiting for the owner's approval. The page never approves.",
  expected: "SearchIndexTool held for a human", issuerOrigin: null, tokens: [],
  steps: [step({ tool: "SearchIndexTool", tokenId: null, expected: "held", expectedText: "held for a human (pending_approval)", observed: "held", http: 403, reason: "HTTP 403 pending_approval", verdict: "held", trace: trace(403, { error: { code: -32600, data: { status: "pending_approval" } } }) })],
  hold: { instructionId: "ins_000001", expiresAt: "2026-11-29T12:05:00.000Z", retryHeader: "X-Example-Approval-Id", policyIds: ["hold-policy-example:1"], reason: null, http: 403, canRetry: true },
  ...o
});

const CASE = (o = {}) => ({ id: "actsub", n: 3, title: "Agent act.sub gate", real: "real", label: "real", available: true, reason: null, ...o });
const ok = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
function stubFetch(handler) {
  const calls = [];
  vi.stubGlobal("fetch", vi.fn(async (path, opts) => {
    calls.push({ path, method: (opts && opts.method) || "GET", body: opts && opts.body ? JSON.parse(opts.body) : undefined });
    if (path === "/api/real/last") return ok({ result: null, byCase: {} });
    return handler(path, calls[calls.length - 1]);
  }));
  return calls;
}

describe("RealRunPanel: what each case is", () => {
  it("a simulated case says nothing is sent for it in Real mode, gives the reason and has no run button", () => {
    stubFetch(() => ok({}));
    render(<RealRunPanel caseInfo={CASE({ id: "claims", n: 5, title: "Claims we protect", real: "simulated", available: false, reason: "Simulated: a custom claim needs a PingFederate claim mapping. Owner action: map it." })} />);
    expect(screen.getByTestId("real-kind").textContent).toBe("Simulated");
    expect(screen.getByTestId("real-simulated-reason").textContent).toMatch(/nothing is sent for it while Mode is Real/);
    expect(screen.getByTestId("real-simulated-reason").textContent).toMatch(/Owner action: map it/);
    expect(screen.queryByTestId("real-run-btn")).toBeNull();
  });

  it("a real case that cannot run says which key is missing and has no run button", () => {
    stubFetch(() => ok({}));
    render(<RealRunPanel caseInfo={CASE({ available: false, reason: "Real scope case: missing: PF_SCOPE_ALT" })} />);
    expect(screen.getByTestId("real-unavailable-reason").textContent).toMatch(/missing: PF_SCOPE_ALT/);
    expect(screen.queryByTestId("real-run-btn")).toBeNull();
  });

  it("labels the three kinds: Real, Real (owner completes), Simulated", () => {
    stubFetch(() => ok({}));
    const { rerender } = render(<RealRunPanel caseInfo={CASE()} />);
    expect(screen.getByTestId("real-kind").textContent).toBe("Real");
    rerender(<RealRunPanel caseInfo={CASE({ id: "hold", n: 1, real: "owner-completes" })} />);
    expect(screen.getByTestId("real-kind").textContent).toBe("Real (owner completes)");
    expect(screen.getByTestId("real-run-btn").textContent).toMatch(/Mint the hold/);
  });
});

describe("RealRunPanel: the intro states what the click does on the tenant (L1)", () => {
  it("a real case says read-only calls, and does not claim a hold is made", () => {
    stubFetch(() => ok({}));
    render(<RealRunPanel caseInfo={CASE()} />);
    const text = screen.getByTestId("real-run").textContent;
    expect(text).toMatch(/read-only calls only/);
    expect(text).toMatch(/Nothing is created, changed or deleted on the tenant/);
    expect(text).not.toMatch(/real hold/);
  });
  it("the hold case says plainly the click creates a real hold and sends a PingID push, once per cooldown, and never claims nothing is created", () => {
    stubFetch(() => ok({}));
    render(<RealRunPanel caseInfo={CASE({ id: "hold", n: 1, real: "owner-completes" })} />);
    const text = screen.getByTestId("real-run").textContent.replace(/\s+/g, " ");
    expect(text).toMatch(/creates a real hold on the live door/);
    expect(text).toMatch(/sends a PingID push to the approver/);
    expect(text).toMatch(/once per cooldown/);
    expect(text).toMatch(/page never approves/i);
    expect(text).not.toMatch(/Nothing is created, changed or deleted/);
    expect(text).not.toMatch(/read-only calls only/);
  });
});

describe("RealRunPanel: running a case", () => {
  it("posts exactly {case}, then draws the verdict, the expected line, the redacted bearer label, the numbered frames and the real trace", async () => {
    const calls = stubFetch(() => ok(result({ steps: [step({ tool: "tools/list", method: "tools/list", expected: "info", expectedText: "any answer (information only)", verdict: "info", matches: null, tools: ["CountTool", "ListIndexTool"] }), step({ index: 1 }), step({ index: 2, tool: "ListIndexTool", expected: "refused", expectedText: "refused by an AI policy", observed: "refused-by-policy", http: 400, reason: "action denied by policy" })] })));
    render(<RealRunPanel caseInfo={CASE()} />);
    expect(screen.getByTestId("real-empty")).toBeTruthy();
    fireEvent.click(screen.getByTestId("real-run-btn"));
    await waitFor(() => expect(screen.getByTestId("real-result")).toBeTruthy());
    expect(calls.find((c) => c.path === "/api/real/run").body).toEqual({ case: "actsub" });
    expect(screen.getByTestId("real-verdict-chip").textContent).toBe("MATCHES");
    expect(screen.getByTestId("real-summary").textContent).toMatch(/^Matches what this case expects/);
    expect(screen.getByTestId("real-expected").textContent).toBe("CountTool served and ListIndexTool refused");
    expect(screen.getByTestId("real-bearer-t1").textContent).toBe("[bearer redacted, 375 chars]");
    expect(screen.getByTestId("real-frames").querySelectorAll("li").length).toBe(3);
    expect(screen.getByTestId("real-frame-1").textContent).toMatch(/tools\/list/);
    expect(screen.getByTestId("real-frame-3").textContent).toMatch(/refused-by-policy, HTTP 400/);
    expect(screen.getByTestId("real-frame-verdict-1").textContent).toBe("INFO");
    const trace = screen.getByTestId("gateway-trace");
    expect(within(trace).getByRole("heading", { level: 2 }).textContent).toBe("What the real door answered");
    expect(within(trace).getByTestId("gateway-trace-basis").textContent).toMatch(/observed .* or inferred/);
    expect(document.body.textContent).not.toMatch(/What the mock door did/);
    expect(document.body.textContent).not.toMatch(/\bPASS(ED)?\b.*what this case expects/i);
    // nothing on the page is a bearer value
    expect(document.body.textContent).not.toMatch(/eyJ/);
  });

  it("shows the server's refusal (real_busy) as an alert and keeps no result", async () => {
    stubFetch(() => ok({ error: "real_busy", message: "a real run is already in flight (the netguard hole is process-wide, so only one real run at a time)" }, 409));
    render(<RealRunPanel caseInfo={CASE()} />);
    fireEvent.click(screen.getByTestId("real-run-btn"));
    await waitFor(() => expect(screen.getByTestId("real-error").textContent).toMatch(/real_busy: a real run is already in flight/));
    expect(screen.queryByTestId("real-result")).toBeNull();
    expect(screen.getByTestId("real-run-btn").disabled).toBe(false);
  });

  it("survives an unreachable server", async () => {
    vi.stubGlobal("fetch", vi.fn(async (path) => { if (path === "/api/real/last") return ok({ result: null, byCase: {} }); throw new TypeError("Failed to fetch"); }));
    render(<RealRunPanel caseInfo={CASE()} />);
    fireEvent.click(screen.getByTestId("real-run-btn"));
    await waitFor(() => expect(screen.getByTestId("real-error").textContent).toMatch(/not reachable/));
  });

  it("restores this workspace's last run from /api/real/last and clears it on Reset", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok({ result: result(), byCase: { actsub: result() } })));
    const { rerender } = render(<RealRunPanel caseInfo={CASE()} resetKey={0} />);
    await waitFor(() => expect(screen.getByTestId("real-result")).toBeTruthy());
    rerender(<RealRunPanel caseInfo={CASE()} resetKey={1} />);
    await waitFor(() => expect(screen.queryByTestId("real-result")).toBeNull());
  });

  it("a late reply never lands after a Reset", async () => {
    let release;
    vi.stubGlobal("fetch", vi.fn((path) => (path === "/api/real/last" ? Promise.resolve(ok({ result: null, byCase: {} })) : new Promise((r) => { release = () => r(ok(result())); }))));
    const { rerender } = render(<RealRunPanel caseInfo={CASE()} resetKey={0} />);
    fireEvent.click(screen.getByTestId("real-run-btn"));
    rerender(<RealRunPanel caseInfo={CASE()} resetKey={1} />);
    release();
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId("real-result")).toBeNull();
  });
});

describe("RealResult: every verdict in plain words", () => {
  const cases = [
    ["matches", "MATCHES", "Matches what this case expects (one observation)."],
    ["does_not_match", "DOES NOT MATCH", "Does NOT match what this case expects."],
    ["fail_open", "FAIL-OPEN", "FAIL-OPEN: a call executed where a refusal or a hold was expected."],
    ["held", "HELD", "Held for a human, as this case expects."],
    ["token_error", "TOKEN ERROR", "Token error: no token, so no policy was exercised."],
    ["unreadable", "UNREADABLE", "Unreadable: the door answered something this lab cannot read."]
  ];
  for (const [verdict, label, summary] of cases) {
    it(`${verdict} reads ${label} and never a pass banner`, () => {
      render(<RealResult result={result({ verdict, summary, matches: verdict === "matches" || verdict === "held", notes: ["a note the case needs"] })} />);
      expect(screen.getByTestId("real-verdict-chip").textContent).toBe(label);
      expect(screen.getByTestId("real-summary").textContent).toBe(summary);
      expect(screen.getByTestId("real-notes").textContent).toMatch(/a note the case needs/);
      expect(screen.getByTestId("real-verdict").textContent).not.toMatch(/\bpass(ed)?\b/i);
    });
  }

  it.each(["actsub", "scope"])("a mixed %s run keeps MATCHES without an overall PERMIT or DENY banner", (id) => {
    const steps = id === "actsub"
      ? [step({ tool: "CountTool" }), step({ index: 1, tool: "ListIndexTool", expected: "refused", observed: "refused-by-policy", http: 400 })]
      : [step({ tool: "SearchIndexTool", expected: "refused", observed: "refused-by-policy", http: 400 }), step({ index: 1, tool: "SearchIndexTool", tokenId: "t2" })];
    render(<RealResult result={result({ case: id, hops: evidenceHops, steps })} />);
    expect(screen.getByTestId("real-verdict-chip").textContent).toBe("MATCHES");
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    expect(screen.getByTestId("real-evidence").textContent).not.toMatch(/\bALLOWED\b|\bREFUSED\b/);
  });

  it("a single refused call retains DOES NOT MATCH and no overall banner overrides it", () => {
    const run = realEvidence.actsub;
    const steps = [run.steps[2]];
    const hops = run.hops.slice(-3).map((hop, n) => ({ ...hop, n: n + 1 }));
    render(<RealResult result={{ ...run, verdict: "does_not_match", matches: false, summary: "Does NOT match what this case expects.", steps, hops }} />);
    expect(screen.getByTestId("real-verdict-chip").textContent).toBe("DOES NOT MATCH");
    expect(screen.getByTestId("real-evidence").textContent).toMatch(/Refused/);
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
  });

  it("holds, rejected retries and non-matching outcomes retain their observed comparison words", () => {
    const { rerender } = render(<RealResult result={realEvidence.held} />);
    expect(screen.getByTestId("real-evidence").textContent).toMatch(/Held/);
    expect(screen.getByTestId("real-verdict-chip").textContent).toBe("HELD");
    expect(screen.queryByTestId("verdict-banner")).toBeNull();
    for (const [key, verdict] of [["actsub", "does_not_match"], ["scope", "fail_open"], ["block", "token_error"], ["held", "unreadable"]]) {
      const observed = realEvidence[key];
      const run = { ...observed, verdict, matches: false, summary: "Observed outcome does not match this comparison.", ...(key === "held" ? { phase: "retry", rejected: true, hold: undefined } : {}) };
      rerender(<RealResult result={run} />);
      expect(screen.getByTestId("real-evidence")).toBeTruthy();
      expect(screen.getByTestId("real-verdict-chip").textContent).toBe(VERDICT_LABEL[verdict]);
      expect(screen.queryByTestId("verdict-banner")).toBeNull();
    }
  });

  it("flags a partial run and a token error's request without a bearer", () => {
    render(<RealResult result={result({ verdict: "token_error", partial: true, tokens: [token({ ok: false, status: 400, bearer: undefined, scopes: [], actSub: null, actType: null, error: "the client may not request the scope" })] })} />);
    expect(screen.getByTestId("real-partial")).toBeTruthy();
    expect(screen.getByTestId("real-token-t1").textContent).toMatch(/HTTP 400: the client may not request the scope/);
    expect(screen.getByTestId("real-bearer-t1").textContent).toBe("none issued");
  });
});

describe("RealResult: the hold shapes", () => {
  it("S7: the inferred hold (HTTP 200 with pending_approval in the text) prints its real status, and a missing status prints no stray HTTP", () => {
    const { rerender } = render(<RealResult result={holdResult({ hold: { instructionId: "ins_000002", expiresAt: null, retryHeader: null, policyIds: [], reason: null, http: 200, canRetry: false } })} />);
    expect(screen.getByTestId("hold-http").textContent).toBe("HTTP 200 pending_approval");
    rerender(<RealResult result={holdResult({ hold: { instructionId: "ins_000002", expiresAt: null, retryHeader: null, policyIds: [], reason: null, canRetry: false } })} />);
    expect(screen.getByTestId("hold-http").textContent).toBe("pending_approval");
  });

  it("S6: a retry held again shows the pending summary, not 'as this case expects'", () => {
    render(<RealResult result={holdResult({ phase: "retry", retryOf: "ins_000001", matches: false, summary: "Still waiting for the owner's approval: the call has not executed yet." })} />);
    expect(screen.getByTestId("real-summary").textContent).toBe("Still waiting for the owner's approval: the call has not executed yet.");
    expect(screen.getByTestId("real-summary").textContent).not.toMatch(/as this case expects/);
  });
});

describe("RealResult: the hold", () => {
  it("shows the 403, instruction id, expiry and retry header, tells the owner to approve on the phone or console, and says the page never approves", () => {
    render(<RealResult result={holdResult()} />);
    expect(screen.getByTestId("hold-http").textContent).toBe("HTTP 403 pending_approval");
    expect(screen.getByTestId("hold-id").textContent).toBe("ins_000001");
    expect(screen.getByTestId("hold-expires").textContent).not.toBe("not stated");
    expect(screen.getByTestId("hold-header").textContent).toBe("X-Example-Approval-Id");
    expect(screen.getByTestId("hold-instruction").textContent).toMatch(/Approve this on your phone or in the Privilege console/);
    expect(screen.getByTestId("hold-instruction").textContent).toMatch(/This page never approves/);
    expect(screen.queryByRole("button", { name: /approve$/i })).toBeNull();
    expect(screen.getByTestId("retry-id").value).toBe("ins_000001");
  });

  it("Retry posts exactly {instructionId} to /api/real/hold/retry and draws the retry result", async () => {
    const calls = stubFetch((path) => (path === "/api/real/hold/retry" ? ok(result({ case: "hold", phase: "retry", verdict: "matches", summary: "Matches what this case expects (the call was served after the approval).", hold: undefined, steps: [step({ tool: "SearchIndexTool", tokenId: null })], tokens: [], issuerOrigin: null })) : ok({}, 404)));
    render(<RealResult result={holdResult()} onRetry={(id) => fetch("/api/real/hold/retry", { method: "POST", body: JSON.stringify({ instructionId: id }) })} />);
    fireEvent.change(screen.getByTestId("retry-id"), { target: { value: "ins_000042" } });
    fireEvent.click(screen.getByTestId("retry-btn"));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/real/hold/retry")).toBe(true));
    expect(calls.find((c) => c.path === "/api/real/hold/retry").body).toEqual({ instructionId: "ins_000042" });
  });

  it("the panel itself retries through /api/real/hold/retry and replaces the hold with the retry's result; a still-pending retry stays held", async () => {
    let n = 0;
    const calls = stubFetch((path) => {
      if (path === "/api/real/run") return ok(holdResult());
      n += 1;
      return ok(n === 1
        ? holdResult({ phase: "retry", summary: "Held for a human, as this case expects: still pending." })
        : result({ case: "hold", phase: "retry", summary: "Matches what this case expects (served after the approval).", hold: undefined, tokens: [], issuerOrigin: null }));
    });
    render(<RealRunPanel caseInfo={CASE({ id: "hold", n: 1, real: "owner-completes" })} />);
    fireEvent.click(screen.getByTestId("real-run-btn"));
    await waitFor(() => expect(screen.getByTestId("hold-id")).toBeTruthy());
    fireEvent.click(screen.getByTestId("retry-btn"));
    await waitFor(() => expect(screen.getByTestId("real-phase")).toBeTruthy());
    expect(screen.getByTestId("real-verdict-chip").textContent).toBe("HELD");
    expect(screen.getByTestId("retry-btn")).toBeTruthy();   // still held: the box stays, no retry loop ran by itself
    expect(calls.filter((c) => c.path === "/api/real/hold/retry").length).toBe(1);
    fireEvent.click(screen.getByTestId("retry-btn"));
    await waitFor(() => expect(screen.getByTestId("real-verdict-chip").textContent).toBe("MATCHES"));
    expect(screen.queryByTestId("real-hold")).toBeNull();
  });

  it("a malformed approval id disables Retry and says what an id looks like", () => {
    render(<RealResult result={holdResult()} onRetry={() => {}} />);
    fireEvent.change(screen.getByTestId("retry-id"), { target: { value: "bad id/with space" } });
    expect(screen.getByTestId("retry-btn").disabled).toBe(true);
    expect(document.getElementById("retry-hint").textContent).toMatch(/1 to 64 letters, digits/);
  });

  it("without a known approval header there is no retry from the page, and the reason is shown", () => {
    render(<RealResult result={holdResult({ hold: { ...holdResult().hold, retryHeader: null, canRetry: false } })} />);
    expect(screen.queryByTestId("retry-btn")).toBeNull();
    expect(screen.getByTestId("retry-unavailable").textContent).toMatch(/HOLD_RETRY_HEADER/);
    expect(screen.getByTestId("hold-header").textContent).toMatch(/named none/);
  });

  it("a rejected hold says it is not held again and does not offer a retry", () => {
    render(<RealResult result={result({ case: "hold", phase: "retry", verdict: "does_not_match", matches: false, rejected: true, summary: "Does NOT match what this case expects.", notes: ["A rejected hold is never re-held."], hold: undefined, tokens: [], issuerOrigin: null })} />);
    expect(screen.getByTestId("real-rejected").textContent).toMatch(/not held again/);
    expect(screen.getByTestId("real-phase").textContent).toMatch(/retry/);
    expect(screen.queryByTestId("retry-btn")).toBeNull();
  });
});

describe("long values", () => {
  it("renders a very long tool name, scope and reason as text without breaking the markup", () => {
    const long = "VeryLongName".repeat(30);
    render(<RealResult result={result({ tokens: [token({ scope: long, actSub: long })], steps: [step({ reason: long, tool: "CountTool" })] })} />);
    expect(screen.getByTestId("real-token-t1").textContent).toContain(long);
    expect(screen.getByTestId("real-frame-1").textContent).toContain(long);
  });

  it("renders hostile text as text (never HTML)", () => {
    render(<RealResult result={result({ summary: "<img src=x onerror=alert(1)>", notes: ["<script>alert(1)</script>"] })} />);
    expect(document.querySelector("img[src='x']")).toBeNull();
    expect(screen.getByTestId("real-summary").textContent).toBe("<img src=x onerror=alert(1)>");
  });
});
