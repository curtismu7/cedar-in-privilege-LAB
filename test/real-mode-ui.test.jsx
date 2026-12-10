import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import React from "react";
import App from "../web/src/App.jsx";
import { SCENARIOS, CASES, EVIDENCE, MOCK_NOTE } from "../server/src/scenarios.js";
import { GUIDE, IS_IS_NOT } from "../server/src/guide.js";
import { packList, storiesFor } from "../server/src/stories.js";
import { setJsonView } from "../web/src/components/JsonPane.jsx";

// The Mock / Real toggle, the case labels and the Real run panel through the whole page, against a fetch that behaves like the server: the mode is
// kept PER WORKSPACE (the X-Workspace-Id header the page sends), Real is refused with a reason when no case can run, and a switch during a real run
// answers 409 run_in_progress.

beforeAll(() => {
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  global.DOMMatrixReadOnly = class { constructor() {} };
  if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false;
  if (!HTMLElement.prototype.releasePointerCapture) HTMLElement.prototype.releasePointerCapture = () => {};
});
beforeEach(() => { setJsonView("raw"); try { sessionStorage.clear(); history.replaceState(null, "", location.pathname); } catch { /* none */ } });
afterEach(() => cleanup());

const catalog = () => ({
  pack: "airlines", packs: packList(), org: null, stories: storiesFor("airlines", null), door: "door-example", mockNote: MOCK_NOTE, cases: CASES,
  scenarios: SCENARIOS.map(({ policies, policyState, calls, ...s }) => ({ ...s, policyState: policyState || "Active", policyCount: policies.length, callCount: calls.length })),
  guide: GUIDE, isIsNot: IS_IS_NOT, evidence: EVIDENCE
});
const KINDS = { hold: "owner-completes", scope: "real", actsub: "real", block: "real" };
const WHY = { claims: "Simulated: a custom claim needs a PingFederate claim mapping that does not exist yet. Owner action: map the claim.", stepup: "Simulated: a human taps a phone.", user: "Simulated: needs a user token.", group: "Simulated: needs an array claim.", layered: "Simulated: waits on case 5's mapping." };
const j = (body, status = 200) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });

// A fake server: per-workspace mode, `available` decides whether any case can run, `busy` makes switches answer run_in_progress.
function fakeServer({ available = true, busy = false } = {}) {
  const modes = new Map();
  const calls = [];
  const cases = () => CASES.map((c) => {
    const real = KINDS[c.id] || "simulated";
    const can = real !== "simulated" && available;
    return { id: c.id, n: c.n, title: c.title, real, label: real, available: can, reason: real === "simulated" ? WHY[c.id] : can ? null : "Real needs a local .env this server can use (no .env file)." };
  });
  global.fetch = (path, opts) => {
    const method = (opts && opts.method) || "GET";
    const ws = (opts && opts.headers && opts.headers["X-Workspace-Id"]) || "default";
    calls.push({ path, method, ws, body: opts && opts.body });
    if (path.startsWith("/api/catalog")) return j(catalog());
    if (path === "/api/info") return j({ source: available && modes.get(ws) === "real" ? "real" : "mock", realAvailable: available, realReason: available ? "Real is owner-gated: with a valid local .env ..." : "Real needs a local .env this server can use (no .env file). The Docker standalone has none and stays Mock.", runInProgress: busy, realBusy: busy, cases: cases() });
    if (path === "/api/mode") {
      const want = JSON.parse(opts.body).source;
      if (busy) return j({ error: "run_in_progress", message: "a real run is in flight for this workspace: wait for it to finish" }, 409);
      if (want === "real" && !available) return j({ error: "real_unavailable", message: "Real needs a local .env" }, 409);
      modes.set(ws, want);
      return j({ source: want });
    }
    if (path === "/api/real/last") return j({ result: null, byCase: {} });
    if (path === "/api/reset") return j({ ok: true });
    return j({}, 404);
  };
  return { calls, modes };
}
const caseOptions = () => [...screen.getByTestId("case-select").options].map((o) => o.textContent);

