// Rule 2 (simulation honesty): the words the sibling lab's review refused must not come back in any text this lab ships, and every claim is
// labelled measured / console text / UNVERIFIED / simulated. What was measured is ONE honest statement (SHORT_HONEST below), the same everywhere:
// act.sub on a real tenant (2026-11-16, one agent, one run), scope once on the previous tenant (2026-10-27, not re-run), a real hold's 403 (2026-11-25 to 27).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { CASES, SCENARIOS, EVIDENCE, MOCK_NOTE } from "../server/src/scenarios.js";
import { GUIDE, IS_IS_NOT, LABELS } from "../server/src/guide.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");
// Code comments are not shown to anyone; only strings and prose are checked.
const shown = (p) => (/\.jsx?$/.test(p) ? read(p).replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !l.trim().startsWith("//")).join("\n") : read(p));
const FILES = [
  "README.md", "CLAUDE.md", "docs/talk-track.md", "docs/shelf-entry.json", "content-pack.json", "web/src/studio-data/cedar-in-privilege-flow.json",
  "server/src/scenarios.js", "server/src/guide.js", "server/src/index.js", "server/src/agent.js",
  ...readdirSync(join(root, "web/src")).filter((f) => /\.jsx?$/.test(f)).map((f) => `web/src/${f}`)
];

const BANNED = [
  [/\bverified\b/i, "'verified' (a product claim with no named check); write UNVERIFIED or name the source"],
  [/\bvalidated\b|validation was measured|the controller validated/i, "'validated' (no recorded observation)"],
  [/never matches/i, "'never matches' stated as fact; write 'believed never to match (UNVERIFIED)'"],
  [/never enforced/i, "'never enforced' as fact; write it as console documentation (not re-run) or inside the console's own description"],
  [/Cedar has no regex|Can it match a pattern\? No/i, "'Cedar has no regex' (Cedar has a like operator; only the act.sub template's rule is a .contains() test)"],
  [/different agent (was refused|refused)/i, "reads as if a second agent was refused (never measured)"],
  [/exact text the template generated|The Cedar that was validated/i, "the Cedar on the page is this lab's generated shape, not a capture"],
  [/\bWhat Privilege did\b|Real mode shows the actual gateway/, "the trace panel's default wording, wrong over a mock"],
  [/Press Run\b/, "there is no Run button"],
  [/only narrows|narrows only/i, "'only narrows' stated as fact; the page labels narrowing-only UNVERIFIED (F05)"],
  [/measured the hold|hold (was|is) measured|scope (was|is) measured|measured (hold|scope)/i, "a mock run of the hold or scope case is simulated; their dated one-off observations are stated only in the one honest statement"]
];

for (const file of FILES) {
  // CLAUDE.md names the banned words in order to forbid them.
  if (file === "CLAUDE.md") continue;
  test(`${file}: none of the refused wordings`, () => {
    const text = shown(file);
    for (const [re, why] of BANNED) {
      const m = text.match(re);
      assert.equal(m, null, `${file} says ${JSON.stringify(m && m[0])}: ${why}`.slice(0, 300));
    }
  });
}

test("every mention of the 7 seconds is framed as one observation, not a propagation time", () => {
  let seen = 0;
  for (const file of FILES.filter((f) => f !== "CLAUDE.md")) {
    const text = shown(file);
    for (const m of text.matchAll(/7 seconds/g)) {
      seen += 1;
      const around = text.slice(Math.max(0, m.index - 300), m.index + 300);
      assert.match(around, /one (run|observation)/i, `${file}: "7 seconds" without 'one run' / 'one observation'`);
      // The caveat itself must follow the number closely (F02): "not a propagation time", also as "not a measured or guaranteed ...".
      assert.match(text.slice(m.index, m.index + 220), /not a (?:measured or guaranteed |measured |guaranteed )?propagation time/i, `${file}: "7 seconds" without the 'not a propagation time' caveat`);
    }
  }
  assert.ok(seen >= 6, `expected the 7 seconds in the evidence card, guide, talk track, pack and README; saw ${seen}`);
});

