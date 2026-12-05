import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import App from "../web/src/App.jsx";
import { SCENARIOS, CASES, EVIDENCE, MOCK_NOTE } from "../server/src/scenarios.js";
import { GUIDE, IS_IS_NOT } from "../server/src/guide.js";
import { packList, storiesFor } from "../server/src/stories.js";

// The header broke twice over: without position: relative the View popover and the phone menu opened below the window, and the
// lab's own controls (and a paragraph about Real) in the bar made it 150 to 400px tall. jsdom measures no layout, so these pin the causes.
beforeAll(() => {
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  global.DOMMatrixReadOnly = class { constructor() {} };
});
beforeEach(() => {
  try { sessionStorage.setItem("cip-mode-seen-mock", "1"); } catch { /* none */ }
  const res = (body, status = 200) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(body) });
  global.fetch = (path) => {
    if (path === "/api/shelf") return res({ shelfUrl: null });
    if (path === "/api/info") return res({ source: "mock", realAvailable: false, realReason: "Real is owner-only" });
    if (path === "/api/catalog") return res({
      pack: "banking", packs: packList(), org: null, stories: storiesFor("banking", null),
      door: "door-example", mockNote: MOCK_NOTE, cases: CASES, guide: GUIDE, isIsNot: IS_IS_NOT, evidence: EVIDENCE,
      scenarios: SCENARIOS.map(({ policies, policyState, calls, ...s }) => ({ ...s, policyState: policyState || "Active", policyCount: policies.length, callCount: calls.length }))
    });
    return res({}, 404);
  };
});
afterEach(cleanup);

describe("header layout", () => {
  it("the shell bar is positioned, so the View popover and the phone menu hang from it", () => {
    const css = readFileSync(join(process.cwd(), "web", "app.css"), "utf8");
    expect(css).toMatch(/^\.shell-bar \{[^}]*position: relative;/m);
  });

  it("the header holds no lab controls: Speed, Demo/Story and the Real reason sit under it", async () => {
    render(<App />);
    const reason = await screen.findByTestId("real-reason");
    const header = document.querySelector("header.shell-bar");
    const row = screen.getByTestId("lab-controls");
    for (const el of [reason, screen.getByTestId("story-toggle"), document.getElementById("speed")]) {
      expect(header.contains(el)).toBe(false);
      expect(row.contains(el)).toBe(true);
    }
  });

  it("the phone menu lists the sections; picking one shows it and closes the menu", async () => {
    render(<App />);
    fireEvent.click(await screen.findByTestId("menu-button"));
    const sheet = within(screen.getByTestId("menu-sheet"));
    for (const name of ["Agent run", "Tour", "Set up", "Is / Is not", "Measured"]) expect(sheet.getByRole("link", { name })).toBeTruthy();
    fireEvent.click(sheet.getByRole("link", { name: "Is / Is not" }));
    await waitFor(() => expect(screen.queryByTestId("menu-sheet")).toBeNull());
    expect(document.getElementById("pane-is").hidden).toBe(false);
    expect(document.getElementById("pane-agent").hidden).toBe(true);
  });
});
