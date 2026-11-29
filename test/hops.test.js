// hopsOf: what the mock door really did, as demo-hop/1 hops (AGENT-RUN-ADOPTION-GUIDE section 6). Every hop must validate, the verdicts must match
// the run's own call verdicts, a hold becomes an obligation once a human approved, and no old field of /api/run or /api/agent/ask may change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runScenario, askAgent } from "../server/src/index.js";
import { SCENARIOS } from "../server/src/scenarios.js";
import { hopsOf, catalog } from "../server/src/hopsOf.js";
import { validateHop } from "../server/src/vendor/hopDetail.mjs";

const byId = (id) => SCENARIOS.find((s) => s.id === id);
const PUSH = { factor: "push" };
const stepUpFor = (sc) => (sc.stepUp && !sc.stepUpFails ? PUSH : undefined);
const runOf = (id) => runScenario(byId(id), undefined, stepUpFor(byId(id)));
const shape = (h) => ({ n: h.n, kind: h.kind, label: h.label });
// No shipped scenario sends no token (token: "none"), but the engine supports it: the same door setup as scope-1-without, with no token.
const NO_TOKEN = { ...byId("scope-1-without"), token: "none" };
const OF = { allowed: "ok", refused: "deny", held: "held" };

test("there are 23 scenarios and every hop of every one is valid demo-hop/1 in mock mode", () => {
  assert.equal(SCENARIOS.length, 23);
  for (const sc of SCENARIOS) {
    const run = runScenario(sc, undefined, stepUpFor(sc));
    assert.ok(run.hops.length >= 3, sc.id);
    run.hops.forEach((h, i) => {
      assert.equal(h.n, i + 1, `${sc.id}: hops are numbered 1..N`);
      assert.equal(h.mock, true, `${sc.id} hop ${h.n}`);
      assert.deepEqual(validateHop(h, catalog, { tokens: "raw" }), [], `${sc.id} hop ${h.n} (${h.kind})`);
      assert.ok(Object.hasOwn(catalog.kinds, h.kind), `${sc.id}: kind ${h.kind} is in the catalog`);
      if (h.verdict !== "skip") {
        assert.ok(h.request && h.response, `${sc.id} hop ${h.n}`);
        assert.ok("method" in h.request && "url" in h.request && "headers" in h.request && "body" in h.request, `${sc.id} hop ${h.n} request shape`);
        assert.ok("status" in h.response && "headers" in h.response && "body" in h.response, `${sc.id} hop ${h.n} response shape`);
        assert.match(h.traceparent, /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/, `${sc.id} hop ${h.n} traceparent`);
      }
    });
  }
});

test("skip hops come after every hop that ran, with an empty request and response and no traceparent", () => {
  for (const sc of SCENARIOS) {
    const run = runScenario(sc, undefined, stepUpFor(sc));
    const firstSkip = run.hops.findIndex((h) => h.verdict === "skip");
    if (firstSkip < 0) continue;
    assert.ok(run.hops.slice(firstSkip).every((h) => h.verdict === "skip"), `${sc.id}: a hop that ran sits after a skip`);
    for (const h of run.hops.slice(firstSkip)) {
      assert.deepEqual(h.request, {});
      assert.deepEqual(h.response, {});
      assert.equal(h.traceparent, undefined);
      assert.equal(h.fact, "not in this path");
      assert.ok(h.note);
    }
  }
});

