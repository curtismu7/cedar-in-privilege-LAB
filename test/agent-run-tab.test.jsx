// The Agent run tab (docs/specs/2026-11-28-agent-run-cedar.md): the standard's agent column and evidence column, fed by this lab's own server code.
// The page talks to the real server modules (runScenario / askAgent), so whatever the server answers, hops included, is what the page draws.
import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import React from "react";
import AgentRunTab, { outcomeOf, summaryOf } from "../web/src/AgentRunTab.jsx";
import { setJsonView } from "../web/src/components/JsonPane.jsx";
import { askAgent, runScenario } from "../server/src/index.js";
import { CASES, SCENARIOS } from "../server/src/scenarios.js";
import { CAN_DO } from "../server/src/agent.js";

beforeAll(() => {
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  global.DOMMatrixReadOnly = class { constructor() {} };
  setJsonView("raw");
});
afterEach(() => cleanup());

// The catalog's view of a scenario (policies and calls stripped), as the page gets it.
const view = (id) => {
  const { policies, policyState, calls, ...s } = SCENARIOS.find((x) => x.id === id);
  return { ...s, policyState: policyState || "Active", policyCount: policies.length, callCount: calls.length };
};
const j = (body, status = 200) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
const byId = (id) => SCENARIOS.find((s) => s.id === id);

function mockServer() {
  const sent = [];
  global.fetch = (path, opts) => {
    const body = JSON.parse(opts.body);
    sent.push({ path, ...body });
    if (path === "/api/run") return j(runScenario(byId(body.scenario), undefined, body.stepUp));
    if (path === "/api/agent/ask") return j(askAgent({ prompt: body.prompt, scenario: byId(body.scenario), approved: body.approved === true, stepUp: body.stepUp || null }));
    return j({}, 404);
  };
  return sent;
}
const typeAndSend = (text) => {
  fireEvent.change(screen.getByTestId("composer-input"), { target: { value: text } });
  fireEvent.click(screen.getByTestId("composer-send"));
};
const lastAnswer = () => screen.getAllByTestId("turn-answer-text").at(-1).textContent;
// The verdict banner (the vendored step detail also uses the test id "decision" for a hop's own decision).
const banner = () => document.querySelector("[data-testid=verdict-banner]");
const said = (re) => waitFor(() => expect(lastAnswer()).toMatch(re), { timeout: 8000 });
const drawn = () => waitFor(() => expect(screen.getByTestId("run-calls")).toBeTruthy(), { timeout: 8000 });

// The page as App wires it: the All prompts list sets the use case (onPick) and the tab asks its prompt.
function Wired({ start = null }) {
  const [active, setActive] = React.useState(start);
  return <AgentRunTab scenario={active} scenarios={SCENARIOS.map((s) => view(s.id))} cases={CASES} onPick={setActive} resetKey={0} />;
}
const pick = (id) => fireEvent.change(screen.getByTestId("wtt-select"), { target: { value: id } });

