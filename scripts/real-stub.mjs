// Starts the in-process stub of PingFederate and the door (test/helpers/real-stub.js) on a loopback port, so the lab's Real mode can be driven in a
// browser with no tenant. Every value it prints is a fake that exists only in the stub.
//
//   node scripts/real-stub.mjs [--port 7899] [--write-env <path>]
//   REAL_PROBE_ENV=<path> node server/src/index.js        (then switch Mode to Real in the page)
//
// The stub stands in for the owner's phone too: approve or reject a hold with
//   curl -s -X POST http://127.0.0.1:<port>/__stub/approve -H 'content-type: application/json' -d '{"id":"ins_000001"}'
// and change what the stub does with
//   curl -s -X POST http://127.0.0.1:<port>/__stub/config -H 'content-type: application/json' -d '{"holdMode":"failopen"}'
//   (holdMode: hold | inferred | failopen | refuse | slow; deniedScopes: [..]; pfDelayMs; slowTools; leak; sse; policies: [{tool, kind, value, state}])
import { writeFileSync } from "node:fs";
import { startRealStub } from "../test/helpers/real-stub.js";

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const stub = await startRealStub({ port: arg("--port") });
const env = stub.envText();
const writeEnv = arg("--write-env");
if (writeEnv) writeFileSync(writeEnv, env, { mode: 0o600 });
console.log(`real-stub listening on ${stub.origin} (loopback only; fake values)`);
console.log(writeEnv ? `wrote ${writeEnv}` : "\n" + env);
console.log("control: POST /__stub/approve|reject {id}, POST /__stub/config {..}");
process.on("SIGINT", async () => { await stub.close(); process.exit(0); });