test("every mention of the 4 minutes is documentation text, not a measured delay", () => {
  let seen = 0;
  for (const file of FILES.filter((f) => f !== "CLAUDE.md")) {
    const text = shown(file);
    for (const m of text.matchAll(/4 minutes/g)) {
      seen += 1;
      assert.match(text.slice(Math.max(0, m.index - 250), m.index + 250), /documentation|docs|console text/i, `${file}: "4 minutes" without its source`);
    }
  }
  assert.ok(seen >= 3, String(seen));
});

test("act as text, Candidate and RequiredClaims are never stated as fact: each mention carries a hedge", () => {
  const HEDGE = /believed|UNVERIFIED|simulated|not measured|not re-run|Expected|should|console documentation|console text|per the console/i;
  for (const file of ["README.md", "docs/talk-track.md", "content-pack.json", "web/src/studio-data/cedar-in-privilege-flow.json", "server/src/guide.js", "server/src/scenarios.js"]) {
    for (const line of read(file).split("\n")) {
      if (/RequiredClaims|act (emitted )?as (the )?text|Candidate/i.test(line) && /not enforced|never to match|same job|no sub|no act\.sub|never enforced/i.test(line)) {
        assert.match(line, HEDGE, `${file}: unhedged claim: ${line.slice(0, 140)}`);
      }
    }
  }
});

// "was not measured" is a hedge and is fine; "was measured", "measured on", "measured once", "measured:" and "matches the real run" are claims.
const AFFIRMS_MEASURED = /(?<!not )\b(?:was|is|were|are) measured\b|\bmeasured (?:on|once|in)\b|\bmeasured:|matches the real run/i;

