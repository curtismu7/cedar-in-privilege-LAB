// The read-only Console data adapter, from the same run records as Details. It never starts a run or changes a vendored component.
import { describe, it, expect, afterEach } from "vitest";
import { runScenario, askAgent } from "../server/src/index.js";
import { SCENARIOS, CASES } from "../server/src/scenarios.js";
import { runRealCase } from "../server/src/realCases.js";
import { startRealStub, STUB, STUB_BASIC } from "./helpers/real-stub.js";
import { consoleDataOf, consolePromptsOf, consolePromptScenarioOf } from "../web/src/consoleData.js";

const scenario = (id) => SCENARIOS.find((s) => s.id === id);
const realEnv = (stub) => ({
  PF_ISSUER: stub.origin,
  PF_CLIENT_ID: STUB.clientId,
  PF_CLIENT_SECRET: STUB.clientSecret,
  PF_SCOPE: STUB.scopeBase,
  DOOR_URL: stub.doorUrl,
  PF_SCOPE_ALT: STUB.scopeAlt,
  HOLD_DOOR_URL: stub.holdUrl,
  HOLD_AGENT_KEY: STUB.agentKey
});
const limits = { callMs: 5000, totalMs: 15000, bodyBytes: 256 * 1024 };
let stubs = [];
afterEach(async () => {
  for (const stub of stubs.splice(0)) await stub.close();
});
async function realRun(caseId, config = {}) {
  const stub = await startRealStub(config);
  stubs.push(stub);
  const run = await runRealCase({ caseId, env: realEnv(stub), limits });
  return { run, stub };
}

describe("Console prompts", () => {
  it("keeps all 69 existing suggested prompts verbatim, grouped under their existing case titles", () => {
    const data = consolePromptsOf(SCENARIOS, CASES);
    expect(data).toHaveLength(69);
    expect(new Set(data.map((p) => p.id)).size).toBe(69);
    expect(data.map((p) => p.category)).toEqual(SCENARIOS.flatMap((s) => s.prompts.map(() => CASES.find((c) => c.id === s.case).title)));
    for (const sc of SCENARIOS) sc.prompts.forEach((text, i) => {
      expect(data.find((p) => p.id === `${sc.id}-${i + 1}`)).toMatchObject({ text, case: sc.case, scenarioId: sc.id });
      expect(consolePromptScenarioOf(SCENARIOS, data, data.find((p) => p.id === `${sc.id}-${i + 1}`).id)).toBe(sc);
    });
  });

  it("selection is read-only, and missing, malformed or unknown selections start nothing", () => {
    const data = consolePromptsOf(SCENARIOS, CASES);
    const before = JSON.stringify(data);
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = () => { calls += 1; throw new Error("a projection must never fetch"); };
    try {
      expect(consolePromptScenarioOf(SCENARIOS, data, "unknown")).toBeNull();
      expect(consolePromptScenarioOf(SCENARIOS, data, null)).toBeNull();
      expect(consolePromptScenarioOf(SCENARIOS, data, {})).toBeNull();
      expect(consolePromptScenarioOf(null, data, "scope-1-without-1")).toBeNull();
      expect(consolePromptsOf(SCENARIOS.map((s) => ({ ...s, prompts: null })), CASES)).toEqual([]);
      expect(calls).toBe(0);
      expect(JSON.stringify(data)).toBe(before);
    } finally { globalThis.fetch = originalFetch; }
  });
});

