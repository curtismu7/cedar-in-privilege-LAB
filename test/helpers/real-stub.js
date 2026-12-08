// An in-process STUB of PingFederate, a PingFederate-fronted door and an agent-key hold door, all on one loopback listener (no tenant, no real host).
// The tests drive the server's Real mode through it, and scripts/real-stub.mjs starts the same stub on a port so a browser run can too.
//
//   PingFederate   POST /as/token.oauth2   Basic client auth, client_credentials, the scope, audience and resource fields. A request WITHOUT
//                                          resource= is answered by "another token manager" (aud enduser.ping.demo), which the door then
//                                          refuses 401 token_not_found. A denied scope answers 400 invalid_scope.
//   PF door        POST /mcp               Bearer token. tools/list, tools/call. Policies refuse with HTTP 400 and JSON-RPC -32600
//                                          "action denied by policy: ..."; a Candidate policy is not enforced (a fail-open).
//   hold door      POST /hold              Bearer agent key, initialize + initialized + tools/call. A call is held: HTTP 403, JSON-RPC error
//                                          data {status: "pending_approval", instruction_id: "ins_...", expires_at, retry_header, policy_ids}.
//                                          A retry carrying the approval header is served once the instruction is approved, held again while
//                                          pending, and refused when rejected. Approval is the OWNER's act: stub.approve(id) / stub.reject(id), or
//                                          POST /__stub/approve|reject {id} (the stand-in for the owner's phone).
//   control        POST /__stub/config     merge {key: value} into stub.config (loopback only; the stub binds 127.0.0.1)
//
// Every secret here is a fake value that exists only in this file. The stub keeps the tokens it issued (stub.issued) so a test can scan a
// response for them.
import http from "node:http";
import { createHmac, randomBytes } from "node:crypto";

export const STUB = {
  clientId: "stub-client-id",
  clientSecret: "stub-secret-Value-9f8e7d6c5b4a3210",
  agentKey: "stub-agent-key-Q7w2Zp9x8Lk4Mn6B",
  agent: "stub-agent-example",
  scopeBase: "openid index:list-example",
  scopeAlt: "openid index:search-example",
  retryHeader: "X-Stub-Approval-Id" // the stub names it in its hold reply; the lab learns the name from there
};
export const STUB_BASIC = Buffer.from(`${STUB.clientId}:${STUB.clientSecret}`).toString("base64");

const b64u = (o) => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
const readBody = (req) => new Promise((resolve) => { let b = ""; req.on("data", (c) => { b += c; }); req.on("end", () => resolve(b)); });
const sleep = (ms, res) => new Promise((resolve) => { const t = setTimeout(resolve, ms); res.on("close", () => { clearTimeout(t); resolve(); }); });

export function defaultConfig() {
  return {
    // Door policies (the PF door). kind: actsub | scope | block. state: Active | Candidate (a Candidate is not enforced).
    policies: [
      { tool: "CountTool", kind: "actsub", value: STUB.agent, state: "Active" },
      { tool: "ListIndexTool", kind: "actsub", value: "agent-b-example", state: "Active" },
      { tool: "SearchIndexTool", kind: "scope", value: "index:search-example", state: "Active" },
      { tool: "ClusterHealthTool", kind: "block", state: "Active" }
    ],
    grantDenied: [],       // a tool in this list is refused at the GRANT: a plain HTTP 403 before any AI policy is evaluated
    deniedScopes: [],      // a requested scope in this list answers 400 invalid_scope
    emptyTokenReply: false, // PingFederate answers HTTP 200 with no access_token
    pfDelayMs: 0,          // PingFederate answers this late
    slowTools: {},         // { ToolName: ms } the door answers tools/call this late
    leak: false,           // the stub echoes the credentials it was sent in its error text (a door that leaks): the lab must redact them
    sse: false,            // answer tools/call as text/event-stream
    garbage: false,        // the PF door answers HTTP 200 with a web page, not JSON-RPC (a proxy or a wrong URL)
    malformedTools: [],    // tools/call returns an unrecognized JSON-RPC error, never a policy decision or tool result
    ignoreResource: false, // PingFederate serves the token from another token manager even when resource= was sent
    holdMode: "hold",      // hold | inferred (HTTP 200 whose text says pending_approval) | failopen (the call just runs) | refuse | slow
    holdDelayMs: 0,
    retryHeaderName: STUB.retryHeader // what the hold reply names as retry_header (a hostile stub may name Authorization)
  };
}