// Criterion 21, one handler for typed and picked text (AI-DEMO-Standalone docs/specs/2026-12-05-chat-consistency.md; owner 2026-12-05: ask, plus prompts).
describe("the Agent run tab: All prompts", () => {
  it("lists every use case's prompt, grouped by case", () => {
    mockServer();
    render(<Wired />);
    const options = [...screen.getByTestId("wtt-select").options].filter((o) => o.value);
    expect(options.map((o) => o.value)).toEqual(CASES.flatMap((c) => SCENARIOS.filter((s) => s.case === c.id).map((s) => s.id)));
    expect([...screen.getByTestId("wtt-select").querySelectorAll("optgroup")].map((g) => g.label)).toEqual(CASES.map((c) => c.title));
  });

  it("a pick with no use case chosen sets that use case and sends its prompt in one step (no scripted scenario run)", async () => {
    const sent = mockServer();
    render(<Wired />);
    pick("group-2-right");
    await waitFor(() => expect(sent).toEqual([{ path: "/api/agent/ask", prompt: byId("group-2-right").prompt, scenario: "group-2-right" }]));
    await drawn();
    expect(within(screen.getByTestId("turns")).getAllByText(byId("group-2-right").prompt).length).toBeGreaterThan(0);
  });

  it("a pick of a step-up use case asks (the approval card carries the step-up), with no step-up panel and no scripted run", async () => {
    const sent = mockServer();
    render(<Wired />);
    pick("stepup-1-approve");
    await waitFor(() => expect(sent).toEqual([{ path: "/api/agent/ask", prompt: byId("stepup-1-approve").prompt, scenario: "stepup-1-approve" }]));
    expect(screen.queryByTestId("stepup-panel")).toBeNull();
  });

  it("a pick of another use case while one is active moves to it and asks once, no scripted run of either", async () => {
    const sent = mockServer();
    render(<Wired start={view("scope-2-with")} />);
    await drawn();
    await waitFor(() => expect(screen.getByTestId("wtt-select").disabled).toBe(false), { timeout: 8000 });
    const before = sent.length;
    pick("group-1-wrong");
    await waitFor(() => expect(sent.length).toBe(before + 1));
    expect(sent.at(-1)).toEqual({ path: "/api/agent/ask", prompt: byId("group-1-wrong").prompt, scenario: "group-1-wrong" });
    expect([...screen.getByTestId("wtt-select").options].find((o) => o.value === "group-1-wrong").textContent).toContain(byId("group-1-wrong").prompt);
  });

  it("a pick of the use case already chosen sends its prompt again, without re-running the scenario", async () => {
    const sent = mockServer();
    render(<Wired start={view("scope-2-with")} />);
    await drawn();
    await waitFor(() => expect(screen.getByTestId("wtt-select").disabled).toBe(false), { timeout: 8000 });   // locked while the run draws
    const before = sent.length;
    pick("scope-2-with");
    await waitFor(() => expect(sent.length).toBe(before + 1));
    expect(sent.at(-1)).toEqual({ path: "/api/agent/ask", prompt: byId("scope-2-with").prompt, scenario: "scope-2-with" });
  });
});

