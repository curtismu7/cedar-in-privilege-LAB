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

  it("Escape closes the menu and puts focus back on its button", async () => {
    render(<App />);
    const button = await screen.findByTestId("menu-button");
    fireEvent.click(button);
    screen.getByTestId("menu-sheet");
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("menu-sheet")).toBeNull());
    expect(document.activeElement).toBe(button);
  });

  it("the Text size control sets the page's size and remembers it", async () => {
    render(<App />);
    fireEvent.click(await screen.findByTestId("view-menu"));
    fireEvent.click(screen.getByTestId("view-font-L"));
    await waitFor(() => expect(document.documentElement.style.getPropertyValue("--fs")).toBe("18px"));
    expect(localStorage.getItem("cip.font")).toBe("L");
    expect(readFileSync(join(process.cwd(), "web", "app.css"), "utf8")).toMatch(/^html \{ font-size: var\(--fs, 16px\); \}/m);
    fireEvent.click(screen.getByTestId("view-font-M"));
  });

  it("the selected tab is a neutral fill with a red underline, not a red fill", () => {
    const rule = readFileSync(join(process.cwd(), "web", "app.css"), "utf8").match(/^\.shell-nav a\[aria-current="page"\] \{[^}]*\}/m)[0];
    expect(rule).not.toMatch(/--accent-gradient|--accent\)/);
    expect(rule).toMatch(/inset 0 -3px 0 var\(--on-box-line\)/);
    expect(rule).toMatch(/font-weight: 700/);
  });

  // Heights and overlap need a real browser; these pin the rules whose absence caused them.
  it("the name cannot be squeezed under the tabs, and whatever leaves the row is behind a visible Menu button", () => {
    const css = readFileSync(join(process.cwd(), "web", "app.css"), "utf8");
    expect(css).toMatch(/\.shell-bar \.shell-brand \{ min-width: min-content; \}/);
    expect(css).toMatch(/\.top-menu__row > \.sheet__nav \{ display: none; \}/);
    const blocks = css.split(/^@container /m).slice(1).map((b) => b.slice(0, b.indexOf("\n}")));
    const hiding = blocks.filter((b) => /(data-testid="(version|reset|talk-track-toggle)"\]|> \.verify)/.test(b));
    expect(hiding.length).toBeGreaterThan(0);
    // a block either shows the Menu button itself, or is the phone block, where the shared sheet shows it
    for (const b of hiding) expect(/\.tbtn\.shell__menu \{ display: inline-flex; \}/.test(b) || b.startsWith("shell (max-width: 599px)")).toBe(true);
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
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("menu-button")));
    expect(document.getElementById("pane-is").hidden).toBe(false);
    expect(document.getElementById("pane-agent").hidden).toBe(true);
  });
});

describe("the Real sample take", () => {
  it("drives only test ids the page still has", () => {
    const take = readFileSync(join(process.cwd(), "video", "real-take.py"), "utf8");
    expect(take).not.toMatch(/mode-select|theme-select/);
    expect(take).toMatch(/data-testid=mode-real/);
    expect(take).not.toMatch(/real-token summary/);
    // never the page's default case: that is the hold, whose run pushes to a phone
    expect(take.indexOf('select_option("[data-testid=case-select]", "actsub")')).toBeGreaterThan(-1);
    expect(take.indexOf('select_option("[data-testid=case-select]", "actsub")')).toBeLessThan(take.indexOf("real-run-btn"));
  });
});
