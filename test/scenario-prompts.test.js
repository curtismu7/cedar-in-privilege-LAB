// The "possible prompts" each scenario offers (Agent run tab drop-down): every phrasing must plan that scenario's own tool calls, in order, so a
// phrasing never starts a different run. A prompt only picks tools; the policies, the token and the action belong to the scenario.
import test from "node:test";
import assert from "node:assert/strict";
import { SCENARIOS } from "../server/src/scenarios.js";
import { planPrompt } from "../server/src/agent.js";

const toolsOf = (calls) => [...new Set(calls.filter((c) => c.tool).map((c) => c.tool))];

test("every scenario offers three different possible prompts, the first is its suggested prompt", () => {
  for (const s of SCENARIOS) {
    assert.equal(s.prompts.length, 3, s.id);
    assert.equal(new Set(s.prompts).size, 3, s.id);
    assert.equal(s.prompts[0], s.prompt, s.id);
  }
});

test("every phrasing plans the scenario's own tools, in order, with the scenario's own action", () => {
  for (const s of SCENARIOS) {
    const first = s.calls.find((c) => c.tool);
    for (const p of s.prompts) {
      const plan = planPrompt(p, first.action);
      assert.deepEqual(plan.calls.map((c) => c.tool), toolsOf(s.calls), `${s.id}: ${p}`);
      assert.ok(plan.calls.every((c) => c.action === first.action), s.id);
    }
  }
});