describe("the Mock / Real toggle", () => {
  it("Real unavailable: the option is disabled, the reason is visible text linked to the toggle, Mock stays on and the modal says MOCK", async () => {
    fakeServer({ available: false });
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("mode-real").getAttribute("aria-disabled")).toBe("true"));
    expect(screen.getByTestId("real-reason").textContent).toMatch(/Real needs the owner's local \.env/);
    await waitFor(() => expect(screen.getByTestId("mode-mock").getAttribute("aria-describedby")).toBe("real-reason"));
    expect(screen.getByTestId("mode-mock").getAttribute("aria-pressed")).toBe("true");
    // App sets the mode in an effect one render after /api/info lands, and the toggle is already disabled by then: wait for the modal, do not read it at once.
    const modal = await screen.findByTestId("mode-modal");
    expect(modal.getAttribute("data-mode")).toBe("mock");
    expect(modal.textContent).toMatch(/Nothing leaves this machine/);
    expect(screen.queryByTestId("sim-banner")).toBeNull();
    expect(screen.queryByTestId("real-run")).toBeNull();
  });

  it("Real available: switching posts {source:'real'}, the modal becomes REAL, the hint says 'Real: calling a live door' and the panel for the shown case appears", async () => {
    const srv = fakeServer();
    render(<App />);
        await waitFor(() => expect(screen.getByTestId("mode-real").getAttribute("aria-disabled")).toBe("false"));
    expect(screen.queryByTestId("real-run")).toBeNull();
    fireEvent.click(screen.getByTestId("mode-real"));
    await waitFor(() => expect(screen.getByTestId("real-run")).toBeTruthy());
    expect(JSON.parse(srv.calls.find((c) => c.path === "/api/mode").body)).toEqual({ source: "real" });
    await waitFor(() => expect(screen.getByTestId("mode-modal").getAttribute("data-mode")).toBe("real"));
    expect(screen.getByTestId("mode-modal").textContent).toMatch(/not a Cedar engine/);
    expect(screen.getByTestId("mode-modal").textContent).toMatch(/hold case needs its own button \(one click mints a real hold/);
    expect(screen.queryByTestId("sim-banner")).toBeNull();
    expect(screen.getByTestId("real-on-hint").textContent).toMatch(/Real: use cases and the chat call your live door/);
    expect(screen.getByTestId("mode-real").getAttribute("aria-pressed")).toBe("true");
    // switching back
    fireEvent.click(screen.getByTestId("mode-mock"));
    await waitFor(() => expect(screen.queryByTestId("real-run")).toBeNull());
    await waitFor(() => expect(screen.getByTestId("mode-modal").getAttribute("data-mode")).toBe("mock"));
  });

  it("the mode is per workspace: the page sends its own X-Workspace-Id, and a second tab (a new id) still opens in Mock", async () => {
    const srv = fakeServer();
    const first = render(<App />);
    fireEvent.click(await screen.findByTestId("mode-real"));
    await waitFor(() => expect(screen.getByTestId("real-run")).toBeTruthy());
    const ws1 = srv.calls.find((c) => c.path === "/api/mode").ws;
    expect(ws1).toMatch(/^w-[0-9a-f]{16}$/);
    expect(srv.calls.filter((c) => c.path === "/api/info").every((c) => c.ws === ws1 || c.ws === "default")).toBe(true);
    first.unmount();
    // another tab: a fresh session id
    sessionStorage.setItem("cedar-in-privilege-workspace", "w-second-tab");   // a new tab has its own sessionStorage
    render(<App />);
    await screen.findByTestId("mode-seg");
    await waitFor(() => expect(screen.getByTestId("mode-real").getAttribute("aria-disabled")).toBe("false"));
    expect(screen.getByTestId("mode-mock").getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByTestId("real-run")).toBeNull();
    const ws2 = srv.calls.filter((c) => c.path === "/api/info").at(-1).ws;
    expect(ws2).not.toBe(ws1);
    expect(srv.modes.get(ws1)).toBe("real");
    expect(srv.modes.get(ws2)).toBeUndefined();
  });

  it("a mode switch during a real run answers 409 run_in_progress: the page says so, the mode stays and nothing reloads", async () => {
    const srv = fakeServer({ busy: true });
    render(<App />);
        await waitFor(() => expect(screen.getByTestId("mode-real").getAttribute("aria-disabled")).toBe("false"));
    const infoBefore = srv.calls.filter((c) => c.path === "/api/info").length;
    fireEvent.click(screen.getByTestId("mode-real"));
    await waitFor(() => expect(screen.getByTestId("mode-error").textContent).toMatch(/Mode stays Mock: a real run is in flight/));
    expect(screen.getByTestId("mode-mock").getAttribute("aria-pressed")).toBe("true");
    expect(srv.calls.filter((c) => c.path === "/api/info").length).toBe(infoBefore);
    fireEvent.click(within(screen.getByTestId("mode-error")).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("mode-error")).toBeNull();
  });

  it("Reset refused during a real run says so and keeps the page", async () => {
    const srv = fakeServer();
    render(<App />);
    await screen.findByTestId("mode-seg");
    await waitFor(() => expect(screen.getByTestId("case-select")).toBeTruthy());
    const orig = global.fetch;
    global.fetch = (path, opts) => (path === "/api/reset" ? j({ error: "run_in_progress", message: "a real run is in flight for this workspace" }, 409) : orig(path, opts));
    let startOver = false;
    const started = () => { startOver = true; };
    window.addEventListener("lab:top-menu-reset", started);
    fireEvent.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.getByTestId("mode-error").textContent).toMatch(/Reset did not happen: a real run is in flight/));
    expect(startOver).toBe(false);
    window.removeEventListener("lab:top-menu-reset", started);
    expect(srv.calls.length).toBeGreaterThan(0);
  });
});

