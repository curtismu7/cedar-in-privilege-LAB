// The Agent run tab (docs/specs/2026-11-28-agent-run-cedar.md): the standard's agent column and evidence column, fed by this lab's own server code.
// The page talks to the real server modules (runScenario / askAgent), so whatever the server answers, hops included, is what the page draws.
import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import React from "react";
import AgentRunTab, { outcomeOf, summaryOf } from "../web/src/AgentRunTab.jsx";
import { setJsonView } from "../web/src/components/JsonPane.jsx";
import { askAgent, runScenario } from "../server/src/index.js";
import { SCENARIOS } from "../server/src/scenarios.js";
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
const banner = () => document.querySelector(".decision.card");
const said = (re) => waitFor(() => expect(lastAnswer()).toMatch(re), { timeout: 8000 });
const drawn = () => waitFor(() => expect(screen.getByTestId("run-calls")).toBeTruthy(), { timeout: 8000 });

describe("the Agent run tab: a scenario runs at once", () => {
  it("with no scenario picked: the starter shows, a typed prompt gets an honest answer and no request is made", () => {
    const sent = mockServer();
    render(<AgentRunTab scenario={null} resetKey={0} />);
    expect(screen.getByTestId("starters")).toBeTruthy();
    expect(screen.getByTestId("evidence-count").textContent).toBe("nothing run yet");
    typeAndSend("search the index");
    expect(lastAnswer()).toMatch(/Pick a use case above first/);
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

  it("the possible prompts: three phrasings of this use case in the drop-down (picking one fills the box, it does not send) and as What to type chips (one sends)", async () => {
    const sent = mockServer();
    render(<AgentRunTab scenario={view("scope-1-without")} resetKey={0} />);
    await drawn();
    const list = screen.getByTestId("prompt-suggestions");
    expect([...list.options].filter((o) => o.value).map((o) => o.textContent)).toEqual(byId("scope-1-without").prompts);
    const before = sent.length;
    fireEvent.change(list, { target: { value: "s1" } });
    expect(screen.getByTestId("composer-input").value).toBe(byId("scope-1-without").prompts[1]);
    expect(sent.length).toBe(before);
    expect(within(screen.getByTestId("wtt")).getAllByRole("button").map((b) => b.textContent)).toEqual(byId("scope-1-without").prompts);
    fireEvent.click(within(screen.getByTestId("wtt")).getAllByRole("button")[2]);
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
    expect(outcomeOf(null)).toBe("PERMIT");
    expect(summaryOf(runScenario(byId("hold-2-approve")))).toBe("SearchIndexTool HELD, approval recorded, SearchIndexTool ALLOWED");
  });
});