test("the policy and tool hops of each call carry that call's verdict, for all 23 scenarios", () => {
  for (const sc of SCENARIOS) {
    const run = runScenario(sc, undefined, stepUpFor(sc));
    const toolHops = run.hops.filter((h) => ["tool-dispatched", "tool-refused", "tool-held"].includes(h.kind));
    const policyHops = run.hops.filter((h) => h.kind === "policy-check");
    const calls = run.calls.filter((c) => c.kind === "call");
    assert.equal(toolHops.length, calls.length, `${sc.id}: one tool hop per call`);
    assert.equal(policyHops.length, calls.length, `${sc.id}: one policy hop (or skip) per call`);
    // Only the LAST hold of a run is a hold the reveal waits on; an earlier hold needed an approval ("obligation") and the hops after it show what came of that.
    const lastHeldCall = calls.reduce((n, c, i) => (c.verdict === "held" ? i : n), -1);
    const approvedAfter = (c) => run.calls.some((a) => a.kind === "approval" && a.ok && a.index > c.index);
    calls.forEach((c, i) => {
      const want = c.verdict === "held" && (i !== lastHeldCall || approvedAfter(c)) ? "obligation" : OF[c.verdict];
      assert.equal(toolHops[i].verdict, want, `${sc.id} call ${c.index} tool hop`);
      assert.equal(toolHops[i].kind, { allowed: "tool-dispatched", refused: "tool-refused", held: "tool-held" }[c.verdict]);
      const signedIn = c.hops[0].ok;
      const wantPolicy = signedIn ? (c.verdict === "held" ? "obligation" : want) : "skip";   // the policy hop comes before the tool hop, so it is never the last hold
      assert.equal(policyHops.find((h, j) => j === i).verdict, wantPolicy, `${sc.id} call ${c.index} policy hop`);
    });
  }
});

test("a held run ends on its hold; the hold stays 'held' with no approval after it", () => {
  const run = runOf("hold-1-held");
  assert.deepEqual(run.hops.map((h) => [h.kind, h.verdict]), [
    ["actor-token", "ok"], ["gateway-check", "ok"], ["policy-check", "obligation"], ["tool-held", "held"]
  ]);
  assert.equal(run.hops.at(-1).verdict, "held");
  // a failed step-up never recorded: the hold stands, the step-up is a deny hop and the receipt a skip
  const failed = runOf("stepup-2-refused");
  assert.deepEqual(failed.hops.map((h) => [h.kind, h.verdict]), [
    ["actor-token", "ok"], ["gateway-check", "ok"], ["policy-check", "obligation"], ["tool-held", "obligation"],
    ["step-up", "deny"], ["gateway-check", "ok"], ["policy-check", "obligation"], ["tool-held", "held"], ["hitl-receipt", "skip"]
  ]);
});

test("hold, approve, retry: the earlier hold becomes an obligation, then the approval and the retry are ok", () => {
  const run = runOf("hold-2-approve");
  assert.deepEqual(run.hops.map((h) => [h.kind, h.verdict]), [
    ["actor-token", "ok"], ["gateway-check", "ok"], ["policy-check", "obligation"], ["tool-held", "obligation"],
    ["hitl-receipt", "ok"], ["gateway-check", "ok"], ["policy-check", "ok"], ["tool-dispatched", "ok"]
  ]);
  assert.equal(run.hops[2].fact, "needs approval");
  const step = runOf("stepup-1-approve");
  assert.deepEqual(step.hops.map((h) => [h.kind, h.verdict]).slice(2, 7), [
    ["policy-check", "obligation"], ["tool-held", "obligation"], ["step-up", "ok"], ["hitl-receipt", "ok"], ["gateway-check", "ok"]
  ]);
});

test("Ask: the approved run keeps every hop before the first hold identical to the unapproved run", () => {
  const sc = byId("hold-1-held");
  const prompt = "Overnight, search the index for open cases and summarise them.";
  const first = askAgent({ prompt, scenario: sc });
  const second = askAgent({ prompt, scenario: sc, approved: true });
  assert.equal(first.awaitingApproval, true);
  assert.equal(second.awaitingApproval, false);
  const firstHold = first.run.hops.findIndex((h) => h.verdict === "held");
  assert.ok(firstHold > 0);
  assert.deepEqual(second.run.hops.slice(0, firstHold).map(shape), first.run.hops.slice(0, firstHold).map(shape));
  assert.deepEqual(first.run.hops.map((h) => [h.kind, h.verdict]), [
    ["prompt", "ok"], ["actor-token", "ok"], ["gateway-check", "ok"], ["policy-check", "obligation"], ["tool-held", "held"]
  ]);
  assert.equal(first.run.hops.at(-1).verdict, "held", "a held run does not reply");
  assert.deepEqual(second.run.hops.map((h) => [h.kind, h.verdict]), [
    ["prompt", "ok"], ["actor-token", "ok"], ["gateway-check", "ok"], ["policy-check", "obligation"], ["tool-held", "obligation"],
    ["hitl-receipt", "ok"], ["gateway-check", "ok"], ["policy-check", "ok"], ["tool-dispatched", "ok"], ["agent-reply", "ok"]
  ]);
  for (const h of [...first.run.hops, ...second.run.hops]) assert.deepEqual(validateHop(h, catalog, { tokens: "raw" }), [], `${h.n} ${h.kind}`);
  // the prompt hop shows the typed words; the reply hop is the transcript's own final agent turn
  assert.equal(second.run.hops[0].request.body.prompt, prompt);
  assert.equal(second.run.hops.at(-1).response.body.reply, second.transcript.at(-1).text);
});

