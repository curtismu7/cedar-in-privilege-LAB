// The vendored agent-run test (web/src/agent-run/agent-run.test.jsx) reads "src/agent-run/agent-run.css" from the current directory: it was written to run
// from the web folder. This lab runs vitest from the repo root, so that one project starts in web/ (a forked worker, where chdir is allowed).
import { join } from "node:path";
if (!process.cwd().endsWith("/web")) process.chdir(join(process.cwd(), "web"));
