// The "possible prompts" each scenario offers (Agent run tab drop-down): every phrasing must plan that scenario's own tool calls, in order, so a
// phrasing never starts a different run. A prompt only picks tools; the policies, the token and the action belong to the scenario.
import test from "node:test";
import assert from "node:assert/strict";
import { SCENARIOS, scenariosForPack } from "../server/src/scenarios.js";
import { PACKS, DEFAULT_PACK } from "../server/src/stories.js";
import { planPrompt } from "../server/src/agent.js";

const toolsOf = (calls) => [...new Set(calls.filter((c) => c.tool).map((c) => c.tool))];

const PACK_IDS = Object.keys(PACKS);

test("every scenario offers three different possible prompts, the first is its suggested prompt, in every pack", () => {
  for (const s of PACK_IDS.flatMap(scenariosForPack)) {
    assert.equal(s.prompts.length, 3, s.id);
    assert.equal(new Set(s.prompts).size, 3, s.id);
    assert.equal(s.prompts[0], s.prompt, s.id);
  }
});

test("every phrasing plans the scenario's own tools, in order, with the scenario's own action, in every pack", () => {
  for (const s of PACK_IDS.flatMap(scenariosForPack)) {
    const first = s.calls.find((c) => c.tool);
    for (const p of s.prompts) {
      const plan = planPrompt(p, first.action);
      assert.deepEqual(plan.calls.map((c) => c.tool), toolsOf(s.calls), `${s.id}: ${p}`);
      assert.ok(plan.calls.every((c) => c.action === first.action), s.id);
    }
  }
});

test("the default pack is the airline: every prompt is told in airline words, none says \"index\", \"open cases\" or \"overnight\"", () => {
  assert.equal(DEFAULT_PACK, "airlines");
  assert.deepEqual(SCENARIOS.map((s) => s.prompts), scenariosForPack("airlines").map((s) => s.prompts));
  for (const s of SCENARIOS) {
    for (const p of s.prompts) {
      assert.match(p, /passenger bookings|passengers on cancelled flights/, `${s.id}: ${p}`);
      assert.doesNotMatch(p, /\bindex\b|open cases|overnight|entries/i, `${s.id}: ${p}`);
    }
  }
});

test("the other packs tell the prompts in their own words (no airline words leak into banking, healthcare or retail)", () => {
  for (const id of PACK_IDS.filter((x) => x !== "airlines")) {
    for (const s of scenariosForPack(id)) {
      for (const p of s.prompts) {
        assert.match(p, new RegExp(`${PACKS[id].cast.record}|${PACKS[id].cast.find}`), `${id} ${s.id}: ${p}`);
        assert.doesNotMatch(p, /passenger|flight|booking/i, `${id} ${s.id}: ${p}`);
      }
    }
  }
});