describe("the Agent run tab: a scenario runs at once", () => {
  it("with no scenario picked: the starter shows, a typed prompt gets the agent's question naming use cases to try, and no request is made", () => {
    const sent = mockServer();
    render(<Wired />);
    expect(screen.getByTestId("starters")).toBeTruthy();
    expect(screen.getByTestId("evidence-count").textContent).toBe("nothing run yet");
    typeAndSend("search the index");
    expect(lastAnswer()).toMatch(/Which use case/);
    expect(lastAnswer()).toContain(`"${SCENARIOS[0].label}"`);
    expect(sent).toEqual([]);
  });

  it("a picked scenario runs its own calls; the evidence column draws every hop and the lab's panels show what the door answered", async () => {
    const sent = mockServer();
    render(<AgentRunTab scenario={view("actsub-2-gate")} resetKey={0} />);
    await drawn();
    expect(sent).toEqual([{ path: "/api/run", scenario: "actsub-2-gate" }]);
    expect(screen.getByTestId("verdict-0").textContent).toBe("ALLOWED");
    expect(screen.getByTestId("verdict-1").textContent).toBe("REFUSED");
    expect(screen.getByTestId("evidence-count").textContent).toMatch(/^(\d+) of \1 hops$/);
    expect(banner().textContent).toMatch(/REFUSED/);
    expect(screen.getByTestId("run-policies")).toBeTruthy();
    expect(screen.getByTestId("gateway-trace")).toBeTruthy();
    // The reply is the run's own summary, nothing written on this page.
    await waitFor(() => expect(lastAnswer()).toBe("CountTool ALLOWED, ListIndexTool REFUSED."));
  });

  it("every one of the 23 scenarios draws, and the hop count the page shows is the server's own", async () => {
    for (const s of SCENARIOS) {
      mockServer();
      const { unmount } = render(<AgentRunTab scenario={view(s.id)} resetKey={0} />);
      // A step-up scenario first asks the approver's factor; it runs once that is answered (its own test).
      if (s.stepUp) { await screen.findByTestId("stepup-panel"); unmount(); continue; }
      await drawn();
      const hops = runScenario(byId(s.id)).hops.length;
      expect(screen.getByTestId("evidence-count").textContent, s.id).toMatch(new RegExp(`of ${hops} hops$`));
      unmount();
    }
  }, 60000);

  it("the Story hook: a run announces cip:run-start, then cip:run-end (ok) once it is drawn; a failed request ends with ok:false", async () => {
    const seen = [];
    const rec = (e) => seen.push([e.type, e.detail ? e.detail.ok : null]);
    window.addEventListener("cip:run-start", rec); window.addEventListener("cip:run-end", rec);
    mockServer();
    const { rerender } = render(<AgentRunTab scenario={view("scope-1-without")} resetKey={0} />);
    await drawn();
    await waitFor(() => expect(seen.at(-1)).toEqual(["cip:run-end", true]));
    expect(seen).toEqual([["cip:run-start", null], ["cip:run-end", true]]);
    global.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
    rerender(<AgentRunTab scenario={view("scope-2-with")} resetKey={0} />);
    await screen.findByTestId("run-error");
    expect(seen.slice(2)).toEqual([["cip:run-start", null], ["cip:run-end", false]]);
    window.removeEventListener("cip:run-start", rec); window.removeEventListener("cip:run-end", rec);
  });

  it("an unreachable server shows the error with Retry; Retry repeats the same run; Reset clears the conversation and says so", async () => {
    global.fetch = () => Promise.reject(new TypeError("Failed to fetch"));
    const { rerender } = render(<AgentRunTab scenario={view("scope-2-with")} resetKey={0} />);
    expect((await screen.findByTestId("run-error")).textContent).toMatch(/not reachable/);
    const sent = mockServer();
    fireEvent.click(screen.getByText("Retry"));
    await drawn();
    expect(sent).toEqual([{ path: "/api/run", scenario: "scope-2-with" }]);
    let reset = 0;
    const onReset = () => { reset += 1; };
    window.addEventListener("cip:reset", onReset);
    rerender(<AgentRunTab scenario={view("scope-2-with")} resetKey={1} />);
    await waitFor(() => expect(screen.queryByTestId("run-calls")).toBeNull());
    expect(screen.queryAllByTestId("turn")).toHaveLength(0);
    expect(screen.getByTestId("evidence-count").textContent).toBe("nothing run yet");
    expect(reset).toBe(1);
    window.removeEventListener("cip:reset", onReset);
  });

  it("a step-up scenario waits for the approver's factor, then runs with it", async () => {
    const sent = mockServer();
    render(<AgentRunTab scenario={view("stepup-1-approve")} resetKey={0} />);
    await screen.findByTestId("stepup-panel");
    expect(sent).toEqual([]);
    fireEvent.click(screen.getByTestId("stepup-factor-otp"));
    fireEvent.change(screen.getByTestId("stepup-otp"), { target: { value: "123123" } });
    fireEvent.click(screen.getByTestId("stepup-run"));
    await drawn();
    expect(sent).toEqual([{ path: "/api/run", scenario: "stepup-1-approve", stepUp: { factor: "otp", otp: "123123" } }]);
    expect(screen.getByTestId("verdict-approval-1").textContent).toBe("APPROVED");
  });
});