test("Ask: an allowed run replies, a refusal ends the chain, a prompt with no tool words has no token request", () => {
  const ok = askAgent({ prompt: "Search the index for open cases.", scenario: byId("scope-2-with") });
  assert.deepEqual(ok.run.hops.map((h) => h.kind), ["prompt", "actor-token", "gateway-check", "policy-check", "tool-dispatched", "agent-reply"]);
  const no = askAgent({ prompt: "Search the index for open cases.", scenario: byId("scope-1-without") });
  assert.deepEqual(no.run.hops.map((h) => [h.kind, h.verdict]), [
    ["prompt", "ok"], ["actor-token", "ok"], ["gateway-check", "ok"], ["policy-check", "deny"], ["tool-refused", "deny"]
  ]);
  const none = askAgent({ prompt: "hello there", scenario: byId("scope-1-without") });
  assert.deepEqual(none.run.hops.map((h) => h.kind), ["prompt", "agent-reply"]);
  for (const a of [ok, no, none]) for (const h of a.run.hops) assert.deepEqual(validateHop(h, catalog, { tokens: "raw" }), [], `${h.n} ${h.kind}`);
});

test("forged token: the token request shows what the issuer signed, the gateway the edited token, and the policy check is skipped", () => {
  const run = runOf("claims-3-forged");
  assert.ok(run.issued && run.token.edited);
  const [tokenHop, gateway, tool, policy] = run.hops;
  assert.equal(tokenHop.kind, "actor-token");
  assert.equal(tokenHop.response.body.access_token, run.issued.token);
  assert.notEqual(tokenHop.response.body.access_token, run.token.token);
  assert.ok(!("clearance" in run.issued.claims));
  assert.equal(gateway.kind, "gateway-check");
  assert.equal(gateway.verdict, "deny");
  assert.equal(gateway.request.headers.authorization, `Bearer ${run.token.token}`);
  assert.equal(gateway.response.status, 401);
  assert.deepEqual(gateway.claimDiff.changed, ["clearance"]);
  assert.match(gateway.label, /rejected/);
  assert.equal(tool.kind, "tool-refused");
  assert.equal(policy.kind, "policy-check");
  assert.equal(policy.verdict, "skip");
  assert.match(policy.label, /not reached: an earlier check refused the call/);
  assert.equal(run.hops.at(-1), policy, "the skip hop is last");
});

test("no token: no token request, and a 401 deny at sign-in with the engine's reason", () => {
  const run = runScenario(NO_TOKEN);
  assert.ok(!run.hops.some((h) => h.kind === "actor-token"));
  const gateway = run.hops.find((h) => h.kind === "gateway-check");
  assert.equal(gateway.verdict, "deny");
  assert.equal(gateway.response.status, 401);
  assert.ok(!("authorization" in gateway.request.headers), "no Authorization header was sent");
  assert.match(gateway.label, /401 Bearer token required/);
  assert.equal(gateway.label, run.calls[0].hops[0].reason);
  assert.ok(run.hops.some((h) => h.kind === "policy-check" && h.verdict === "skip"));
});