describe("Mock run projection", () => {
  it("uses the exact hops, traceparent and raw mock token that Details already has", () => {
    const sc = scenario("scope-1-without");
    const answer = askAgent({ prompt: sc.prompt, scenario: sc });
    const run = answer.run;
    const data = consoleDataOf(run, answer.exchanges);
    expect(data.mode).toBe("mock");
    expect(data.hops).toBe(run.hops);
    expect(data.trace).toBe(answer.exchanges);
    expect(data.trace[0]).toMatchObject({ step: 1, title: "Agent asks the mock PingFederate for a token", status: 200 });
    expect(data.trace.at(-1)).toMatchObject({ step: 2, title: "Agent calls the door: tools/call SearchIndexTool (mcp:Invoke)", status: run.calls[0].trace.response.status });
    expect(data.trace.at(-1).trace).toBe(run.calls[0].trace);
    expect(data.traceparent).toBe(run.traceparent);
    expect(data.runKey).toBe(run.id);
    expect(run.id).not.toBe(consoleDataOf(runScenario(sc)).runKey);
    expect(data.tokens).toHaveLength(1);
    expect(data.tokens[0]).toMatchObject({ id: run.token.token, mock: true, raw: run.token.token, claims: run.token.claims });
    expect(data.empty).toBe(false);
    expect(data.tokensEmpty).toBeNull();
  });

  it("does not invent a token when the scripted agent makes no tool call", () => {
    const data = consoleDataOf(askAgent({ prompt: "hello there", scenario: scenario("scope-1-without") }).run);
    expect(data.hops.map((h) => h.kind)).toEqual(["prompt", "agent-reply"]);
    expect(data.tokens).toEqual([]);
    expect(data.tokensEmpty).toBe("The agent made no API call, so no token was requested.");
  });

  it("does not invent a token for a direct policy run with no calls", () => {
    const data = consoleDataOf(runScenario({ ...scenario("scope-1-without"), calls: [] }));
    expect(data.hops).toEqual([]);
    expect(data.tokens).toEqual([]);
    expect(data.tokensEmpty).toBe("The agent made no API call, so no token was requested.");
  });

  it("uses the exact Details exchange projection for a direct scenario run", () => {
    const run = runScenario(scenario("scope-1-without"));
    const data = consoleDataOf(run);
    expect(data.trace).toHaveLength(1);
    expect(data.trace[0]).toEqual({ step: 1, title: "Agent calls the door: tools/call SearchIndexTool (mcp:Invoke)", status: run.calls[0].trace.response.status, trace: run.calls[0].trace });
    expect(data.trace[0].trace).toBe(run.calls[0].trace);
    expect(data.trace[0]).not.toBe(run.hops[0]);
  });

  it("distinguishes a credential-free call from failed token issuance", () => {
    const data = consoleDataOf(runScenario({ ...scenario("scope-1-without"), token: "none" }));
    expect(data.tokens).toEqual([]);
    expect(data.tokensEmpty).toBe("This run was configured to send no token.");
    const failed = consoleDataOf(runScenario({ ...scenario("scope-1-without"), token: "forged" }));
    expect(failed.tokens[0]).toMatchObject({ mock: true, edited: true });
    const missing = consoleDataOf({ ...runScenario(scenario("scope-1-without")), token: undefined });
    expect(missing.tokens).toEqual([]);
    expect(missing.tokensEmpty).toBe("Token issuance failed or was not recorded.");
  });

  it("keeps a Mock refusal distinct from a Mock hold without manufacturing completion", () => {
    for (const [id, kind, verdict] of [["actsub-2-gate", "tool-refused", "deny"], ["hold-1-held", "tool-held", "held"]]) {
      const data = consoleDataOf(runScenario(scenario(id)));
      expect(data.hops.at(-1)).toMatchObject({ kind, verdict });
      expect(data.hops.some((h) => h.kind === "agent-reply")).toBe(false);
    }
  });

  it("has an honest empty projection and never substitutes an old run", () => {
    expect(consoleDataOf(null)).toMatchObject({ source: null, mode: null, runKey: null, hops: [], trace: [], tokens: [], traceparent: null });
    expect(consoleDataOf(null).tokensEmpty).toBe("No run yet. Run a use case and its recorded token state appears here.");
    expect(consoleDataOf({})).toMatchObject({ tokens: [], hops: [], tokensEmpty: "This run carries no tokens." });
  });

  it("keeps a terminal refusal's exact red bounds and skipped evidence", () => {
    const run = runScenario(scenario("actsub-2-gate"));
    const data = consoleDataOf(run);
    expect(data.hops).toBe(run.hops);
    expect(data.hops.at(-1)).toMatchObject({ kind: "tool-refused", verdict: "deny" });
    expect(run.hops.some((h) => h.verdict === "deny")).toBe(true);
  });
});