export async function startRealStub(overrides = {}) {
  const config = { ...defaultConfig(), ...overrides };
  const log = [];
  const issued = [];            // every access token PingFederate issued
  const instructions = new Map(); // id -> { status: pending|approved|rejected|used }
  let seq = 0;

  const json = (res, status, body, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(body)); };
  const rpc = (res, status, id, payload, extra = {}) => {
    if (config.sse && status === 200) { res.writeHead(200, { "content-type": "text/event-stream", ...extra }); return res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id, ...payload })}\n\n`); }
    return json(res, status, { jsonrpc: "2.0", id, ...payload }, extra);
  };
  const served = (tool) => ({ result: { content: [{ type: "text", text: `${tool}: served by the stub door` }] } });

  const pf = async (req, res, text, origin) => {
    const form = new URLSearchParams(text);
    log.push({ who: "pf", url: req.url, fields: [...form.keys()], form: Object.fromEntries(form), authorization: req.headers.authorization });
    if (config.pfDelayMs) await sleep(config.pfDelayMs, res);
    const auth = String(req.headers.authorization || "");
    if (auth !== `Basic ${STUB_BASIC}`) return json(res, 401, { error: "invalid_client", error_description: config.leak ? `bad client auth ${auth}` : "client authentication failed" });
    const scope = form.get("scope") || "";
    if (scope.split(/\s+/).some((s) => config.deniedScopes.includes(s))) {
      return json(res, 400, { error: "invalid_scope", error_description: config.leak ? `the client ${STUB.clientId} with secret ${STUB.clientSecret} may not request ${scope}` : `the client may not request ${scope}` });
    }
    if (config.emptyTokenReply) return json(res, 200, { token_type: "Bearer" });
    const resource = config.ignoreResource ? null : form.get("resource");
    const now = Math.floor(Date.now() / 1000);
    const claims = resource
      ? { iss: origin, aud: resource, client_id: STUB.clientId, scope, act: { sub: STUB.agent }, iat: now, exp: now + 300, jti: randomBytes(6).toString("hex") }
      : { iss: `${origin}/other-token-manager`, aud: "enduser.ping.demo", client_id: STUB.clientId, scope, iat: now, exp: now + 300, jti: randomBytes(6).toString("hex") };
    const head = b64u({ alg: "HS256", typ: "JWT" });
    const body = b64u(claims);
    const token = `${head}.${body}.${createHmac("sha256", "stub-signing-key").update(`${head}.${body}`).digest("base64url")}`;
    issued.push(token);
    return json(res, 200, { access_token: token, token_type: "Bearer", expires_in: 300, scope });
  };

  const evaluate = (tool, claims) => {
    for (const p of config.policies.filter((x) => x.tool === tool && x.state === "Active")) {
      const scopes = String(claims.scope || "").split(/\s+/);
      if (p.kind === "block") return `${tool} is blocked on this door`;
      if (p.kind === "scope" && !scopes.includes(p.value)) return `${tool} requires the ${p.value} scope`;
      if (p.kind === "actsub" && !(claims.act && claims.act.sub === p.value)) return `${tool} requires act.sub to be ${p.value}`;
    }
    return null;
  };

  const door = async (req, res, text, doorUrl) => {
    let msg; try { msg = JSON.parse(text); } catch { return json(res, 400, { error: "bad_json" }); }
    const auth = String(req.headers.authorization || "");
    log.push({ who: "door", method: msg.method, tool: msg.params && msg.params.name, authorization: auth });
    const token = auth.replace(/^Bearer /, "");
    let claims = null;
    if (issued.includes(token)) { try { claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")); } catch { /* not ours */ } }
    if (!claims) return json(res, 401, { error: "unauthorized", error_description: config.leak ? `rejected ${auth}` : "token not accepted" });
    if (claims.aud !== doorUrl) return json(res, 401, { error: "token_not_found", error_description: `auth rejected: reason=token_not_found${config.leak ? ` for ${auth}` : ""}` });
    if (config.garbage) { res.writeHead(200, { "content-type": "text/html" }); return res.end("<html><body>login</body></html>"); }
    if (msg.method === "tools/list") return rpc(res, 200, msg.id, { result: { tools: [{ name: "CountTool" }, { name: "ListIndexTool" }, { name: "SearchIndexTool" }, { name: "ClusterHealthTool" }] } });
    if (msg.method !== "tools/call") return rpc(res, 200, msg.id, { result: {} });
    const tool = msg.params && msg.params.name;
    if (config.slowTools[tool]) await sleep(config.slowTools[tool], res);
    if (config.malformedTools.includes(tool)) return rpc(res, 400, msg.id, { error: { code: -32000, message: "unrecognized protocol fault" } });
    if (config.grantDenied.includes(tool)) return json(res, 403, { error: "forbidden", error_description: "the grant does not allow this tool" });
    const refusal = evaluate(tool, claims);
    if (refusal) return rpc(res, 400, msg.id, { error: { code: -32600, message: `action denied by policy: ${refusal}${config.leak ? ` (token ${token})` : ""}` } });
    return rpc(res, 200, msg.id, served(tool));
  };

  const hold = async (req, res, text) => {
    let msg; try { msg = JSON.parse(text); } catch { return json(res, 400, { error: "bad_json" }); }
    const auth = String(req.headers.authorization || "");
    const approval = req.headers[STUB.retryHeader.toLowerCase()] || null;
    log.push({ who: "hold", method: msg.method, tool: msg.params && msg.params.name, approval, authorization: auth, session: req.headers["mcp-session-id"] || null });
    if (auth !== `Bearer ${STUB.agentKey}`) return json(res, 401, { error: "unauthorized", error_description: config.leak ? `rejected ${auth}` : "agent key not accepted" });
    if (msg.method === "initialize") return rpc(res, 200, msg.id, { result: { protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "stub-hold-door" } } }, { "mcp-session-id": "stub-session-1" });
    if (msg.method === "notifications/initialized") { res.writeHead(202); return res.end(); }
    if (msg.method !== "tools/call") return rpc(res, 200, msg.id, { result: {} });
    const tool = msg.params && msg.params.name;
    if (config.holdDelayMs || config.holdMode === "slow") await sleep(config.holdDelayMs || 60000, res);
    const heldReply = (id, status = 403) => rpc(res, status, msg.id, { error: { code: -32600, message: "pending_approval: this call needs a human to approve it", data: { status: "pending_approval", instruction_id: id, expires_at: new Date(Date.now() + 120000).toISOString(), retry_header: config.retryHeaderName, policy_ids: ["stub-hold-policy:1"] } } });
    if (approval) {
      const ins = instructions.get(approval);
      if (!ins) return rpc(res, 403, msg.id, { error: { code: -32600, message: "approval id not found" } });
      if (ins.status === "pending") return heldReply(approval);
      if (ins.status === "rejected") return rpc(res, 403, msg.id, { error: { code: -32600, message: `approval ${approval} was rejected: the same request will not be held again` } });
      if (ins.status === "used") return rpc(res, 403, msg.id, { error: { code: -32600, message: `approval ${approval} was already used` } });
      ins.status = "used";
      return rpc(res, 200, msg.id, served(tool));
    }
    if (config.holdMode === "failopen") return rpc(res, 200, msg.id, served(tool));
    if (config.holdMode === "refuse") return rpc(res, 400, msg.id, { error: { code: -32600, message: "action denied by policy: stub refusal" } });
    seq += 1;
    const id = `ins_${String(seq).padStart(6, "0")}`;
    instructions.set(id, { status: "pending" });
    if (config.holdMode === "inferred") return rpc(res, 200, msg.id, { result: { content: [{ type: "text", text: `pending_approval ${id}: this call requires human approval` }] } });
    return heldReply(id);
  };

  const server = http.createServer(async (req, res) => {
    const text = await readBody(req);
    const origin = `http://127.0.0.1:${server.address().port}`;
    try {
      if (req.method !== "POST") return json(res, 404, { error: "not_found" });
      const path = new URL(req.url, origin).pathname;
      if (path === "/as/token.oauth2") return await pf(req, res, text, origin);
      if (path === "/mcp") return await door(req, res, text, `${origin}/mcp`);
      if (path === "/hold") return await hold(req, res, text);
      if (path === "/__stub/config") { Object.assign(config, JSON.parse(text || "{}")); return json(res, 200, { ok: true }); }
      if (path === "/__stub/approve" || path === "/__stub/reject") {
        const { id } = JSON.parse(text || "{}");
        const ins = instructions.get(id);
        if (!ins || ins.status !== "pending") return json(res, 409, { error: "not_pending" });
        ins.status = path.endsWith("approve") ? "approved" : "rejected";
        return json(res, 200, { ok: true, id, status: ins.status });
      }
      return json(res, 404, { error: "not_found" });
    } catch (e) {
      if (!res.headersSent) json(res, 500, { error: "stub_error" });
    }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(Number(overrides.port) || 0, "127.0.0.1", resolve); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const stub = {
    config, log, issued, instructions, origin,
    pfUrl: origin, doorUrl: `${origin}/mcp`, holdUrl: `${origin}/hold`,
    approve: (id) => { const i = instructions.get(id); if (i && i.status === "pending") i.status = "approved"; },
    reject: (id) => { const i = instructions.get(id); if (i && i.status === "pending") i.status = "rejected"; },
    // The .env text that points the lab at this stub (fake values; names are the lab's own keys).
    envText: (extra = {}) => Object.entries({
      PF_ISSUER: origin, PF_CLIENT_ID: STUB.clientId, PF_CLIENT_SECRET: STUB.clientSecret, PF_SCOPE: STUB.scopeBase, DOOR_URL: `${origin}/mcp`,
      PF_SCOPE_ALT: STUB.scopeAlt, SCOPE_TOOL: "SearchIndexTool", BLOCK_TOOL: "ClusterHealthTool", HOLD_COOLDOWN_MS: "0",
      HOLD_DOOR_URL: `${origin}/hold`, HOLD_AGENT_KEY: STUB.agentKey, HOLD_TOOL: "SearchIndexTool", ...extra
    }).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`).join("\n") + "\n",
    close: () => new Promise((resolve) => { try { server.closeAllConnections(); } catch { /* old node */ } server.close(() => resolve()); })
  };
  return stub;
}
