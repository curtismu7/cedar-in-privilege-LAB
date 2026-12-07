import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

export default defineConfig({
  plugins: [react()],
  define: { __LAB_VERSION__: JSON.stringify(`v${version}`) },
  test: {
    environment: "jsdom",
    setupFiles: ["./test/setup-jest-dom.js"],
    projects: [
      {
        extends: true,
        test: {
          name: "lab",
          include: ["test/*.test.jsx", "web/src/gateway-trace/*.test.jsx", "web/src/floating-dialog/*.test.jsx",
            "web/src/evidence/*.test.jsx", "web/src/diagram-kit/*.test.jsx", "web/src/diagram-kit/*.test.js",
            "server/src/brand/*.test.mjs"]
        }
      },
      // the vendored Agent run standard's own test, from the web folder (see test/setup-cwd-web.js)
      {
        extends: true,
        test: {
          name: "agent-run",
          include: ["web/src/agent-run/*.test.jsx"],
          pool: "forks",
          setupFiles: ["./test/setup-jest-dom.js", "./test/setup-cwd-web.js"]
        }
      }
    ]
  }
});
