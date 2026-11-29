// The vendored Agent run standard (shared/agent-run, shared/diagram-kit; vendored from AI-DEMO-Standalone commit 14fefe73) matches its pin files byte for byte.
// Change them in the canonical copy, re-vendor with cp, re-pin; never edit them here. shared/evidence has no pin file upstream, so it is only
// checked for presence of its files; the canonical copy is the diff target.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sha = (p) => createHash("sha256").update(readFileSync(join(root, p))).digest("hex");
const pins = (file) => readFileSync(join(root, file), "utf8").split("\n").filter((l) => /^[0-9a-f]{64}\s/.test(l)).map((l) => l.split(/\s+/));

test("web/src/agent-run/* matches agent-run.sha256 (the logo lives under web/public/branding)", () => {
  const dir = "web/src/agent-run";
  const p = pins(`${dir}/agent-run.sha256`);
  assert.ok(p.length >= 17, "agent-run.sha256 pins the 16 component files and the logo");
  for (const [hash, file] of p) {
    const path = file.startsWith("branding/") ? `web/public/${file}` : `${dir}/${file}`;
    assert.ok(existsSync(join(root, path)), `${path} is pinned but missing`);
    assert.equal(sha(path), hash, `${path} differs from agent-run.sha256 (hand-edited, or re-vendored without re-pinning)`);
  }
});

test("the agent-run pin names the canonical commit it was vendored from", () => {
  const first = readFileSync(join(root, "web/src/agent-run/agent-run.sha256"), "utf8").split("\n")[0];
  assert.match(first, /vendored byte for byte/);
  assert.match(first, /vendored byte for byte from/);
  assert.match(readFileSync(join(root, "web/src/agent-run/README.md"), "utf8"), /Tall column/); // the amended standard: tall column, the page follows the newest reply
});

test("web/src/diagram-kit/* matches diagram-kit.sha256 and every file in it is pinned", () => {
  const dir = "web/src/diagram-kit";
  const p = pins(`${dir}/diagram-kit.sha256`);
  assert.deepEqual(p.map(([, f]) => f).sort(), ["DiagramKit.jsx", "DiagramKit.test.jsx", "diagramKit.js", "diagramKit.test.js", "diagram-kit.css"].sort());
  for (const [hash, file] of p) assert.equal(sha(`${dir}/${file}`), hash, `${dir}/${file} differs from diagram-kit.sha256 (hand-edited, or re-vendored without re-pinning)`);
});

test("web/src/evidence/ carries the files the agent-run components import", () => {
  for (const f of ["ActorCard.jsx", "MovieReel.jsx", "SequenceView.jsx", "StepDetailPanel.jsx", "Tag.jsx", "evidence.css", "fixtures.js", "lanes.js", "safeText.js", "evidence.test.jsx"]) {
    assert.ok(existsSync(join(root, "web/src/evidence", f)), `web/src/evidence/${f} is missing`);
  }
});
