// The vendored gateway-trace test uses jest-dom matchers and relies on RTL cleaning up between tests.
import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

// The vendored agent-run / evidence / diagram-kit tests (adoption guide section 11): Node 26 has a half-working localStorage,
// and React Flow (which measures the DOM; jsdom has no layout) and the smart-scroll code need a few DOM APIs jsdom lacks.
// This mirrors the reference app's testSetup.js, which is a superset of the guide's snippet (it adds ResizeObserver, DOMMatrixReadOnly
// and a fixed offsetWidth/offsetHeight).
class RO { observe() {} unobserve() {} disconnect() {} }
globalThis.ResizeObserver = globalThis.ResizeObserver || RO;
globalThis.DOMMatrixReadOnly = globalThis.DOMMatrixReadOnly || class { constructor() { this.m22 = 1; } };
Object.defineProperties(HTMLElement.prototype, {
  offsetWidth: { configurable: true, get() { return 200; } },
  offsetHeight: { configurable: true, get() { return 80; } }
});
if (typeof globalThis.localStorage?.clear !== "function") {
  const store = new Map();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k), clear: () => store.clear() } });
}
Element.prototype.scrollTo = Element.prototype.scrollTo || function () {};
Element.prototype.scrollIntoView = Element.prototype.scrollIntoView || function () {};
window.scrollTo = () => {};

afterEach(() => cleanup());