test("the hold and scope cases are simulated end to end: basis, case source and scenario text never say measured", () => {
  for (const id of ["hold", "scope"]) {
    const c = CASES.find((x) => x.id === id);
    assert.equal(c.basis, "simulated");
    assert.match(c.source, /console text/);
    assert.match(c.source, /SIMULATED/);
    assert.match(c.source, /not re-run here/);
    assert.match(c.real, /full demo app/);
    assert.match(c.real, /Real mode \(owner-gated/);
    assert.match(c.real, /Mock runs stay simulated/);
    assert.doesNotMatch(JSON.stringify(c), AFFIRMS_MEASURED, `${id} case text`);
    for (const s of SCENARIOS.filter((x) => x.case === id)) {
      assert.equal(s.basis, "simulated", s.id);
      assert.doesNotMatch(JSON.stringify(s), AFFIRMS_MEASURED, s.id);
    }
  }
  const act = CASES.find((x) => x.id === "actsub");
  assert.match(act.source, /^measured: one real agent/);
  assert.match(act.source, /UNVERIFIED/);
});

// 2026-11-29: the old line said whether a PingFederate token's scope reaches context.token.scopes was not tested. It was: one run on the previous
// tenant, 2026-10-27 (the full demo app's notes, part I of the PingFederate token guide). The mock run of the case stays simulated.
test("the scope case states the one dated observation that a PingFederate token's scope reaches the policy, on the previous tenant, and that the mock stays simulated", () => {
  const c = CASES.find((x) => x.id === "scope");
  assert.match(c.source, /its scope does reach context\.token\.scopes: measured 2026-10-27 on a real door of the previous tenant \(one run\), not re-run here or on the current tenant/);
  assert.match(c.source, /SIMULATED in this lab/);
  assert.equal(c.basis, "simulated");
});

test("the hold's mock reply is HTTP 403 pending_approval and labelled simulated; the unattended action stays UNVERIFIED", () => {
  assert.match(SCENARIOS.find((s) => s.id === "hold-1-held").what, /how the real gateway tells an unattended call apart was not measured, UNVERIFIED/);
  const cedar = read("server/src/cedar.js");
  assert.match(cedar, /simulated reply: the status is the one a real hold answered with on another door, 403 pending_approval; the body is this lab's own shape, UNVERIFIED for this door/);
  assert.doesNotMatch(cedar, /HTTP 202|http: 202/, "the mock hold is not HTTP 202: a real hold answered 403");
  for (const f of ["README.md", "docs/talk-track.md", "video/captions.md"]) assert.doesNotMatch(read(f), /HTTP 202/, f);
});

test("every statement in the guide and the IS / IS NOT panel has a label, and the measured ones are the ones with a measured source", () => {
  const items = [...GUIDE.steps.flatMap((s) => s.notes), ...IS_IS_NOT.is, ...IS_IS_NOT.isNot];
  for (const i of items) assert.ok(LABELS.includes(i.label), i.text);
  assert.deepEqual(LABELS, ["measured", "console text", "UNVERIFIED"]);
  for (const i of items.filter((x) => x.label === "measured")) assert.match(i.text, /one (real agent|run|observation)|2026-11-16/, i.text);
  for (const i of items.filter((x) => x.label === "UNVERIFIED")) assert.doesNotMatch(i.text, /\bwas measured\b(?! was not| not)/, i.text);
});

test("the evidence card is the act.sub record, names the scope and hold observations as not on it, and lists the hold and scope cases as not measured here", () => {
  assert.match(EVIDENCE.setup, /This card is the act\.sub case's record \(case 3\)\. The scope case was seen once on the previous tenant \(2026-10-27, one run, not re-run on the current tenant\) and a real hold answered HTTP 403 pending_approval on another door \(2026-11-25 to 27, approve-and-retry once\); neither is shown on this card, and the mock runs of the hold and scope cases are simulated/);
  assert.ok(EVIDENCE.notMeasured.some((t) => /hold-for-a-human and token-scope cases of this lab: their MOCK runs here stay simulated/.test(t)));
  assert.ok(EVIDENCE.notMeasured.some((t) => /second real agent/.test(t)));
  assert.match(EVIDENCE.wire, /HTTP status of a real policy refusal was not tested/);
});

test("the shelf entry and the pack cards do not say a different agent was refused, and say what was measured", () => {
  const card = JSON.parse(read("content-pack.json")).cards.find((c) => c.id === "try-actsub");
  assert.match(card.description, /policy naming a different value refuses the same token/);
  assert.match(card.description, /second agent was not tested/);
  const shelf = JSON.parse(read("docs/shelf-entry.json"));
  assert.match(shelf.description, /one agent, one run/);
});

// The two lines of the mode modal, read from App.jsx's MODE_LINES (the file is JSX: it cannot be imported here).
const modeLine = (which) => {
  const m = shown("web/src/App.jsx").match(new RegExp(`MODE_LINES = \\{[\\s\\S]*?\\b${which}: "([^"]*)"`));
  assert.ok(m, `MODE_LINES.${which} not found in web/src/App.jsx`);
  return m[1];
};

test("the page says plainly the evaluator is not a Cedar engine and decides nothing real, in the mode modal, the help, the pack and the README", () => {
  for (const file of ["web/src/helpContent.js", "README.md", "server/src/scenarios.js", "content-pack.json"]) {
    assert.match(shown(file), /not a Cedar engine/, file);
  }
  assert.match(shown("server/src/scenarios.js"), /decides nothing real/);
  // In Mock the modal line itself says it, and that everything is simulated; in Real it still says it for the cases that stay simulated.
  const mock = modeLine("mock");
  assert.match(mock, /Everything on this page is simulated/);
  assert.match(mock, /a mock token and a mock door/);
  assert.match(mock, /not a Cedar engine/);
  assert.match(mock, /decides nothing real/);
});

test("the Real line of the mode modal says what the Real run panel calls (scope, act.sub, block, hold) and what stays simulated, never the old act.sub-only line, and carries no measured statement", () => {
  const real = modeLine("real");
  assert.match(real, /calls your live door for the scope, act\.sub and block cases \(read-only calls; your words are not sent\)/);
  assert.match(real, /hold case needs its own button \(one click mints a real hold and a real PingID push to the approver; this page never approves\)/);
  assert.match(real, /Step-up, claims, user, group and layered send nothing in Real/);
  assert.match(real, /not a Cedar engine/);
  assert.match(real, /decides nothing real/);
  assert.doesNotMatch(real, /Only the act\.sub probe is real|only when you press Run the real probe/i);
  assert.doesNotMatch(real, /Measured:/);
  assert.doesNotMatch(modeLine("mock"), /Measured:/);
  // No shipped text may say the old act.sub-only line.
  for (const f of ["web/src/App.jsx", "web/src/RealRunPanel.jsx", "web/src/helpContent.js", "docs/talk-track.md", "README.md", "video/captions.md"]) {
    assert.doesNotMatch(shown(f), /Only the act\.sub probe is real/i, f);
  }
});

test("Real is described as owner-gated with a .env, which cases are real, and which stay simulated, in plain text", () => {
  const idx = shown("server/src/index.js");
  assert.match(idx, /Real is owner-gated/);
  assert.match(idx, /The server never calls out without it/);
  assert.match(idx, /act\.sub, scope and block cases, and the first step of the hold case/);
  assert.match(idx, /the page never does/);
  assert.match(idx, /step-up, claims, user, group and layered cases stay simulated/);
  assert.match(shown("README.md"), /Real is owner-gated/);
  assert.match(shown("README.md"), /netguard hole scoped to exactly the hosts that `\.env` names for the case/);
  assert.match(shown("README.md"), /never a pass banner/);
  assert.match(shown("docs/talk-track.md"), /four cases: act\.sub, scope and block \(Real\), and the first step of the hold \(Real, owner completes/);
  assert.match(shown("docs/talk-track.md"), /one observation/);
});

// F05, tightened 2026-11-28: narrowing only, not a grant, not the RequiredClaims gate and not a regex engine were UNVERIFIED claims that no one
// could test (no tenant access), so they were removed everywhere the lab asserts what Cedar is. They may come back only with a measurement or a
// named source. A hedge (UNVERIFIED / "believed") is no longer enough to keep one in the pack, README, talk track or captions.
test("the removed, unverifiable Is / Is not claims are not said anywhere (pack, README, talk track, captions, guide)", () => {
  const CLAIM = /not a grant|not to be a grant|not the RequiredClaims|not a regex engine|narrowing only|a policy never grants|same job (as an act\.sub policy )?earlier/i;
  for (const file of ["content-pack.json", "README.md", "docs/talk-track.md", "video/captions.md", "server/src/guide.js", "server/src/scenarios.js"]) {
    for (const line of read(file).split("\n")) assert.doesNotMatch(line, CLAIM, `${file}: removed claim is back: ${line.slice(0, 140)}`);
  }
});

// F06: the real refusal message carried the policy's reason (the tool and the required act.sub value), not a policy name or id. Nothing
// labelled measured, and no diagram text, says the message "names the policy".
test("no measured statement and no diagram text says the refusal message names the policy", () => {
  const NAMES = /nam(?:es|ed|ing) the policy/i;
  for (const i of GUIDE.steps.flatMap((s) => s.notes).filter((n) => n.label === "measured")) assert.doesNotMatch(i.text, NAMES, i.text);
  const diagram = read("web/src/studio-data/cedar-in-privilege-flow.json");
  assert.doesNotMatch(diagram, NAMES);
  assert.match(diagram, /the message carries the policy's reason/);
  assert.match(GUIDE.steps[7].notes.find((n) => /-32600/.test(n.text)).text, /message carried the policy's reason \(the tool and the required act\.sub value; one real agent, one run\)/);
});

// 2026-11-29, the web side of Real: a verdict is "matches" or "does not match", never a pass banner; the real trace says its decisions are
// observed or inferred and never "checked"; the real bearer is a label, never drawn; and a simulated case is labelled with its reason.
test("the Real run panel never shows a pass banner or a bearer value, and the real trace says observed or inferred, never checked", () => {
  for (const f of ["web/src/RealRunPanel.jsx", "web/src/realKinds.js", "web/src/App.jsx", "web/src/LabTrace.jsx"]) {
    assert.doesNotMatch(shown(f), /\bPASS(ED)?\b|\bpassed\b|all checks|✓|✔/, `${f}: a pass banner`);
  }
  const lab = read("web/src/LabTrace.jsx");
  const real = lab.slice(lab.indexOf("REAL_TRACE_TITLE"), lab.indexOf("export const TRACE_HOT"));
  assert.match(real, /What the real door answered/);
  assert.match(real, /observed/);
  assert.match(real, /inferred/);
  assert.doesNotMatch(real, /\bchecked\b/i);
  assert.doesNotMatch(shown("web/src/RealRunPanel.jsx"), /tokenShown|result\.token\b|\.accessToken|\.access_token/, "the page must not read a bearer value");
});

test("Real mode says plainly which cases stay simulated and that the page never approves a hold", () => {
  const kinds = shown("web/src/realKinds.js");
  assert.match(kinds, /Real \(owner completes\)/);
  assert.match(kinds, /never on this page/);
  assert.match(shown("web/src/App.jsx"), /Real: use cases and the chat call your live door for the scope, act\.sub and block cases \(read-only\)/);
  assert.match(shown("web/src/App.jsx"), /this page never approves\)\. Step-up, claims, user, group and layered send nothing/);
  assert.match(shown("web/src/RealRunPanel.jsx"), /This page never approves/);
});

// W1 (2026-11-29): the page said "only the act.sub case has a measured result" while the scope case card said it was measured on 2026-10-27 on the
// previous tenant. ONE honest statement now stands on every surface: act.sub on a real tenant (2026-11-16, one agent, one run); scope once on the
// previous tenant (2026-10-27, one run, not re-run on the current tenant); a real hold's HTTP 403 pending_approval reply on another door (2026-11-25
// to 27, approve-and-retry seen once); everything else simulated or console text. No "only act.sub" wording may come back anywhere.
const SHORT_HONEST = "Measured: act.sub on a real tenant (2026-11-16, one agent, one run); scope once on the previous tenant (2026-10-27, one run, not re-run on the current tenant); a real hold's HTTP 403 pending_approval reply on another door (2026-11-25 to 27, approve-and-retry seen once); act.sub again and a blocked tool in this lab's Real mode (2026-12-05, one agent). Everything else is simulated or console text.";
const ONLY_ACTSUB = /only (?:the )?act\.sub|only case 3|only act\.sub|act\.sub only case|only one case has a (?:measured )?result|only the act\.sub case/i;

test("W1: the one honest statement of what was measured stands on every surface", () => {
  for (const f of ["docs/talk-track.md", "content-pack.json", "web/src/App.jsx", "web/src/helpContent.js", "web/src/ScenarioPicker.jsx", "server/src/scenarios.js", "web/src/diagram-data.js"]) {
    assert.ok(shown(f).replace(/\s+/g, " ").includes(SHORT_HONEST), `${f} lacks the one honest statement`);
  }
  assert.ok(shown("web/src/App.jsx").replace(/\s+/g, " ").split(SHORT_HONEST).length - 1 >= 2, "the Agent run intro and the Tour intro both say it");
  assert.match(read("README.md"), /\*\*act\.sub\*\*, on a real tenant on 2026-11-16, one real agent, two Active policies, one refusal, one run\. \*\*Scope\*\*, once on the previous tenant on 2026-10-27 .*not re-run on the current tenant.*\*\*Hold\*\*: a real hold answered HTTP 403 `pending_approval` on another door of our tenant on 2026-11-25 to 27, and approve-and-retry worked once/);
  assert.match(read("video/captions.md"), /Measured on a real tenant: act\.sub \(2026-11-16, one agent, one run\)\. Scope was seen once on the previous tenant \(2026-10-27, not re-run on the current tenant\) and a real hold answered HTTP 403 pending_approval on another door \(2026-11-25 to 27\)\. On 2026-12-05 this lab's Real mode saw act\.sub again and a blocked tool\. Everything else is simulated or console text\./);
  assert.match(shown("web/src/App.jsx"), /the scope \(previous tenant, 2026-10-27\) and hold \(another door, 2026-11-25 to 27\) observations are noted on their cases/);
  assert.match(shown("web/src/LabTrace.jsx"), /the scope \(previous tenant, 2026-10-27\) and hold \(another door, 2026-11-25 to 27\) observations are noted on their cases/);
  assert.match(read("docs/shelf-entry.json"), /act\.sub on a real tenant \(2026-11-16, one agent, one run\); scope once on the previous tenant \(2026-10-27\); a real hold's 403 on another door \(2026-11-25 to 27\)/);
  assert.match(read("CLAUDE.md"), /scope once on the previous tenant, 2026-10-27, one run, not re-run on the current tenant/);
});

test("W1: no 'only the act.sub case is measured' wording is left anywhere a viewer or an agent reads", () => {
  // The vendored studio JSON is excluded: its lede still holds the old sentence, which web/src/diagram-data.js ledeOf() replaces on the page (flowsim.test.jsx).
  const files = [...FILES.filter((f) => !f.includes("studio-data")), "video/captions.md", "docs/talk-track.md", "web/src/LabTrace.jsx", "web/src/RunResult.jsx", "web/src/Evidence.jsx", "server/src/stories.js"];
  for (const f of new Set(files)) {
    const m = shown(f).match(ONLY_ACTSUB);
    assert.equal(m, null, `${f} still says ${JSON.stringify(m && m[0])}`);
  }
});

test("W1: the scope and hold cases do not say the observation is untested (it was seen once), and say the mock run is simulated", () => {
  const UNTESTED = /scope reaches the policy was not tested|scope reaches the policy was not tested there|whether its scope reaches the policy was not tested/i;
  for (const f of ["README.md", "docs/talk-track.md", "content-pack.json", "video/captions.md", "server/src/scenarios.js", "server/src/guide.js"]) assert.doesNotMatch(read(f), UNTESTED, f);
  for (const f of ["README.md", "docs/talk-track.md", "video/captions.md"]) assert.match(read(f), /scope reaching the policy was seen once on the previous tenant|scope reaches the policy was seen once|scope reaching the policy was observed once|scope reaches the policy \(one run/i, f);
});

// L3 (2026-11-29): the Measured tab's not-measured list still said the hold and scope cases "are simulated here" although they now have Real
// counterparts, and the mock note called the step-up factor "measured", against the one honest statement. The Measured tab text is pinned here.
test("L3: the Measured tab says the hold and scope MOCK runs stay simulated, names their Real counterparts and dated observations, and never calls the step-up measured", () => {
  const line = EVIDENCE.notMeasured.find((t) => /hold-for-a-human and token-scope cases of this lab/.test(t));
  assert.ok(line, "the hold/scope line exists");
  assert.doesNotMatch(line, /are simulated here/);
  assert.match(line, /their MOCK runs here stay simulated/);
  assert.match(line, /Real counterpart/);
  assert.match(line, /scope once on the previous tenant \(2026-10-27, one run, not re-run on the current tenant\)/);
  assert.match(line, /a real hold's HTTP 403 pending_approval on another door \(2026-11-25 to 27, approve-and-retry seen once\)/);
  assert.match(line, /nothing on this card is about them/);
  assert.ok(MOCK_NOTE.includes(SHORT_HONEST), "the mock note carries the one honest statement");
  assert.doesNotMatch(MOCK_NOTE, /step-up factor itself is measured|factor itself is measured/);
  assert.match(MOCK_NOTE, /PingID step-up \(case 4\) is a mock gate/);
  assert.match(MOCK_NOTE, /simulated here/);
  assert.match(MOCK_NOTE, /not tested/);
  for (const t of EVIDENCE.notMeasured) assert.doesNotMatch(t, /\bare simulated here\b/, t);
});