test("old fields are unchanged: same keys, same verdicts, and calls[].hops and trace are untouched", () => {
  const RUN_KEYS = ["id", "at", "scenario", "case", "label", "door", "traceparent", "policies", "token", "calls"];
  const HTTP = { allowed: 200, held: 202 };
  for (const sc of SCENARIOS) {
    const run = runScenario(sc, undefined, stepUpFor(sc));
    const keys = Object.keys(run).filter((k) => k !== "hops");
    assert.deepEqual(keys, sc.token === "forged" ? [...RUN_KEYS.slice(0, 9), "issued", "calls"] : RUN_KEYS, sc.id);
    assert.deepEqual(run.calls.map((c) => c.verdict), sc.expect, `${sc.id}: verdicts as before`);
    for (const c of run.calls) {
      if (c.kind === "approval") {
        assert.deepEqual(Object.keys(c), ["index", "kind", "tool", "ok", "verdict", "http", "reason", "approvalId", "approver", "approvals", "hops", ...(c.stepUpFailed ? ["trace", "stepUpFailed"] : ["trace"])]);
        assert.deepEqual(c.hops, []);
        assert.equal(c.trace, null);
      } else {
        assert.deepEqual(Object.keys(c), ["index", "kind", "tool", "action", "http", "ok", "verdict", "reason", "approvals", "hops", "trace"]);
        if (HTTP[c.verdict]) assert.equal(c.http, HTTP[c.verdict], sc.id);
        for (const h of c.hops) assert.ok(["signin", "cedar", "done"].includes(h.stage));
        assert.ok(c.hops.every((h) => typeof h.traceparent === "string"));
      }
    }
  }
  // one pinned example from the engine's own words
  const gate = runOf("actsub-2-gate");
  assert.equal(gate.calls[1].http, 400);
  assert.match(gate.calls[1].reason, /^JSON-RPC -32600 action denied by policy: ListIndexTool requires act\.sub to be agent-b-example$/);
  assert.equal(runScenario(NO_TOKEN).calls[0].http, 401);
});

test("the old fields of /api/agent/ask are unchanged (run, plan, transcript, exchanges, awaitingApproval, stepUp)", () => {
  const a = askAgent({ prompt: "Search the index", scenario: byId("hold-1-held") });
  assert.deepEqual(Object.keys(a), ["run", "plan", "transcript", "exchanges", "awaitingApproval", "stepUp"]);
  assert.deepEqual(Object.keys(a.run).filter((k) => k !== "hops"), ["id", "at", "scenario", "case", "label", "door", "traceparent", "policies", "token", "calls", "prompt"]);
  assert.deepEqual(a.exchanges.map((e) => e.step), [1, 2]);
  assert.equal(a.run.calls[0].verdict, "held");
});

test("no hop carries a client secret or a password-like key in what the engine sent or received", () => {
  const SECRET_KEY = /^(client_secret|clientsecret|client-secret|password|secret|api_key|apikey|x-api-key|private_key|code_verifier)$/i;
  const keysOf = (v, out = []) => {
    if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { out.push(k); keysOf(x, out); }
    return out;
  };
  const runs = SCENARIOS.map((sc) => runScenario(sc, undefined, stepUpFor(sc)));
  runs.push(askAgent({ prompt: "Overnight, search the index", scenario: byId("stepup-1-approve"), approved: true, stepUp: PUSH }).run);
  for (const run of runs) {
    for (const h of run.hops) {
      const engineText = JSON.stringify([h.label, h.note, h.request, h.response, h.kv, h.decision, h.stages, h.claimDiff]);
      assert.ok(!/client_secret/i.test(engineText), `${run.scenario} hop ${h.n} (${h.kind})`);
      assert.deepEqual(keysOf([h.request, h.response, h.decision, h.claimDiff]).filter((k) => SECRET_KEY.test(k)), [], `${run.scenario} hop ${h.n}`);
    }
  }
});

test("hopsOf works from the run alone, and real mode redacts the mock token", () => {
  const run = runOf("scope-2-with");
  const bare = hopsOf(run, { mode: "mock" });
  assert.deepEqual(bare.map(shape), run.hops.map(shape));
  const real = hopsOf(run, { mode: "real" });
  assert.ok(real.every((h) => h.mock === false));
  assert.ok(!JSON.stringify(real).includes(run.token.token), "no raw token in redacted mode");
  for (const h of real) assert.deepEqual(validateHop(h, catalog), [], `${h.n} ${h.kind}`);
});