describe("Real run projection (every upstream is an in-process stub)", () => {
  it("preserves the Real hops, frames and only the redacted token summaries", async () => {
    const { run, stub } = await realRun("actsub");
    const data = consoleDataOf(run);
    expect(data.source).toBe("real");
    expect(data.runKey).toBe(run.runId);
    expect(data.hops).toBe(run.hops);
    expect(data.hops.length).toBeGreaterThan(3);
    expect(data.hops.every((h) => h.mock === false)).toBe(true);
    expect(data.trace).toEqual(run.steps.filter((s) => s.trace).map((s, i) => ({ step: i + 1, title: `Frame ${i + 1}: ${s.method} ${s.tool}`, status: s.trace.response?.status ?? null, trace: s.trace })));
    data.trace.forEach((exchange, i) => expect(exchange.trace).toBe(run.steps.filter((s) => s.trace)[i].trace));
    expect(data.tokens).toHaveLength(1);
    expect(data.tokens[0]).toMatchObject({ id: "t1", raw: null, claims: { scope: STUB.scopeBase, act: { sub: STUB.agent } }, mock: false });
    expect(JSON.stringify(data)).not.toContain(stub.issued[0]);
    expect(JSON.stringify(data)).not.toContain(STUB.clientSecret);
    expect(JSON.stringify(data)).not.toContain(STUB_BASIC);
  });

  it("keeps two ordered scope-case tokens and the observed refusal, with no fabricated bearer", async () => {
    const { run, stub } = await realRun("scope");
    const data = consoleDataOf(run);
    expect(data.tokens.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(data.tokens.map((t) => t.hopN)).toEqual([1, 5]);
    expect(data.tokens.every((t) => t.raw === null && t.mock === false)).toBe(true);
    expect(data.hops).toBe(run.hops);
    expect(data.hops.some((h) => h.kind === "tool-refused" && h.verdict === "deny")).toBe(true);
    expect(stub.issued).toHaveLength(2);
    for (const raw of stub.issued) expect(JSON.stringify(data)).not.toContain(raw);
  });

  it("describes an agent-key hold without inventing a PingFederate token", async () => {
    const { run, stub } = await realRun("hold");
    const data = consoleDataOf(run);
    expect(data.tokens).toEqual([]);
    expect(data.tokensEmpty).toBe("This run uses an agent key kept on the server. No PingFederate token was requested.");
    expect(data.hops).toBe(run.hops);
    expect(data.hops.at(-1)).toMatchObject({ kind: "tool-held", verdict: "held" });
    expect(JSON.stringify(data)).not.toContain(STUB.agentKey);
    expect(stub.instructions.size).toBe(1);
  });

  it("keeps failed token and malformed-response evidence as failures without a new token or completion", async () => {
    const failed = await realRun("scope", { deniedScopes: [STUB.scopeAlt.split(" ").at(-1)] });
    const failedData = consoleDataOf(failed.run);
    expect(failedData.hops).toBe(failed.run.hops);
    expect(failedData.tokens.find((t) => t.id === "t2").ok).toBe(false);
    expect(failedData.tokens.find((t) => t.id === "t2").raw).toBeNull();
    expect(failed.run.verdict).toBe("token_error");
    const malformed = await realRun("actsub", { malformedTools: ["ListIndexTool"] });
    expect(consoleDataOf(malformed.run).hops).toBe(malformed.run.hops);
    expect(malformed.run.hops.at(-1).kind).not.toBe("agent-reply");
  });

  it("preserves an HTTP 200 reply with no access token as failed issuance evidence", async () => {
    const { run, stub } = await realRun("actsub", { emptyTokenReply: true });
    expect(run.tokens[0]).toMatchObject({ status: 200, ok: false, error: "PingFederate did not issue a token (HTTP 200): no JSON reply" });
    expect(run.hops.find((h) => h.kind === "actor-token")).toMatchObject({ verdict: "error", response: { status: 200, body: { error: run.tokens[0].error } } });
    const data = consoleDataOf(run);
    expect(data.hops).toBe(run.hops);
    expect(data.tokens).toMatchObject([{ id: "t1", ok: false, raw: null, hopN: null, label: run.tokens[0].error }]);
    expect(data.empty).toBe(false);
    expect(stub.issued).toEqual([]);
  });

  it("does not fall back to the mock token or regenerate hops when the Real branch is absent", async () => {
    const { run } = await realRun("actsub");
    const before = consoleDataOf(run);
    expect(before.hops.length).toBeGreaterThan(0);
    const withoutReal = consoleDataOf({ ...run, hops: undefined });
    expect(withoutReal.source).toBe("real");
    expect(withoutReal.hops).toEqual([]);
    expect(withoutReal.trace).toEqual([]);
    expect(withoutReal.tokens).toEqual([]);
    expect(withoutReal.empty).toBe(true);
  });

  it("never matches equal-length bearer labels and never links a failed token to a successful hop", async () => {
    const { run, stub } = await realRun("scope");
    const same = { ...run, tokens: run.tokens.map((t) => ({ ...t, bearer: "[bearer redacted, 20 chars]" })), hops: run.hops.map((h) => h.kind === "actor-token" ? { ...h, response: { ...h.response, body: { ...h.response.body, bearer: "[bearer redacted, 20 chars]" } } } : h) };
    expect(new Set(same.tokens.map((t) => t.bearer)).size).toBe(1);
    const data = consoleDataOf(same);
    expect(data.tokens.map((t) => t.hopN)).toEqual([1, 5]);
    const failed = await realRun("scope", { deniedScopes: [STUB.scopeAlt.split(" ").at(-1)] });
    const failedData = consoleDataOf(failed.run);
    expect(failedData.tokens[0].hopN).toBe(1);
    expect(failedData.tokens[1]).toMatchObject({ id: "t2", ok: false, hopN: null, raw: null });
  });
});

describe("Malformed input is empty evidence, not a partial or throwing projection", () => {
  it("drops malformed prompt entries without reading their data or executing anything", () => {
    const malformed = [null, { id: "broken", scenarioId: "scope-1-without", case: "scope", text: "text" }];
    expect(consolePromptScenarioOf([{ ...scenario("scope-1-without"), prompts: undefined }], malformed, "broken")).toBeNull();
    expect(consolePromptScenarioOf(SCENARIOS, malformed, "broken")).toBeNull();
    const long = "a very long prompt ".repeat(100);
    const promptData = consolePromptsOf([{ ...scenario("scope-1-without"), prompts: [long] }], [{ id: "scope", title: "A category ".repeat(100) }]);
    expect(promptData[0].text).toBe(long);
    expect(consolePromptScenarioOf([{ ...scenario("scope-1-without"), prompts: [long] }], promptData, "scope-1-without-1")).toMatchObject({ id: "scope-1-without", prompts: [long] });
  });

  it("returns empty Mock evidence for malformed hops, calls, tokens and exchanges", () => {
    for (const run of [{ calls: {}, hops: [null], token: { token: "mock" } }, { calls: {}, hops: [], token: {} }, { calls: {}, hops: [], token: {} }, { calls: {}, hops: [{ kind: "actor-token", verdict: "ok", n: 1 }], token: { token: "mock", claims: {} } }, { hops: [{ kind: "actor-token", verdict: "ok", n: 1 }], calls: {}, token: { token: "mock", claims: {} } }]) {
      expect(() => consoleDataOf(run)).not.toThrow();
      expect(consoleDataOf(run)).toMatchObject({ source: "mock", hops: [], trace: [], tokens: [], tokensEmpty: "This run carries no tokens.", empty: true });
    }
    const run = runScenario(scenario("scope-1-without"));
    expect(consoleDataOf(run, [null]).trace).toEqual([]);
    expect(consoleDataOf(run, {}).trace[0].trace).toBe(run.calls[0].trace);
  });

  it("returns empty Real evidence for malformed hops, tokens and steps without throwing", () => {
    const valid = {
      source: "real", runId: "r1",
      tokens: [{ id: "t1", ok: true, bearer: "[bearer redacted, 20 chars]", scopes: [] }, { id: "t2", ok: true, bearer: "[bearer redacted, 30 chars]", scopes: [] }],
      hops: [
        { n: 1, kind: "actor-token", verdict: "ok", response: { status: 200, body: { bearer: "[bearer redacted, 20 chars]" } } },
        { n: 2, kind: "actor-token", verdict: "ok", response: { status: 200, body: { bearer: "[bearer redacted, 30 chars]" } } }
      ],
      steps: [{ index: 0, method: "tools/list", tool: "tools/list", http: 200, trace: { source: "real", request: {}, response: { status: 200 }, decisions: [] } }]
    };
    expect(consoleDataOf(valid).tokens.map((t) => t.hopN)).toEqual([1, 2]);
    for (const change of [{ hops: [null] }, { tokens: {} }, { tokens: [null] }, { steps: {} }, { steps: [null] }]) {
      const broken = { ...valid, ...change };
      expect(() => consoleDataOf(broken)).not.toThrow();
      expect(consoleDataOf(broken)).toMatchObject({ source: "real", hops: [], trace: [], tokens: [], empty: true });
    }
    expect(consoleDataOf({ ...valid, hops: [{ n: 1, kind: "actor-token", response: { status: 200 } }] })).toMatchObject({ tokens: [], empty: true });
  });

  it("rejects unvalidated Real labels, nested traces and inconsistent token evidence wholesale", () => {
    const malformed = {
      source: "real", runId: "r1", hops: [], steps: [],
      tokens: [{ id: "t1", ok: true, bearer: "RAW_BEARER" }]
    };
    for (const run of [
      malformed,
      { ...malformed, tokens: [{ id: "t1", ok: false, error: "RAW_UPSTREAM_ERROR" }] },
      { ...malformed, steps: [{ index: 0, trace: "bad" }] },
      { ...malformed, hops: [{ n: 1, kind: "actor-token", response: "bad" }] },
      { ...malformed, tokens: [], hops: [{ n: 1, kind: "actor-token", verdict: "ok", response: { status: 200, body: { bearer: "[bearer redacted, 20 chars]" } } }] }
    ]) {
      const data = consoleDataOf(run);
      expect(data).toMatchObject({ source: "real", hops: [], trace: [], tokens: [], tokensEmpty: "No run yet. Run a use case and its recorded token state appears here.", empty: true });
      expect(JSON.stringify(data)).not.toMatch(/RAW_BEARER|RAW_UPSTREAM_ERROR|"bad"/);
    }
  });
});