describe("the Agent run tab: typing a prompt asks the scripted agent", () => {
  it("a typed prompt is sent with the picked scenario; the reply is the server's own words; the API calls include the token request", async () => {
    const sent = mockServer();
    render(<AgentRunTab scenario={view("actsub-2-gate")} resetKey={0} />);
    await drawn();
    typeAndSend("Count the entries, then list the index.");
    await waitFor(() => expect(sent.filter((s) => s.path === "/api/agent/ask")).toHaveLength(1));
    expect(sent.at(-1)).toEqual({ path: "/api/agent/ask", prompt: "Count the entries, then list the index.", scenario: "actsub-2-gate" });
    await waitFor(() => expect(lastAnswer()).toMatch(/act\.sub to be agent-b-example/));
    expect(screen.getByText(/asks the mock PingFederate for a token/)).toBeTruthy();
    expect(screen.getByText(/tools\/call CountTool/)).toBeTruthy();
    expect(screen.getByText(/tools\/call ListIndexTool/)).toBeTruthy();
  });

  it("a prompt with no tool word shows no API calls and what the agent can do", async () => {
    mockServer();
    render(<AgentRunTab scenario={view("actsub-2-gate")} resetKey={0} />);
    await drawn();
    typeAndSend("make me a sandwich");
    await screen.findByTestId("ask-no-calls");
    await waitFor(() => expect(lastAnswer()).toBe(CAN_DO));
  });

  it("the possible prompts: three phrasings of this use case as What to type chips (one sends); no fill-only list", async () => {
    const sent = mockServer();
    render(<AgentRunTab scenario={view("scope-1-without")} resetKey={0} />);
    await drawn();
    expect(screen.queryByTestId("prompt-suggestions")).toBeNull();
    expect(within(screen.getByTestId("wtt")).getAllByRole("button").map((b) => b.textContent)).toEqual(byId("scope-1-without").prompts);
    const chip = () => within(screen.getByTestId("wtt")).getAllByRole("button")[2];
    await waitFor(() => expect(chip().getAttribute("aria-disabled")).toBeNull(), { timeout: 8000 });   // chips are locked while the run draws
    fireEvent.click(chip());
    await waitFor(() => expect(sent.at(-1).path).toBe("/api/agent/ask"));
    expect(sent.at(-1).prompt).toBe(byId("scope-1-without").prompts[2]);
  });

  it("the prompt is rendered as text, never as markup; empty and over-long prompts cannot be sent", async () => {
    const sent = mockServer();
    render(<AgentRunTab scenario={view("scope-2-with")} resetKey={0} />);
    await drawn();
    expect(screen.getByTestId("composer-input").maxLength).toBe(280);
    const before = sent.length;
    typeAndSend("   ");
    expect(sent.length).toBe(before);
    typeAndSend("<img src=x onerror=alert(1)> search <script>x</script>");
    await waitFor(() => expect(sent.at(-1).path).toBe("/api/agent/ask"));
    const you = screen.getAllByTestId("turn").at(-1);
    expect(you.querySelector("img[src=x], script")).toBeNull(); // (the dancing Ping mark is an img of its own)
    expect(you.textContent).toContain("<img src=x onerror=alert(1)>");
  });
});

