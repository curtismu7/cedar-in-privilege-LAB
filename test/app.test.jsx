import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import React from "react";
import App from "../web/src/App.jsx";
import ScenarioPicker from "../web/src/ScenarioPicker.jsx";
import Evidence from "../web/src/Evidence.jsx";
import { SetupGuide, IsIsNot } from "../web/src/Guide.jsx";
import { setJsonView } from "../web/src/components/JsonPane.jsx";
import { SCENARIOS, CASES, EVIDENCE, MOCK_NOTE } from "../server/src/scenarios.js";
import { GUIDE, IS_IS_NOT } from "../server/src/guide.js";
import { packList, storiesFor } from "../server/src/stories.js";
import { runScenario, askAgent } from "../server/src/index.js";
import { AIRLINE } from "../server/src/brand/airlineBrand.js";

beforeAll(() => {
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  global.DOMMatrixReadOnly = class { constructor() {} };
  if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false;
  if (!HTMLElement.prototype.releasePointerCapture) HTMLElement.prototype.releasePointerCapture = () => {};
});
beforeEach(() => { setJsonView("raw"); try { history.replaceState(null, "", location.pathname + location.search); } catch { /* no history in some hosts */ } });
afterEach(() => cleanup());

// The catalog and the runs come from the real server modules, so the page is tested against what the server really answers.
const catalog = (pack = "airlines") => ({
  pack,
  packs: packList(),
  org: null,
  stories: storiesFor(pack, null),
  door: "door-example",
  mockNote: MOCK_NOTE,
  cases: CASES,
  scenarios: SCENARIOS.map(({ policies, policyState, calls, ...s }) => ({ ...s, policyState: policyState || "Active", policyCount: policies.length, callCount: calls.length })),
  guide: GUIDE,
  isIsNot: IS_IS_NOT,
  evidence: EVIDENCE
});
const REAL_REASON = "Real is owner-gated: with a valid local .env the page runs read-only calls on the live door for the act.sub, scope and block cases, and the first step of the hold case (one call that mints a hold; the owner approves on their phone or in the console, the page never does). The server never calls out without it. The step-up, claims, user, group and layered cases stay simulated, each with the reason and the owner action that would unlock it.";
// What GET /api/info lists per case when Real is unavailable: the kind never changes, only whether it can run.
const KINDS = { hold: "owner-completes", scope: "real", actsub: "real", block: "real" };
const infoCases = (available = false) => CASES.map((c) => {
  const real = KINDS[c.id] || "simulated";
  return { id: c.id, n: c.n, title: c.title, real, label: real, available: real !== "simulated" && available, reason: real === "simulated" ? `Simulated: ${c.id} has no real counterpart yet. Owner action: example.` : available ? null : "Real needs a local .env this server can use (example)." };
});
const j = (body, status = 200) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

// `fail`: (path) => undefined | "reject" | { status, html: true }
function mockFetch({ fail = () => undefined, source = "mock" } = {}) {
  const calls = [];
  global.fetch = (path, opts) => {
    const method = (opts && opts.method) || "GET";
    calls.push({ path, method, body: opts && opts.body, headers: (opts && opts.headers) || {} });
    const f = fail(path, calls.filter((c) => c.path === path).length);
    if (f === "reject") return Promise.reject(new TypeError("Failed to fetch"));
    if (f && f.html) return Promise.resolve({ ok: false, status: f.status, json: () => Promise.reject(new SyntaxError("<html")) });
    if (path.startsWith("/api/catalog")) return j(catalog(new URL(path, "http://x").searchParams.get("pack") || "airlines"));
    if (path === "/api/info") return j({ source, realAvailable: source === "real", realReason: REAL_REASON, runInProgress: false, realBusy: false, cases: infoCases(source === "real") });
    if (path === "/api/run") return j(runScenario(SCENARIOS.find((s) => s.id === JSON.parse(opts.body).scenario)));
    if (path === "/api/agent/ask") {
      const b = JSON.parse(opts.body);
      return j(askAgent({ prompt: b.prompt, scenario: SCENARIOS.find((s) => s.id === b.scenario), approved: b.approved === true, stepUp: b.stepUp || null }));
    }
    if (path === "/api/reset") return j({ ok: true });
    if (path === "/api/mode") {
      const want = JSON.parse(opts.body).source;
      return want === "real" ? j({ error: "real_unavailable", message: REAL_REASON }, 409) : j({ source: "mock" });
    }
    return j({}, 404);
  };
  return calls;
}
// One case shows at a time: pick() shows the scenario's case first, as a person would from the Case list.
const pick = async (name) => {
  const btn = await screen.findByRole("button", { name, hidden: true });
  const host = btn.closest("[data-case]");
  if (host && host.hidden) fireEvent.change(screen.getByTestId("case-select"), { target: { value: host.getAttribute("data-case") } });
  fireEvent.click(btn);
};
// A run is drawn in the Agent run tab's evidence column: its lab panels (what the door answered, the policies, the trace) show once it has been drawn.
const ran = () => waitFor(() => expect(screen.getByTestId("run-calls")).toBeTruthy(), { timeout: 8000 });