describe("the case labels", () => {
  it("the Case list names each case Real, Real (owner completes) or Simulated, from /api/info", async () => {
    fakeServer();
    render(<App />);
    await waitFor(() => expect(caseOptions()[0]).toMatch(/Real \(owner completes\)$/));
    expect(caseOptions()).toEqual([
      "1. Hold for a human · Real (owner completes)", "2. Token-scope gate · Real", "3. Agent act.sub gate · Real", "4. Approver PingID step-up · Simulated",
      "5. Claims we protect · Simulated", "6. The user behind the token · Simulated", "7. A group in a list claim · Simulated", "8. Block a tool outright · Real", "9. Layered policies · Simulated"
    ]);
  });

  it("each case page carries its kind chip and a note; a simulated one gives its reason and says it stays on the mock engine", async () => {
    fakeServer();
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("case-kind-claims")).toBeTruthy());
    expect(screen.getByTestId("case-kind-hold").textContent).toBe("Real (owner completes)");
    expect(screen.getByTestId("case-kind-actsub").textContent).toBe("Real");
    expect(screen.getByTestId("case-kind-claims").textContent).toBe("Simulated");
    expect(screen.getByTestId("case-kind-note-claims").textContent).toMatch(/Runs on the mock engine only: while Mode is Real nothing is sent for it\. Simulated: a custom claim needs a PingFederate claim mapping/);
    expect(screen.getByTestId("case-kind-note-actsub").textContent).toMatch(/Switch Mode to Real to run it\. Until then every run of this case is the mock/);
    expect(screen.getByTestId("case-kind-note-hold").textContent).toMatch(/you approve it on your phone or in the console, never on this page/);
  });

  it("W2: a case with a real counterpart relabels its old 'simulated here' chip 'mock run: simulated' (no contradiction beside Real); simulated-kind cases and the measured chip keep their text", async () => {
    fakeServer();
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("case-kind-claims")).toBeTruthy());
    expect(screen.getByTestId("case-kind-scope").textContent).toBe("Real");
    expect(screen.getByTestId("case-basis-scope").textContent).toBe("mock run: simulated");
    expect(screen.getByTestId("case-kind-hold").textContent).toBe("Real (owner completes)");
    expect(screen.getByTestId("case-basis-hold").textContent).toBe("mock run: simulated");
    expect(screen.getByTestId("case-basis-claims").textContent).toBe("simulated here");
    expect(screen.getByTestId("case-basis-stepup").textContent).toBe("mock run: simulated; a real PingID enrolment and sign-in chain was recorded once on 2026-11-18 outside this lab and not re-run here; its composition with a real hold is not tested");
    expect(screen.getByTestId("case-basis-actsub").textContent).toBe("measured, 2026-11-16");
    fireEvent.click(await screen.findByTestId("mode-real"));
    await waitFor(() => expect(screen.getByTestId("real-run")).toBeTruthy());
    expect(screen.getByTestId("case-basis-scope").textContent).toBe("mock run: simulated");
  });

  it("with Real unavailable a real case says it cannot run now and names the missing .env", async () => {
    fakeServer({ available: false });
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("case-kind-note-scope")).toBeTruthy());
    expect(screen.getByTestId("case-kind-note-scope").textContent).toMatch(/Has a real counterpart, but it cannot run now: Real needs a local \.env/);
  });

  it("in Real mode a simulated case sends nothing and the panel says why, and the picked case follows the Case list", async () => {
    fakeServer();
    render(<App />);
    fireEvent.click(await screen.findByTestId("mode-real"));
    await waitFor(() => expect(screen.getByTestId("real-run")).toBeTruthy());
    expect(screen.getByTestId("real-run").getAttribute("data-kind")).toBe("owner-completes");   // case 1 is shown first
    fireEvent.change(screen.getByTestId("case-select"), { target: { value: "claims" } });
    await waitFor(() => expect(screen.getByTestId("real-run").getAttribute("data-kind")).toBe("simulated"));
    expect(screen.getByTestId("real-simulated-reason").textContent).toMatch(/nothing is sent for it while Mode is Real/);
    expect(screen.getByTestId("real-simulated-reason").textContent).toMatch(/Owner action: map the claim/);
    expect(screen.getByTestId("real-run").textContent).toMatch(/case 5, Claims we protect/);
    fireEvent.change(screen.getByTestId("case-select"), { target: { value: "actsub" } });
    await waitFor(() => expect(screen.getByTestId("real-kind").textContent).toBe("Real"));
    expect(screen.getByTestId("real-run-btn")).toBeTruthy();
  });
});