describe("the Agent run tab: a hold waits for a person", { timeout: 20000 }, () => {
  const holdAndAsk = async (id) => {
    const sent = mockServer();
    render(<AgentRunTab scenario={view(id)} resetKey={0} />);
    if (byId(id).stepUp) await screen.findByTestId("stepup-panel"); else await drawn();   // a step-up scenario waits for the approver's factor before it runs
    typeAndSend(byId(id).prompt);
    await screen.findByTestId("ask-approve", {}, { timeout: 8000 });
    return sent;
  };

  it("a held call stops the run (WAITING FOR APPROVAL) and offers Approve; approving resumes the same run and the retry is served", async () => {
    const sent = await holdAndAsk("hold-2-approve");
    expect(banner().textContent).toMatch(/WAITING FOR APPROVAL/);
    expect(screen.getAllByTestId("verdict-0").at(-1).textContent).toBe("HELD");
    fireEvent.click(screen.getByTestId("ask-approve-btn"));
    await waitFor(() => expect(screen.queryByTestId("ask-approve")).toBeNull());
    expect(sent.at(-1).approved).toBe(true);
    await waitFor(() => expect(banner().textContent).toMatch(/ALLOWED/));
    await said(/answered/);
    expect(screen.getByTestId("verdict-approval-1").textContent).toBe("APPROVED");
  });

  it("Approve sends the prompt the answer was for, never text typed since", async () => {
    const sent = await holdAndAsk("hold-2-approve");
    fireEvent.change(screen.getByTestId("composer-input"), { target: { value: "count the entries" } });
    fireEvent.click(screen.getByTestId("ask-approve-btn"));
    await waitFor(() => expect(sent.at(-1).approved).toBe(true));
    expect(sent.at(-1).prompt).toBe(byId("hold-2-approve").prompt);
  });

  it("a wrong one-time code leaves the approval card so the right code can be tried", async () => {
    const sent = await holdAndAsk("stepup-1-approve");
    fireEvent.click(screen.getByTestId("ask-factor-otp"));
    fireEvent.change(screen.getByTestId("ask-otp"), { target: { value: "111111" } });
    fireEvent.click(screen.getByTestId("ask-approve-btn"));
    await waitFor(() => expect(sent.filter((s) => s.approved)).toHaveLength(1));
    await screen.findByTestId("ask-approve", {}, { timeout: 8000 });
    fireEvent.change(screen.getByTestId("ask-otp"), { target: { value: "123123" } });
    fireEvent.click(screen.getByTestId("ask-approve-btn"));
    await waitFor(() => expect(screen.queryByTestId("ask-approve")).toBeNull());
    expect(sent.at(-1).stepUp).toEqual({ factor: "otp", otp: "123123" });
    await said(/answered/);
  });

  it("Retry after a failed Approve repeats the approval, not a plain run", async () => {
    const sent = [];
    let down = false;
    global.fetch = (path, opts) => {
      const body = JSON.parse(opts.body);
      sent.push({ path, ...body });
      if (down && body.approved) return Promise.reject(new TypeError("Failed to fetch"));
      if (path === "/api/run") return j(runScenario(byId(body.scenario)));
      return j(askAgent({ prompt: body.prompt, scenario: byId(body.scenario), approved: body.approved === true, stepUp: body.stepUp || null }));
    };
    render(<AgentRunTab scenario={view("hold-2-approve")} resetKey={0} />);
    await drawn();
    typeAndSend(byId("hold-2-approve").prompt);
    await screen.findByTestId("ask-approve", {}, { timeout: 8000 });
    down = true;
    fireEvent.click(screen.getByTestId("ask-approve-btn"));
    await screen.findByTestId("run-error");
    down = false;
    fireEvent.click(screen.getByText("Retry"));
    await waitFor(() => expect(screen.queryByTestId("ask-approve")).toBeNull());
    expect(sent.at(-1).approved).toBe(true);
    await said(/answered/);
  });
});

describe("outcomeOf and summaryOf read only what the run says", () => {
  it("refused is DENY, a hold still standing is HOLD, a failed step-up is HOLD, everything served is PERMIT", () => {
    expect(outcomeOf(runScenario(byId("scope-1-without")))).toBe("DENY");
    expect(outcomeOf(runScenario(byId("actsub-2-gate")))).toBe("DENY");
    expect(outcomeOf(runScenario(byId("hold-1-held")))).toBe("HOLD");
    expect(outcomeOf(runScenario(byId("stepup-2-refused"), undefined, { factor: "push" }))).toBe("HOLD");
    expect(outcomeOf(runScenario(byId("hold-2-approve")))).toBe("PERMIT");
    expect(outcomeOf(runScenario(byId("actsub-1-baseline")))).toBe("PERMIT");
    expect(outcomeOf(null)).toBe(null);   // nothing reached the door: not allowed, refused or held
    expect(outcomeOf({ calls: [] })).toBe(null);
    expect(summaryOf(runScenario(byId("hold-2-approve")))).toBe("SearchIndexTool HELD, approval recorded, SearchIndexTool ALLOWED");
  });
});