describe("the page", () => {
  beforeEach(() => { try { sessionStorage.clear(); } catch { /* none */ } });

  it("opens on a modal that says MOCK, in one short line, and closes on Got it without coming back this session", async () => {
    mockFetch();
    sessionStorage.clear();
    const { unmount } = render(<App />);
    const modal = await screen.findByTestId("mode-modal");
    expect(modal.textContent).toMatch(/MOCK/);
    expect(modal.textContent).toMatch(/simulated/i);
    expect(modal.textContent).toMatch(/not a Cedar engine/);
    expect(document.querySelector(".banner")).toBeNull();
    expect(screen.queryByTestId("sim-banner")).toBeNull();
    expect(document.body.textContent).not.toMatch(/Simulation —/);
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    expect(screen.queryByTestId("mode-modal")).toBeNull();
    unmount();
    render(<App />);
    await screen.findByTestId("intro");
    expect(screen.queryByTestId("mode-modal")).toBeNull();
  });

  it("the modal says REAL, what the Real run panel calls (scope, act.sub, block, hold) and what stays simulated, when the lab runs in Real, and never the old act.sub-only line", async () => {
    mockFetch({ source: "real" });
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("mode-modal").dataset.mode).toBe("real"));
    const text = screen.getByTestId("mode-modal").textContent;
    expect(text).toMatch(/REAL/);
    expect(text).toMatch(/calls your live door for the scope, act\.sub and block cases \(read-only calls; your words are not sent\)/);
    expect(text).toMatch(/hold case needs its own button \(one click mints a real hold and a real PingID push to the approver; this page never approves\)/);
    expect(text).toMatch(/Step-up, claims, user, group and layered send nothing in Real/);
    expect(text).not.toMatch(/Only the act\.sub probe is real/i);
    expect(text).not.toMatch(/Measured:/);
    const hint = screen.getByTestId("real-on-hint").textContent;
    expect(hint).toMatch(/use cases and the chat call your live door for the scope, act\.sub and block cases \(read-only\)/);
    expect(hint).toMatch(/The hold case needs its own button \(a real PingID push; this page never approves\)/);
    expect(hint).toMatch(/layered send nothing/);
    expect(hint).not.toMatch(/Only the act\.sub probe is real/i);
  });

  it("the Mock modal is short (no measured statement); the page body carries the one honest measured statement and no banner remains", async () => {
    mockFetch();
    render(<App />);
    const modal = await screen.findByTestId("mode-modal");
    expect(modal.textContent).toMatch(/Nothing leaves this machine/);
    expect(modal.textContent).not.toMatch(/Measured:/);
    expect(modal.textContent).not.toMatch(/Only the act\.sub probe is real/i);
    fireEvent.click(screen.getByTestId("mode-modal-ok"));
    const intro = await screen.findByTestId("intro");
    expect(intro.textContent).toMatch(/Measured: act\.sub on a real tenant \(2026-11-16, one agent, one run\); scope once on the previous tenant \(2026-10-27, one run, not re-run on the current tenant\); a real hold's HTTP 403 pending_approval reply on another door \(2026-11-25 to 27/);
    expect(intro.textContent).toMatch(/Everything else is simulated or console text/);
    expect(document.querySelector(".banner")).toBeNull();
  });

  it("shows no modal until /api/info has answered, so a Real lab never flashes MOCK, and none when it fails", async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    mockFetch({ source: "real" });
    const inner = global.fetch;
    global.fetch = (path, opts) => (path === "/api/info" ? gate.then(() => inner(path, opts)) : inner(path, opts));
    // Every mode the dialog ever shows, so an intermediate MOCK commit before /api/info is applied cannot slip by.
    const seen = [];
    const watch = new MutationObserver(() => { const el = document.querySelector('[data-testid="mode-modal"]'); if (el) seen.push(el.dataset.mode); });
    watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-mode"] });
    render(<App />);
    await screen.findByTestId("intro");
    expect(screen.queryByTestId("mode-modal")).toBeNull();
    release();
    await waitFor(() => expect(screen.getByTestId("mode-modal").dataset.mode).toBe("real"));
    watch.disconnect();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen).not.toContain("mock");
    cleanup();
    mockFetch({ fail: (path) => (path === "/api/info" ? "reject" : undefined) });
    render(<App />);
    await screen.findByTestId("load-error");
    expect(screen.queryByTestId("mode-modal")).toBeNull();
  });

  it("renders the shared TopMenu in the header, with mode, theme, presenter and Reset", async () => {
    mockFetch();
    render(<App />);
    const menu = await screen.findByTestId("top-menu");
    expect(menu.closest("header.shell-bar")).not.toBeNull();
    for (const id of ["mode-seg", "view-menu", "presenter", "reset"]) expect(within(menu).getByTestId(id)).toBeTruthy();
  });

  it("the Real option is disabled with a visible reason that names the .env gate and the cases that stay simulated; Mock is the pressed value", async () => {
    mockFetch();
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("mode-real").getAttribute("aria-disabled")).toBe("true"));
    expect(screen.getByTestId("mode-real").title).toBe(REAL_REASON);
    expect(screen.getByTestId("mode-mock").getAttribute("aria-pressed")).toBe("true");
    const reason = screen.getByTestId("real-reason");
    expect(reason.textContent).toMatch(/Real needs the owner's local \.env/);
    expect(reason.textContent).toMatch(/read-only calls on a live door/);
    // The link to the reason is set in an effect after the render that disables the button, so wait for it rather than read it at once.
    await waitFor(() => expect(screen.getByTestId("mode-mock").getAttribute("aria-describedby")).toBe("real-reason"));
  });

  it("the toggle posts the mode: Real refused when unavailable (no post, nothing reloads) and the header stays Mock", async () => {
    const calls = mockFetch();
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("mode-real")).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId("tour-cases")).toBeTruthy());
    const catalogLoads = () => calls.filter((c) => c.path.startsWith("/api/catalog")).length;
    // Let the initial ?pack= refetch settle before taking the baseline.
    await new Promise((r) => setTimeout(r, 30));
    const before = catalogLoads();
    // Real is unavailable in this mock: the shared header refuses the click, so no POST goes out; clicking Mock when already Mock is a no-op by design.
    fireEvent.click(screen.getByTestId("mode-real"));
    fireEvent.click(screen.getByTestId("mode-mock"));
    await new Promise((r) => setTimeout(r, 30));
    expect(calls.some((c) => c.path === "/api/mode")).toBe(false);
    expect(catalogLoads()).toBe(before);
    expect(screen.getByTestId("mode-mock").getAttribute("aria-pressed")).toBe("true");
  });

  it("theme select sets and clears data-theme", async () => {
    mockFetch();
    render(<App />);
    fireEvent.click(await screen.findByTestId("view-menu"));
    const dark = await screen.findByTestId("view-theme-dark");
    fireEvent.click(dark);
    expect(document.documentElement.dataset.theme).toBe("dark");
    fireEvent.click(screen.getByTestId("view-theme-auto"));
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it("lists the cases in order, each with its scenarios, its source label and where its real counterpart runs", async () => {
    mockFetch();
    render(<App />);
    await screen.findByRole("button", { name: "Hold: no approval yet" });
    const names = (id) => within(screen.getByTestId(`scenarios-${id}`)).getAllByRole("button", { hidden: true }).map((b) => b.textContent);
    expect(names("hold")).toEqual(["Hold: no approval yet", "Hold, approve, retry"]);
    expect(names("scope")).toEqual(["Token without the scope", "Token with the scope"]);
    expect(names("actsub")).toEqual(["No policy: baseline", "Two policies, same token", "Candidate state"]);
    // /api/info names hold and scope as having a real counterpart, so their basis chip says the MOCK run is the simulated part (W2)
    expect(screen.getByTestId("case-basis-hold").textContent).toBe("mock run: simulated");
    expect(screen.getByTestId("case-basis-scope").textContent).toBe("mock run: simulated");
    expect(screen.getByTestId("case-basis-actsub").textContent).toBe("measured, 2026-11-16");
    expect(screen.getByTestId("case-source-hold").textContent).toMatch(/console text/);
    expect(screen.getByTestId("case-source-hold").textContent).toMatch(/SIMULATED/);
    expect(screen.getByTestId("case-source-scope").textContent).toMatch(/2026-10-27/);
    expect(screen.getByTestId("case-source-scope").textContent).toMatch(/SIMULATED/);
    expect(screen.getByTestId("case-source-actsub").textContent).toMatch(/measured: one real agent/);
    expect(screen.getByTestId("case-real-hold").textContent).toMatch(/Privilege AI Policies page of the full demo app/);
    expect(screen.getByTestId("case-real-scope").textContent).toMatch(/PingFederate Token Demo page of the full demo app/);
    expect(screen.getByTestId("case-real-actsub").textContent).toMatch(/owner-gated Real mode/);
  });

  it("each case tells its story in the picked vertical pack; changing the pack reloads the catalog with it and leaves the results alone", async () => {
    const calls = mockFetch();
    render(<App />);
    await screen.findByRole("button", { name: "Hold: no approval yet" });
    expect(screen.getByTestId("story-hold").textContent.startsWith(`${AIRLINE.name} runs a rebooking assistant.`)).toBe(true);
    expect(screen.getByTestId("pack-select").value).toBe("airlines");
    expect(within(screen.getByTestId("pack-select")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Airline", "Banking", "Healthcare", "Retail"]);
    fireEvent.change(screen.getByTestId("pack-select"), { target: { value: "healthcare" } });
    await waitFor(() => expect(screen.getByTestId("story-hold").textContent).toMatch(/^Example Health runs a scheduling assistant\./));
    expect(calls.some((c) => c.path === "/api/catalog?pack=healthcare")).toBe(true);
    expect(screen.getByTestId("pack-select").value).toBe("healthcare");
    expect(screen.getByTestId("story-actsub").textContent).toMatch(/measured runs on a real tenant/);
    expect(screen.queryByText(/\{\{cast/)).toBeNull();
  });

  it("case 1: a held call shows HELD with the approval id and the exact hold text, then the approval and the allowed retry", async () => {
    mockFetch();
    render(<App />);
    await pick("Hold: no approval yet");
    await ran();
    expect(screen.getByTestId("verdict-0").textContent).toBe("HELD");
    expect(screen.getByTestId("reason-0").textContent).toMatch(/^HTTP 403 held for a human: SearchIndexTool needs a human approval \(approval id approval-example-1, approver approver-example\) \(simulated reply/);
    expect(screen.getByTestId("cedar-cedar-hold-search").textContent).toContain('action == Action::"mcp:InvokeUnattended"');
    expect(screen.getByTestId("cedar-cedar-hold-search").textContent).toContain("unless { context has approval_count && context.approval_count >= 1 };");
    const panel = screen.getByTestId("gateway-trace");
    expect(panel).toHaveTextContent(/AI policy \(Cedar\), action mcp:InvokeUnattended/);
    expect(panel).not.toHaveTextContent(/all 2 decisions passed/);
    await pick("Hold, approve, retry");
    await waitFor(() => expect(screen.getByTestId("verdict-2").textContent).toBe("ALLOWED"), { timeout: 8000 });
    expect(screen.getByTestId("verdict-0").textContent).toBe("HELD");
    expect(screen.getByTestId("verdict-approval-1").textContent).toBe("APPROVED");
    expect(screen.getByTestId("reason-approval-1").textContent).toBe("a human approved approval-example-1 (simulated): approval_count is now 1");
  });

  it("case 2: the token without the scope is refused with the exact reason, the token with it is allowed, and the token's scopes are shown", async () => {
    mockFetch();
    render(<App />);
    await pick("Token without the scope");
    await ran();
    expect(screen.getByTestId("verdict-0").textContent).toBe("REFUSED");
    expect(screen.getByTestId("reason-0").textContent).toBe("JSON-RPC -32600 action denied by policy: SearchIndexTool requires the index:search-example scope");
    expect(screen.getByTestId("cedar-cedar-scope-search").textContent).toContain('unless { context has token && context.token.scopes.contains("index:search-example") };');
    expect(screen.getByTestId("token-claims")).toBeTruthy();
    // F09 (rule 4): a mock-issued token is labelled with a chip, not only by the sentence beside it.
    const label = screen.getByTestId("mock-token-label");
    expect(label.querySelector(".chip").textContent).toBe("mock-issued");
    expect(label.textContent).toMatch(/signs nothing real/);
    await pick("Token with the scope");
    await waitFor(() => expect(screen.getByTestId("verdict-0").textContent).toBe("ALLOWED"), { timeout: 8000 });
  });

  it("case 3: same token, CountTool allowed and ListIndexTool refused with the exact reason, and the trace panel is the mock's", async () => {
    mockFetch();
    render(<App />);
    await pick("Two policies, same token");
    await ran();
    expect(screen.getByTestId("verdict-0").textContent).toBe("ALLOWED");
    expect(screen.getByTestId("verdict-1").textContent).toBe("REFUSED");
    expect(screen.getByTestId("reason-1").textContent).toBe("JSON-RPC -32600 action denied by policy: ListIndexTool requires act.sub to be agent-b-example");
    expect(screen.getByTestId("cedar-cedar-list-act-sub").textContent).toBe(
      '@reason("ListIndexTool requires act.sub to be agent-b-example")\n' +
      'forbid (principal, action == Action::"mcp:Invoke", resource == Tool::"ListIndexTool")\n' +
      'when   { context.app == "door-example" }\n' +
      'unless { context.token.claims has "act.sub"\n' +
      '         && context.token.claims["act.sub"].contains("agent-b-example") };'
    );
    // (the Cedar panel is one tab of the run's detail, so its buttons are hidden until that tab is picked)
    expect(within(screen.getByTestId("policy-list")).getAllByRole("button", { name: "Copy", hidden: true })).toHaveLength(2);
    const panel = screen.getByTestId("gateway-trace");
    expect(panel).toHaveTextContent(/Agent calls the door: tools\/call CountTool \(mcp:Invoke\)/);
    expect(screen.getByTestId("gateway-trace-basis")).toHaveTextContent(/Simulated/);
    expect(screen.getByTestId("gateway-trace-basis")).toHaveTextContent(/the measured card further down is the act\.sub record from a real tenant \(2026-11-16\)/);
    expect(screen.getByTestId("policy-provenance").textContent).toMatch(/Hold: the shape of the live HITL policy copy/);
    expect(screen.getByTestId("policy-provenance").textContent).toMatch(/UNVERIFIED against the tenant/);
    await pick("Candidate state");
    await waitFor(() => expect(screen.getByTestId("verdict-1").textContent).toBe("ALLOWED"), { timeout: 8000 });
    expect(screen.getByTestId("scenario-about").textContent).toMatch(/simulated, not measured/);
  });

  it("the set-up guide shows the eight steps with labelled notes, and the IS / IS NOT panel shows both lists", async () => {
    mockFetch();
    render(<App />);
    fireEvent.click(within(await screen.findByRole("tablist", { name: "Sections" })).getByText("Set up"));
    const guide = await screen.findByTestId("setup-guide");
    expect(guide.id).toBe("setup");
    expect(within(guide).getAllByRole("listitem").filter((li) => li.dataset.testid?.startsWith("guide-step-"))).toHaveLength(8);
    expect(within(screen.getByTestId("guide-step-4")).getAllByTestId("label").map((n) => n.textContent)).toEqual(["console text", "UNVERIFIED"]);
    expect(within(screen.getByTestId("guide-step-8")).getAllByTestId("label").map((n) => n.textContent)).toEqual(["console text", "measured", "measured", "console text"]);
    expect(screen.getByTestId("guide-step-8").textContent).toMatch(/one observation, not a propagation time/);
    fireEvent.click(within(screen.getByRole("tablist", { name: "Sections" })).getByText("Is / Is not"));
    const panel = await screen.findByTestId("is-is-not");
    expect(panel.id).toBe("is");
    expect(within(screen.getByTestId("is-list")).getAllByRole("listitem", { hidden: true })).toHaveLength(5);
    expect(within(screen.getByTestId("is-not-list")).getAllByRole("listitem", { hidden: true })).toHaveLength(3);
    const labels = within(panel).getAllByTestId("label").map((n) => n.textContent);
    expect(new Set(labels)).toEqual(new Set(["console text", "measured"]));
    expect(labels.filter((l) => l === "measured")).toHaveLength(1);
  });

  it("the nav is a tab list: Agent run is first and the default, every old tab follows it, and only the picked tab's pane is on the page", async () => {
    mockFetch();
    render(<App />);
    const nav = within(await screen.findByRole("tablist", { name: "Sections" }));
    expect(nav.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Agent run", "Tour", "Set up", "Is / Is not", "Measured"]);
    expect(nav.getByRole("tab", { name: "Agent run" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("pane-agent").hidden).toBe(false);
    for (const id of ["flow", "setup", "is", "evidence"]) expect(screen.getByTestId(`pane-${id}`).hidden, id).toBe(true);
    // The Tour's diagram runs the active scenario itself, so it is mounted only while its tab is open.
    expect(screen.queryByTestId("flow-sim")).toBeNull();
    for (const [name, id] of [["Tour", "flow"], ["Set up", "setup"], ["Is / Is not", "is"], ["Measured", "evidence"]]) {
      fireEvent.click(nav.getByRole("tab", { name }));
      expect(nav.getByRole("tab", { name }).getAttribute("aria-selected"), name).toBe("true");
      expect(nav.getByRole("tab", { name: "Agent run" }).getAttribute("aria-selected")).toBe("false");
      expect(screen.getByTestId(`pane-${id}`).hidden, name).toBe(false);
      expect(screen.getByTestId("pane-agent").hidden, name).toBe(true);
    }
    fireEvent.click(nav.getByRole("tab", { name: "Tour" }));
    expect(screen.getByTestId("flow-sim")).toBeTruthy();
    fireEvent.click(nav.getByRole("tab", { name: "Agent run" }));
    expect(screen.queryByTestId("flow-sim")).toBeNull();
  });

  it("the page tabs follow the tab pattern: arrow keys move, only the selected tab is in the Tab order, every tab names its panel and every panel its tab", async () => {
    mockFetch();
    render(<App />);
    // The mode modal owns the keyboard while it is up (no key reaches the tabs behind it), so a person closes it first.
    fireEvent.click(await screen.findByTestId("mode-modal-ok"));
    const list = await screen.findByRole("tablist", { name: "Sections" });
    const tabs = within(list).getAllByRole("tab");
    expect(tabs.map((t) => t.tabIndex)).toEqual([0, -1, -1, -1, -1]);
    for (const t of tabs) {
      const panel = document.getElementById(t.getAttribute("aria-controls"));
      expect(panel, t.textContent).not.toBeNull();
      expect(panel.getAttribute("role")).toBe("tabpanel");
      expect(panel.getAttribute("aria-labelledby")).toBe(t.id);
    }
    fireEvent.keyDown(tabs[0], { key: "ArrowRight" });
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");
    expect(tabs.map((t) => t.tabIndex)).toEqual([-1, 0, -1, -1, -1]);
    fireEvent.keyDown(tabs[1], { key: "End" });
    expect(tabs[4].getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(tabs[4], { key: "ArrowRight" });
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
  });

  it("pressing the active scenario button again runs it again", async () => {
    const calls = mockFetch();
    render(<App />);
    await pick("No policy: baseline");
    await ran();
    const runs = () => calls.filter((c) => c.path === "/api/run").length;
    expect(runs()).toBe(1);
    fireEvent.click(await screen.findByRole("button", { name: "No policy: baseline" }));
    await waitFor(() => expect(runs()).toBe(2));
  });

  it("old links still land where they did: #flow opens the Tour, #setup, #is and #evidence their tabs, an empty hash opens Agent run", async () => {
    for (const [hash, name] of [["#flow", "Tour"], ["#setup", "Set up"], ["#is", "Is / Is not"], ["#evidence", "Measured"], ["", "Agent run"]]) {
      history.replaceState(null, "", location.pathname + hash);
      mockFetch();
      const { unmount } = render(<App />);
      const nav = within(await screen.findByRole("tablist", { name: "Sections" }));
      expect(nav.getByRole("tab", { name }).getAttribute("aria-selected"), hash).toBe("true");
      unmount();
    }
  });

  it("the Tour tab keeps the one-call diagram and its steps but not a second copy of the run's panels (those are on Agent run)", async () => {
    mockFetch();
    render(<App />);
    await pick("Two policies, same token");
    await ran();
    fireEvent.click(within(screen.getByRole("tablist", { name: "Sections" })).getByRole("tab", { name: "Tour" }));
    const flow = await screen.findByTestId("flow-sim");
    expect(within(flow).getByTestId("diagram-steps")).toBeTruthy();
    expect(within(flow).queryByTestId("run-result")).toBeNull();
    expect(within(flow).queryByTestId("gateway-trace")).toBeNull();
    await waitFor(() => expect(within(flow).getByTestId("tour-see-agent-run")).toBeTruthy(), { timeout: 8000 });
  });

  it("Agent run keeps its conversation while another tab is open", async () => {
    mockFetch();
    render(<App />);
    await pick("No policy: baseline");
    await ran();
    const nav = within(screen.getByRole("tablist", { name: "Sections" }));
    fireEvent.click(nav.getByRole("tab", { name: "Set up" }));
    fireEvent.click(nav.getByRole("tab", { name: "Agent run" }));
    expect(screen.getByTestId("run-calls")).toBeTruthy();
    expect(screen.getAllByTestId("turn").length).toBe(1);
  });

  it("Reset (the TopMenu button) clears the result and tells the server", async () => {
    const calls = mockFetch();
    render(<App />);
    await pick("No policy: baseline");
    await ran();
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.queryByTestId("run-calls")).toBeNull());
    expect(calls.some((c) => c.path === "/api/reset" && c.method === "POST")).toBe(true);
  });

  it("presenter mode shows the talk-track line and the mode modal stays on the page", async () => {
    mockFetch();
    render(<App />);
    fireEvent.click(await screen.findByTestId("presenter"));
    expect(screen.getByTestId("presenter-say").textContent).toMatch(/Start with case 1/);
    await pick("Two policies, same token");
    expect(screen.getByTestId("presenter-say").textContent).toMatch(/names a different value the call is refused/);
    expect(screen.getByTestId("mode-modal")).toBeTruthy();
  });

  it("the measured card is separate from the runs, labelled with its date, and says it covers act.sub only", async () => {
    mockFetch();
    render(<App />);
    await pick("Two policies, same token");
    await ran();
    const evidence = screen.getByTestId("evidence");
    expect(evidence.contains(screen.getByTestId("run-calls"))).toBe(false);
    expect(screen.getByTestId("agent-run-tab").contains(evidence)).toBe(false);
    expect(within(evidence).getByTestId("evidence-label").textContent).toBe("Measured on a real tenant 2026-11-16");
    expect(evidence.querySelector("h2").textContent).toMatch(/act\.sub case only/);
    expect(within(evidence).getByTestId("real-command").textContent).toBe("npm run real");
    expect(evidence.textContent).toMatch(/Real is owner-gated in this lab/);
    // F10: the sentence that separates measured from simulated.
    expect(within(evidence).getByText("This card is static text, not a run of the mock above.")).toBeTruthy();
  });

  it("an unreachable server is a named error with Retry, never a blank page or a throw", async () => {
    mockFetch({ fail: (path, n) => (path === "/api/catalog" && n === 1 ? "reject" : undefined) });
    render(<App />);
    const err = await screen.findByTestId("load-error");
    expect(err.textContent).toMatch(/the lab server is not reachable/);
    fireEvent.click(within(err).getByRole("button", { name: "Retry" }));
    await screen.findByRole("button", { name: "Hold: no approval yet" });
    expect(screen.queryByTestId("load-error")).toBeNull();
  });

  it("a run that fails is shown with the server's message (an HTML error page is not parsed) and Retry works", async () => {
    mockFetch({ fail: (path, n) => (path === "/api/run" && n === 1 ? { status: 502, html: true } : undefined) });
    render(<App />);
    await pick("No policy: baseline");
    const err = await screen.findByTestId("run-error", {}, { timeout: 8000 });
    expect(err.textContent).toMatch(/The run could not start: the request failed \(HTTP 502\)/);
    fireEvent.click(within(err).getByRole("button", { name: "Retry" }));
    await ran();
    expect(screen.queryByTestId("run-error")).toBeNull();
  });
});

describe("the workspace id (rule 13)", () => {
  const KEY = "cedar-in-privilege-workspace";
  const WS = /^w-[0-9a-f]{16}$/;
  const wsHeader = (c) => c.headers["X-Workspace-Id"];
  afterEach(() => { try { sessionStorage.clear(); } catch { /* none */ } });

  it("every request the page makes carries the per-browser id from sessionStorage, and the id is shown nowhere", async () => {
    sessionStorage.setItem(KEY, "w-seeded.id_1");
    const calls = mockFetch();
    render(<App />);
    await pick("No policy: baseline");
    await ran();
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(calls.some((c) => c.path === "/api/reset")).toBe(true));
    const paths = new Set(calls.map((c) => c.path.split("?")[0]));
    for (const p of ["/api/catalog", "/api/info", "/api/shelf", "/api/run", "/api/reset"]) expect(paths.has(p), p).toBe(true);
    for (const c of calls) expect(wsHeader(c), `${c.method} ${c.path}`).toBe("w-seeded.id_1");
    expect(document.body.textContent).not.toContain("w-seeded.id_1");
  });

  it("a first visit makes up a short id of safe characters, keeps it in sessionStorage, and keeps sending that one", async () => {
    sessionStorage.removeItem(KEY);
    const calls = mockFetch();
    render(<App />);
    await pick("No policy: baseline");
    await ran();
    const stored = sessionStorage.getItem(KEY);
    expect(stored).toMatch(WS);
    for (const c of calls) expect(wsHeader(c), `${c.method} ${c.path}`).toBe(stored);
  });

  it("when sessionStorage throws the page still sends one stable valid id and does not fail", async () => {
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    try {
      const calls = mockFetch();
      render(<App />);
      await pick("No policy: baseline");
      await ran();
      const ids = new Set(calls.map(wsHeader));
      expect(ids.size).toBe(1);
      expect([...ids][0]).toMatch(WS);
    } finally {
      get.mockRestore();
      set.mockRestore();
    }
  });
});

describe("Evidence", () => {
  it("shows the measured table, what was not measured and what is also true", () => {
    render(<Evidence evidence={EVIDENCE} />);
    const rows = within(screen.getByTestId("evidence-table")).getAllByRole("row");
    expect(rows).toHaveLength(4);
    expect(rows[2].textContent).toMatch(/refused: action denied by policy: ListIndexTool requires act\.sub to be agent-b-example/);
    expect(screen.getByTestId("not-measured").textContent).toMatch(/second real agent/);
    expect(screen.getByTestId("not-measured").textContent).toMatch(/TEXT "\{\}"/);
    expect(screen.getByTestId("not-measured").textContent).toMatch(/hold-for-a-human and token-scope cases of this lab: their MOCK runs here stay simulated/);
    expect(screen.getByTestId("also-true").textContent).toMatch(/not a pattern/);
    expect(screen.getByTestId("evidence-cedar").textContent).toBe(EVIDENCE.cedar);
  });

  it("renders the three measured rows cell by cell, and the not-a-propagation-time caveat beside the 7 seconds (F01, F02)", () => {
    render(<Evidence evidence={EVIDENCE} />);
    const cells = within(screen.getByTestId("evidence-table")).getAllByRole("row").slice(1).map((r) => [...r.querySelectorAll("td")].map((c) => c.textContent));
    expect(cells).toEqual([
      ["Baseline (no policy)", "allowed", "allowed"],
      [
        "Policy A on CountTool (act.sub = the token's own agent) and policy B on ListIndexTool (act.sub = a different agent), both Active",
        "allowed",
        "refused: action denied by policy: ListIndexTool requires act.sub to be agent-b-example (JSON-RPC -32600)"
      ],
      ["Both policies deleted", "allowed", "allowed"]
    ]);
    expect(screen.getByTestId("evidence-rows-note").textContent).toBe(EVIDENCE.rowsNote);
    expect(within(screen.getByTestId("evidence")).getByText(/about 7 seconds/).textContent).toMatch(/one observation, not a measured or guaranteed propagation time/);
    const items = within(screen.getByTestId("not-measured")).getAllByRole("listitem").map((li) => li.textContent);
    for (const re of [/second real agent/, /act emitted as the TEXT/, /no-token wording/, /Candidate policy not being enforced/, /exactly, by substring or by set membership/]) {
      expect(items.filter((t) => re.test(t))).toHaveLength(1);
    }
  });

  it("renders nothing without data", () => {
    const { container } = render(<Evidence evidence={null} />);
    expect(container.textContent).toBe("");
    expect(render(<SetupGuide guide={null} />).container.textContent).toBe("");
    expect(render(<IsIsNot panel={null} />).container.textContent).toBe("");
  });
});

describe("ScenarioPicker", () => {
  const scenarios = catalog().scenarios;
  const pickerFor = (active) => render(<ScenarioPicker cases={CASES} scenarios={scenarios} active={active} onSelect={() => {}} />);
  it("shows ONE case at a time from the Case list; the active scenario and the Story's cip:case event follow it", async () => {
    const { act } = await import("@testing-library/react");
    const visible = () => [...document.querySelectorAll("[data-case]")].filter((e) => !e.hidden).map((e) => e.getAttribute("data-case"));
    const { rerender } = render(<ScenarioPicker cases={CASES} scenarios={scenarios} active={null} onSelect={() => {}} />);
    expect(visible()).toEqual([CASES[0].id]);
    const select = screen.getByTestId("case-select");
    expect([...select.options].map((o) => o.textContent)).toEqual(CASES.map((c) => `${c.n}. ${c.title}`));   // no labels before /api/info has said which kind each case is
    fireEvent.change(select, { target: { value: "actsub" } });
    expect(visible()).toEqual(["actsub"]);
    expect(select.value).toBe("actsub");
    // The active scenario's details show only under its own case.
    expect(screen.queryByTestId("scenario-about")).toBeNull();
    // The other cases stay in the page (hidden), so a scenario button anywhere can still be pressed.
    expect(screen.getByTestId("scenario-hold-1-held")).toBeTruthy();
    // A scenario becoming active shows its case.
    rerender(<ScenarioPicker cases={CASES} scenarios={scenarios} active={scenarios.find((s) => s.id === "scope-1-without")} onSelect={() => {}} />);
    expect(visible()).toEqual(["scope"]);
    // The Story asks for a case.
    act(() => { window.dispatchEvent(new CustomEvent("cip:case", { detail: "hold" })); });
    expect(visible()).toEqual(["hold"]);
    expect(screen.getByTestId("case-select").value).toBe("hold");
  });

  it("marks the pressed scenario and says it is simulated, not measured, for a hold or scope scenario", () => {
    pickerFor(scenarios.find((s) => s.id === "hold-2-approve"));
    expect(screen.getByRole("button", { name: "Hold, approve, retry" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Hold: no approval yet" }).getAttribute("aria-pressed")).toBe("false");
    const about = screen.getByTestId("scenario-about");
    expect(about.textContent).toMatch(/simulated, not measured/);
    expect(about.textContent).toMatch(/Expected: held, approved, allowed/);
    expect(about.querySelector(".chip").className).toContain("basis-unmeasured");
  });

  it("only the act.sub steps that match the real run are marked as such", () => {
    pickerFor(scenarios.find((s) => s.id === "actsub-2-gate"));
    const chip = screen.getByTestId("scenario-about").querySelector(".chip");
    expect(chip.textContent).toBe("outcome matches the real run (2026-11-16)");
    expect(chip.className).toContain("basis-measured");
    expect(screen.getByTestId("scenario-about").textContent).toMatch(/Expected: allowed, refused/);
  });
});
