// The vendored hop-detail files (demo-hop/1 enrich + validate, hop catalog, and the tests that came with them) match their pin file, byte for byte.
// Change them in the canonical shared/hop-detail of AI-DEMO-Standalone, re-vendor with cp, then re-pin:
//   cd server/src/vendor && shasum -a 256 hopDetail.mjs hop-catalog.json hopDetail.test.mjs > hop-detail.sha256
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "server", "src", "vendor");
const FILES = ["hop-catalog.json", "hopDetail.mjs", "hopDetail.test.mjs"];
const pins = readFileSync(join(dir, "hop-detail.sha256"), "utf8").split("\n").filter((l) => /^[0-9a-f]{64}\s/.test(l)).map((l) => l.split(/\s+/));

test("the three vendored hop-detail files are the only files in server/src/vendor besides their pin", () => {
  assert.deepEqual(readdirSync(dir).sort(), [...FILES, "hop-detail.sha256"].sort());
});

test("every vendored hop-detail file matches hop-detail.sha256, and all three are pinned", () => {
  assert.deepEqual(pins.map(([, f]) => f).sort(), [...FILES].sort());
  for (const [hash, file] of pins) {
    const actual = createHash("sha256").update(readFileSync(join(dir, file))).digest("hex");
    assert.equal(actual, hash, `${file} differs from hop-detail.sha256 (hand-edited, or re-vendored without re-pinning)`);
  }
});