// Regressions found by the independent review of this change.
describe("the Agent run tab: review findings", () => {
  const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

  it("a step-up scenario picked AFTER an earlier run still shows its factor card (it was gated on there being no earlier run)", async () => {
    const sent = mockServer();
    const { rerender } = render(<AgentRunTab scenario={view("hold-1-held")} resetKey={0} />);
    await drawn();
    rerender(<AgentRunTab scenario={view("stepup-1-approve")} resetKey={0} />);
    await screen.findByTestId("stepup-panel");
    fireEvent.click(screen.getByTestId("stepup-run"));
    await waitFor(() => expect(sent.at(-1)).toEqual({ path: "/api/run", scenario: "stepup-1-approve", stepUp: { factor: "push" } }));
  });

  it("the step-up fields have names and ids of their own (the Tour's step-up panel is another form on the same document)", async () => {
    mockServer();
    render(<AgentRunTab scenario={view("stepup-1-approve")} resetKey={0} />);
    const panel = await screen.findByTestId("stepup-panel");
    for (const r of panel.querySelectorAll("input[type=radio]")) expect(r.name).toBe("ar-stepup-factor");
    fireEvent.click(screen.getByTestId("stepup-factor-otp"));
    expect(screen.getByTestId("stepup-otp").id).toBe("ar-stepup-otp");
  });

  it("a run superseded while its request is out does not leave its turn working for ever, and each start still gets one end", async () => {
    const seen = [];
    const rec = (e) => seen.push(e.type);
    window.addEventListener("cip:run-start", rec); window.addEventListener("cip:run-end", rec);
    const first = deferred();
    let n = 0;
    global.fetch = (path, opts) => {
      const body = JSON.parse(opts.body);
      n += 1;
      if (n === 1) return first.promise.then(() => j(runScenario(byId(body.scenario))));
      return j(runScenario(byId(body.scenario)));
    };
    const { rerender } = render(<AgentRunTab scenario={view("scope-1-without")} resetKey={0} />);
    rerender(<AgentRunTab scenario={view("scope-2-with")} resetKey={0} />);
    await drawn();
    first.resolve();
    await waitFor(() => expect(screen.getAllByTestId("turn-answer-text").map((t) => t.textContent)).toContain("Replaced by a newer run."));
    expect(screen.getByTestId("composer-send").textContent).toBe("Send");   // not "Running…"
    expect(seen.filter((t) => t === "cip:run-start").length).toBe(seen.filter((t) => t === "cip:run-end").length);
    window.removeEventListener("cip:run-start", rec); window.removeEventListener("cip:run-end", rec);
  });

  it("Reset while a request is out ends that run for the Story (no start is left without an end)", async () => {
    const seen = [];
    const rec = (e) => seen.push(e.type);
    window.addEventListener("cip:run-start", rec); window.addEventListener("cip:run-end", rec);
    const slow = deferred();
    global.fetch = (path, opts) => slow.promise.then(() => j(runScenario(byId(JSON.parse(opts.body).scenario))));
    const { rerender } = render(<AgentRunTab scenario={view("scope-1-without")} resetKey={0} />);
    rerender(<AgentRunTab scenario={view("scope-1-without")} resetKey={1} />);
    slow.resolve();
    await waitFor(() => expect(seen.filter((t) => t === "cip:run-end").length).toBe(1));
    expect(seen.filter((t) => t === "cip:run-start").length).toBe(1);
    expect(screen.queryAllByTestId("turn")).toHaveLength(0);
    window.removeEventListener("cip:run-start", rec); window.removeEventListener("cip:run-end", rec);
  });

  it("pressing the scenario that is already active runs it again", async () => {
    const sent = mockServer();
    const { rerender } = render(<AgentRunTab scenario={view("scope-2-with")} pressKey={1} resetKey={0} />);
    await drawn();
    rerender(<AgentRunTab scenario={view("scope-2-with")} pressKey={2} resetKey={0} />);
    await waitFor(() => expect(sent.filter((x) => x.path === "/api/run")).toHaveLength(2));
  });

  it("a held run is drawn to its last hop (the reveal waits on the LAST hold only), and a failed step-up shows the step-up and the retry", async () => {
    mockServer();
    const { unmount } = render(<AgentRunTab scenario={view("hold-1-held")} resetKey={0} />);
    await drawn();
    expect(screen.getByTestId("evidence-count").textContent).toBe("4 of 4 hops");
    unmount();
    const sent = mockServer();
    render(<AgentRunTab scenario={view("stepup-2-refused")} resetKey={0} />);
    fireEvent.click(await screen.findByTestId("stepup-run"));
    await drawn();
    expect(sent.at(-1).stepUp).toEqual({ factor: "push" });
    const hops = runScenario(byId("stepup-2-refused"), undefined, { factor: "push" }).hops.length;
    expect(screen.getByTestId("evidence-count").textContent).toBe(`${hops - 1} of ${hops} hops`);   // the receipt that never ran is the one hop not reached: it is listed as "not in this path"
    expect(screen.getByTestId("verdict-approval-1").textContent).toBe("STEP-UP FAILED");
  });

  it("a prompt that plans no tool shows no verdict (not ALLOWED), no token, and says no call reached the door", async () => {
    mockServer();
    render(<AgentRunTab scenario={view("actsub-2-gate")} resetKey={0} />);
    await drawn();
    typeAndSend("hello there");
    await screen.findByTestId("ask-no-calls");
    await waitFor(() => expect(lastAnswer()).toBe(CAN_DO));
    expect(banner()).toBeNull();
    expect(screen.getAllByTestId("turn").at(-1).textContent).not.toMatch(/PERMIT|ALLOWED/);
    expect(screen.getByTestId("no-token").textContent).toMatch(/no call, so no token was requested/);
    expect(screen.queryByTestId("mock-token")).toBeNull();
  });

  it("Retry of a failed Approve repeats that request exactly, not the factor or code typed since", async () => {
    const sent = [];
    let down = false;
    global.fetch = (path, opts) => {
      const body = JSON.parse(opts.body);
      sent.push({ path, ...body });
      if (down && body.approved) return Promise.reject(new TypeError("Failed to fetch"));
      if (path === "/api/run") return j(runScenario(byId(body.scenario), undefined, body.stepUp));
      return j(askAgent({ prompt: body.prompt, scenario: byId(body.scenario), approved: body.approved === true, stepUp: body.stepUp || null }));
    };
    render(<AgentRunTab scenario={view("stepup-1-approve")} resetKey={0} />);
    await screen.findByTestId("stepup-panel");
    typeAndSend(byId("stepup-1-approve").prompt);
    await screen.findByTestId("ask-approve", {}, { timeout: 8000 });
    fireEvent.click(screen.getByTestId("ask-factor-otp"));
    fireEvent.change(screen.getByTestId("ask-otp"), { target: { value: "123123" } });
    down = true;
    fireEvent.click(screen.getByTestId("ask-approve-btn"));
    await screen.findByTestId("run-error");
    const failed = sent.at(-1);
    fireEvent.change(screen.getByTestId("ask-otp"), { target: { value: "000000" } });   // edited after the failure
    down = false;
    fireEvent.click(screen.getByText("Retry"));
    await waitFor(() => expect(sent.length).toBe(failed ? sent.indexOf(failed) + 2 : 0));
    expect(sent.at(-1)).toEqual(failed);
  });

  it("the run's detail tabs move with the arrow keys and only the selected tab is in the Tab order", async () => {
    mockServer();
    render(<AgentRunTab scenario={view("scope-2-with")} resetKey={0} />);
    await drawn();
    const first = screen.getByTestId("rp-tab-door");
    expect(first.tabIndex).toBe(0);
    expect(screen.getByTestId("rp-tab-calls").tabIndex).toBe(-1);
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(screen.getByTestId("rp-tab-policies").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("rp-tab-policies").tabIndex).toBe(0);
    fireEvent.keyDown(screen.getByTestId("rp-tab-policies"), { key: "End" });
    expect(screen.getByTestId("rp-tab-token").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("run-token").hidden).toBe(false);
    expect(screen.getByTestId("run-calls").hidden).toBe(true);
  });
});
