// The case-keyed real runner. One real run = one case of the nine, each with its own token request(s), its own READ-ONLY tool calls, the outcome
// it expects and a verdict classifier. The old single fixed probe (the act.sub case) is now one entry of the table.
//
// What is real, per owner decision 2026-11-29:
//   hold    owner-completes  ONE call that mints a hold on the hold door (an agent key, not a PingFederate token); the owner approves on their phone
//                            or in the console, and the page only retries with the approval id (retryHold). The page never approves.
//   scope   real             two tokens (the base scope, then PF_SCOPE_ALT) and one tool: refused without the scope, served with it.
//   actsub  real             one token, tools/list (information only), CountTool (served) and ListIndexTool (refused): the measured table's shape.
//   block   real             one token, the blocked tool (ClusterHealthTool by default, refused) and a control tool (CountTool, served).
//   stepup, claims, user, group, layered   simulated, each with the reason and the owner action that would unlock it.
//
// Guard contract (the same as realMode.js): the server never calls out unless a validated .env says where; the hosts come from that .env only
// (hostsFor), never from a request; secrets leave this module only through redact(); the real bearer token is never returned or put in a trace
// (a label with its length stands in); 15 s per call, 25 s per run, a 256 KiB reply cap, redirect "error". Tools are read-only: CountTool,
// ListIndexTool, SearchIndexTool, ClusterHealthTool and nothing else, so no call here can change anything on the door.
//
// HONESTY: a result says "matches" or "does NOT match" what the case expects, never a pass banner. A real trace's decisions are `observed` (read
// from the reply) or `inferred` (read from its outcome), never `checked`: the real gateway reports no per-check detail.
import { parseMcpBody, classifyVerdict, redact, basicAuthValue, describeAct, DEFAULT_INDEX, validateEnv } from "../../scripts/real-probe-lib.mjs";
import { sentHeaders, bearerForDisplay } from "./gatewayTrace.js";
import { hopsOfReal } from "./realHops.js";

// Read-only tools only. Each real policy kind owns a DISTINCT one on the door, so a refusal is never ambiguous: the act.sub gate is on ListIndexTool
// (CountTool is its served control), the scope gate on SearchIndexTool, the block on ClusterHealthTool (CountTool is its served control).
export const READ_ONLY_TOOLS = ["CountTool", "ListIndexTool", "SearchIndexTool", "ClusterHealthTool"];
export const DEFAULT_BLOCK_TOOL = "ClusterHealthTool";
const ACTSUB_TOOLS = ["CountTool", "ListIndexTool"];
// Hold MINTS (not retries) are spaced out: each one is a real hold and a real PingID push on the owner's phone, and the tenant rate-limits pushes
// (5 per 10 minutes, then a 30 minute lock). HOLD_COOLDOWN_MS changes it; 0 turns it off (tests only).
export const DEFAULT_HOLD_COOLDOWN_MS = 30000;
export function holdCooldownMs(env) {
  const v = String(env?.HOLD_COOLDOWN_MS ?? "").trim();
  if (v === "") return DEFAULT_HOLD_COOLDOWN_MS;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 3600000) : DEFAULT_HOLD_COOLDOWN_MS;
}
// The header that carries the approval id on a retry is named by the door's own hold reply (error.data.retry_header), never by this lab: a name
// that does not look like an X- header is ignored, so a hostile reply cannot make the lab overwrite Host or Authorization. When a reply does not
// name one (the inferred hold shape), the owner may set HOLD_RETRY_HEADER in .env; otherwise there is no retry from the page.
export const HEADER_NAME_RE = /^X-[A-Za-z0-9-]{1,60}$/;
export const headerName = (v) => (typeof v === "string" && HEADER_NAME_RE.test(v) ? v : null);
export const REAL_LIMITS = { callMs: 15000, totalMs: 25000, bodyBytes: 256 * 1024 };
const PROTOCOL_VERSION = "2025-06-18";
const APPROVAL_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
export const isApprovalId = (v) => typeof v === "string" && APPROVAL_RE.test(v);

// ---- The nine cases and what each real counterpart is --------------------------------------------------------------------------------------
export const CASE_IDS = ["hold", "scope", "actsub", "stepup", "claims", "user", "group", "block", "layered"];
export const REAL_KIND = { hold: "owner-completes", scope: "real", actsub: "real", block: "real" };
// Why a case stays simulated, with the owner action that would unlock it. Plain text, no value from any file.
export const SIMULATED_REASON = {
  stepup: "Simulated: the approver's PingID step-up is a human tapping a phone, which a page cannot do. Owner action: approve the hold from case 1 on your phone with PingID, then retry with its approval id.",
  claims: "Simulated: this lab cannot check the tenant. A custom claim needs a PingFederate claim mapping for the claim; none is recorded for this lab. Owner action: add the claim to the token manager's attribute contract and map it, then a policy can name it.",
  user: "Simulated: the user (sub) case needs a token for a signed-in user, and this lab only mints a client-credentials token for an agent. Owner action: sign a user in and supply a user token.",
  group: "Simulated: this lab cannot check the tenant. A group in a list claim needs a PingFederate array claim for groups; none is recorded for this lab. Owner action: map a groups array claim in the token manager.",
  layered: "Simulated: this lab cannot check the tenant. The layered case needs three Active policies on one tool, one of them the claim policy of case 5, which needs a PingFederate claim mapping for its claim; none is recorded for this lab. Owner action: the claim mapping of case 5."
};

// ---- Env: which keys each case needs --------------------------------------------------------------------------------------------------------
const PLACEHOLDER_VALUES = new Set(["replace-me", "agent-client-example"]);
const isPlaceholder = (v) => PLACEHOLDER_VALUES.has(String(v ?? "").trim().toLowerCase());
const present = (env, k) => String(env?.[k] ?? "").trim() !== "";
const PF_KEYS = ["PF_ISSUER", "PF_CLIENT_ID", "PF_CLIENT_SECRET", "PF_SCOPE", "DOOR_URL"];
const isLoopback = (h) => h === "localhost" || h === "127.0.0.1" || h === "[::1]";

export const REAL_ENV_KEYS = [...PF_KEYS, "PROBE_INDEX", "PF_SCOPE_ALT", "SCOPE_TOOL", "BLOCK_TOOL", "HOLD_DOOR_URL", "HOLD_AGENT_KEY", "HOLD_TOOL", "HOLD_RETRY_HEADER", "HOLD_COOLDOWN_MS"];

function urlProblem(key, value) {
  let u;
  try { u = new URL(value); } catch { return `${key} is not a URL`; }
  if (u.username || u.password) return `${key} must not carry credentials`;
  if (u.protocol !== "https:" && !(u.protocol === "http:" && isLoopback(u.hostname))) return `${key} must be https (http only for loopback)`;
  if (/(^|\.)(example|invalid)$/i.test(u.hostname)) return `${key} still has a placeholder host (.example / .invalid): edit .env`;
  return null;
}

// -> what each group of keys says. Never carries a value: problems name keys only.
export function checkEnv(env = {}) {
  const pfConfigured = PF_KEYS.some((k) => present(env, k));
  const pfCheck = validateEnv(env);
  const pf = { configured: pfConfigured, ok: pfCheck.ok };
  if (!pfCheck.ok) pf.problem = `.env is not usable: ${[...pfCheck.missing.length ? [`missing: ${pfCheck.missing.join(", ")}`] : [], ...pfCheck.problems].join("; ")}. Edit .env (see .env.example)`;

  const holdConfigured = present(env, "HOLD_DOOR_URL") || present(env, "HOLD_AGENT_KEY");
  const holdProblems = [];
  if (holdConfigured) {
    if (!present(env, "HOLD_DOOR_URL")) holdProblems.push("missing: HOLD_DOOR_URL");
    else { const p = urlProblem("HOLD_DOOR_URL", String(env.HOLD_DOOR_URL).trim()); if (p) holdProblems.push(p); }
    const key = String(env.HOLD_AGENT_KEY ?? "").trim();
    if (!key) holdProblems.push("missing: HOLD_AGENT_KEY");
    else if (isPlaceholder(key)) holdProblems.push("HOLD_AGENT_KEY is still a placeholder: edit .env");
    else if (key.length > 4096 || /[\s\u0000-\u001f\u007f]/.test(key)) holdProblems.push("HOLD_AGENT_KEY must be one word of at most 4096 characters");
    const tool = String(env.HOLD_TOOL ?? "").trim();
    if (tool && !READ_ONLY_TOOLS.includes(tool)) holdProblems.push(`HOLD_TOOL must be one of ${READ_ONLY_TOOLS.join(", ")}`);
    const hdr = String(env.HOLD_RETRY_HEADER ?? "").trim();
    if (hdr && !headerName(hdr)) holdProblems.push("HOLD_RETRY_HEADER must be an X- header name (letters, digits, hyphens)");
  }
  const hold = { configured: holdConfigured, ok: holdConfigured && holdProblems.length === 0, tool: String(env.HOLD_TOOL ?? "").trim() || "SearchIndexTool", retryHeader: headerName(String(env.HOLD_RETRY_HEADER ?? "").trim()) };
  if (holdConfigured && holdProblems.length) hold.problem = `.env is not usable for the hold case: ${holdProblems.join("; ")}`;

  const scopeTool = String(env.SCOPE_TOOL ?? "").trim() || "SearchIndexTool";
  const alt = String(env.PF_SCOPE_ALT ?? "").trim();
  const scopeProblems = [];
  if (!alt) scopeProblems.push("missing: PF_SCOPE_ALT (the second scope the scope policy wants)");
  else if (isPlaceholder(alt)) scopeProblems.push("PF_SCOPE_ALT is still a placeholder: edit .env");
  else if (alt === String(env.PF_SCOPE ?? "").trim()) scopeProblems.push("PF_SCOPE_ALT must differ from PF_SCOPE");
  else if (!/^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/.test(alt) || alt.length > 500) scopeProblems.push("PF_SCOPE_ALT must be printable scope names separated by single spaces");
  if (!READ_ONLY_TOOLS.includes(scopeTool)) scopeProblems.push(`SCOPE_TOOL must be one of ${READ_ONLY_TOOLS.join(", ")}`);
  const blockTool = String(env.BLOCK_TOOL ?? "").trim() || DEFAULT_BLOCK_TOOL;
  const blockProblems = [];
  if (!READ_ONLY_TOOLS.includes(blockTool)) blockProblems.push(`BLOCK_TOOL must be one of ${READ_ONLY_TOOLS.join(", ")}`);
  else if (ACTSUB_TOOLS.includes(blockTool)) blockProblems.push(`BLOCK_TOOL ${blockTool} is the act.sub case's tool: the block policy needs its own tool (default ${DEFAULT_BLOCK_TOOL}), or a refusal could come from either policy`);
  else if (blockTool === scopeTool) blockProblems.push(`BLOCK_TOOL ${blockTool} is the scope case's tool (SCOPE_TOOL): the block policy needs its own tool (default ${DEFAULT_BLOCK_TOOL}), or a refusal could come from either policy`);
  return { pf, hold, scope: { ok: scopeProblems.length === 0, problems: scopeProblems, tool: scopeTool }, block: { ok: blockProblems.length === 0, problems: blockProblems, tool: blockTool } };
}

const PF_NEEDED = "needs the five PF_* keys in .env (see .env.example)";
// -> { id: { real, available, reason } } for all nine cases, from a checkEnv() result. `reason` is null when the case can run.
export function caseStatuses(chk) {
  const pfWhy = chk.pf.ok ? null : (chk.pf.problem || `${PF_NEEDED}`);
  const out = {};
  for (const id of CASE_IDS) {
    const real = REAL_KIND[id] || "simulated";
    if (real === "simulated") { out[id] = { id, real, available: false, reason: SIMULATED_REASON[id] }; continue; }
    let reason = null;
    if (id === "hold") reason = chk.hold.ok ? null : (chk.hold.problem || "Real hold needs HOLD_DOOR_URL and HOLD_AGENT_KEY in .env (an agent key for a door with an Active hold policy)");
    else if (pfWhy) reason = pfWhy;
    else if (id === "scope" && !chk.scope.ok) reason = `Real scope case: ${chk.scope.problems.join("; ")}`;
    else if (id === "block" && !chk.block.ok) reason = `Real block case: ${chk.block.problems.join("; ")}`;
    out[id] = { id, real, available: reason === null, reason };
  }
  return out;
}

// The hosts one case may reach, from validated .env values only (never a request). The caller opens the netguard for exactly these.
export function hostsFor(caseId, env) {
  const hosts = new Set();
  if (caseId === "hold") hosts.add(new URL(String(env.HOLD_DOOR_URL).trim()).hostname);
  else { hosts.add(new URL(String(env.PF_ISSUER).trim()).hostname); hosts.add(new URL(String(env.DOOR_URL).trim()).hostname); }
  return hosts;
}

// ---- One real run at a time in the whole process --------------------------------------------------------------------------------------------
// The netguard allowlist is process-global, so only one real run may be in flight whatever the workspace. A second answers 409 real_busy.
let inFlight = null;
export const realBusy = () => inFlight !== null;
export function tryAcquireRealLock() {
  if (inFlight) return null;
  const mine = {};
  inFlight = mine;
  return () => { if (inFlight === mine) inFlight = null; };
}

// ---- Plans: per case, the tokens, the calls and what each is expected to do ------------------------------------------------------------------
const argsFor = (tool, index) => (tool === "CountTool" ? { index } : tool === "SearchIndexTool" ? { index, query: { match_all: {} } } : {});
const EXPECT_TEXT = { allowed: "served", refused: "refused by an AI policy", held: "held for a human (pending_approval)", executed: "served after the approval", info: "any answer (information only)" };

export function planFor(caseId, env, { approvalId = null, retryHeader = null } = {}) {
  const index = String(env.PROBE_INDEX ?? "").trim() || DEFAULT_INDEX;
  const call = (tool, expect, token = "t1", policy = "policy under test") => ({ token, method: "tools/call", tool, args: argsFor(tool, index), expect, policy });
  if (caseId === "actsub") {
    return { credential: "pf", tokens: [{ id: "t1", scope: env.PF_SCOPE }], steps: [{ token: "t1", method: "tools/list", tool: "tools/list", args: {}, expect: "info" }, call("CountTool", "allowed", "t1", "act.sub policy"), call("ListIndexTool", "refused", "t1", "act.sub policy")],
      expected: "CountTool served (its act.sub policy names this agent) and ListIndexTool refused (its act.sub policy names a different value), with one token" };
  }
  if (caseId === "scope") {
    const check = checkEnv(env).scope;
    return { credential: "pf", tokens: [{ id: "t1", scope: env.PF_SCOPE }, { id: "t2", scope: env.PF_SCOPE_ALT }], steps: [call(check.tool, "refused", "t1", "scope policy"), call(check.tool, "allowed", "t2", "scope policy")],
      expected: `${check.tool} refused with a token that lacks the scope the policy wants, and served with a token that carries it` };
  }
  if (caseId === "block") {
    const blocked = checkEnv(env).block.tool;
    const control = "CountTool"; // a block tool may never be CountTool (checkEnv), so the control is always another tool
    return { credential: "pf", tokens: [{ id: "t1", scope: env.PF_SCOPE }], steps: [call(blocked, "refused", "t1", "block policy"), call(control, "allowed")],
      expected: `${blocked} refused for this token, and ${control} on the same door still served` };
  }
  if (caseId === "hold") {
    const tool = checkEnv(env).hold.tool;
    return { credential: "agent-key", tokens: [], steps: [{ token: null, method: "tools/call", tool, args: argsFor(tool, index), expect: approvalId ? "executed" : "held", policy: "hold policy" }],
      expected: approvalId ? `${tool} served once the owner has approved the hold (the approval id is sent in the header the door's hold reply names)` : `${tool} held for a human: HTTP 403 pending_approval with an instruction id (first step only; the owner approves)`, approvalId };
  }
  return null;
}

// ---- Classification ---------------------------------------------------------------------------------------------------------------------------
const rpcError = (body) => (body && typeof body === "object" && !Array.isArray(body) ? body.error : undefined);
const replyText = (body) => (Array.isArray(body?.result?.content) ? body.result.content.map((p) => (typeof p?.text === "string" ? p.text : "")).join(" ").trim() : "");

// What the door's reply IS. Holds first (the shared classifyVerdict would call any 403 a grant refusal). observed = read from the response,
// inferred = read from its words. Copied in shape from hitl-mfa-lab-LAB's privilegeReal.js: held = JSON-RPC error.data.status "pending_approval",
// or HTTP 403 with that text; the second shape, HTTP 200 whose result text contains pending_approval, is "held (inferred)".
export function classifyReply({ status, body, text = "", expectId = null }) {
  const err = rpcError(body);
  const errText = err ? JSON.stringify(err) : "";
  if ((err && err.data && err.data.status === "pending_approval") || (status === 403 && /pending_approval|requires human approval/i.test(errText))) {
    const d = (err && err.data) || {};
    return { observed: "held", basis: "observed", reason: "HTTP 403 pending_approval: held for human approval", held: heldFrom(d, status) };
  }
  const resultText = replyText(body);
  if (status === 200 && body && typeof body === "object" && (expectId === null || body.id === expectId) && /pending_approval/i.test(resultText)) {
    return { observed: "held", basis: "inferred", reason: "HTTP 200 whose text says pending_approval: held (inferred from the words)", held: { instructionId: /ins_[A-Za-z0-9_-]{1,60}/.exec(resultText)?.[0] || null, expiresAt: null, retryHeader: null, policyIds: [], reason: null, http: status } };
  }
  if (status === 401) {
    const notFound = /token_not_found/i.test(text) || /token_not_found/i.test(errText);
    return { observed: "token-rejected", basis: "observed", reason: notFound ? "HTTP 401 token_not_found: the door did not find this token's issuer. This lab sends resource=<door URL> with the token request; if you still see this, the PingFederate token manager that serves that resource URI is not the one answering" : "HTTP 401: the door did not accept the token" };
  }
  const v = classifyVerdict({ status, body });
  return { observed: v.verdict, basis: v.verdict === "refused-at-grant" ? "inferred" : "observed", reason: v.reason, toolError: v.toolError === true };
}

function heldFrom(d, status) {
  const str = (x, n) => (typeof x === "string" ? x.slice(0, n) : null);
  return {
    instructionId: str(d.instruction_id, 64), expiresAt: str(d.expires_at, 64), retryHeader: headerName(d.retry_header),
    policyIds: Array.isArray(d.policy_ids) ? d.policy_ids.slice(0, 5).map((p) => str(p, 80)).filter(Boolean) : [], reason: str(d.reason, 200), http: status
  };
}

const NOT_ACTIVE = "may not be Active yet: a Candidate policy is not enforced, a change can take seconds to minutes to reach the gateway, and a deleted or principal-pinned policy fails open";
// expect + observed -> { verdict, matches, note }. `verdict` is one of matches / does_not_match / fail_open / held / token_error / unreadable / info.
export function stepVerdict(expect, observed, { toolError = false, policy = "policy under test" } = {}) {
  if (expect === "info") return { verdict: "info", matches: null, note: null };
  if (observed === "token-rejected") return { verdict: "token_error", matches: false, note: "the door did not accept the token, so this step says nothing about the policy" };
  if (observed === "unreadable") return { verdict: "unreadable", matches: false, note: "the reply could not be read as a JSON-RPC answer, so this step says nothing about the policy" };
  const executed = observed === "allowed";
  if (expect === "allowed") {
    if (executed) return { verdict: "matches", matches: true, note: toolError ? "the tool answered with an error of its own, not a policy refusal" : null };
    if (observed === "held") return { verdict: "does_not_match", matches: false, note: "held for a human where a served call was expected" };
    if (observed === "refused-at-grant") return { verdict: "does_not_match", matches: false, note: "refused at the grant layer (HTTP 403), before any AI policy: the caller's grant may not allow this tool" };
    return { verdict: "does_not_match", matches: false, note: `refused by a policy where a served call was expected (${NOT_ACTIVE.replace("may not be Active yet", "a policy may be Active that should not be, or the token may lack a scope")})` };
  }
  if (expect === "refused") {
    if (observed === "refused-by-policy") return { verdict: "matches", matches: true, note: null };
    if (executed) return { verdict: "fail_open", matches: false, note: `FAIL-OPEN: the call executed where a refusal was expected; the policy ${NOT_ACTIVE}` };
    if (observed === "held") return { verdict: "does_not_match", matches: false, note: `held where a refusal was expected; the policy ${NOT_ACTIVE.replace("may not be Active yet", "may not be the one that answered")}` };
    return { verdict: "does_not_match", matches: false, note: `refused at the grant, not by the ${policy}: the grant must permit this tool` };
  }
  if (expect === "held") {
    if (observed === "held") return { verdict: "held", matches: true, note: null };
    if (executed) return { verdict: "fail_open", matches: false, note: `FAIL-OPEN: the call executed where a hold was expected; the hold policy ${NOT_ACTIVE}` };
    return { verdict: "does_not_match", matches: false, note: "refused, not held: the hold policy is not the one that answered" };
  }
  // expect === "executed": the retry of a hold with the approval id
  if (executed) return { verdict: "matches", matches: true, note: null };
  if (observed === "held") return { verdict: "held", matches: false, note: "held again: no approval has been recorded for this id yet, or it expired. The owner approves, then retry" };
  return { verdict: "does_not_match", matches: false, note: "refused on retry. A rejected hold is never re-held: the same request will not be held again, so mint a fresh hold with a new run. This page does not retry on its own" };
}

const PRIORITY = ["token_error", "unreadable", "fail_open", "does_not_match", "held", "matches"];
export function runVerdict(steps) {
  const counted = steps.filter((s) => s.verdict !== "info" && s.verdict !== "not_run");
  if (!counted.length) return "unreadable";
  for (const v of PRIORITY) if (counted.some((s) => s.verdict === v)) return v;
  return "unreadable";
}

const SUMMARY = {
  matches: "Matches what this case expects (read from the live door in this run: one observation).",
  does_not_match: "Does NOT match what this case expects.",
  fail_open: "FAIL-OPEN: a call executed where a refusal or a hold was expected.",
  held: "Held for a human, as this case expects: waiting for the owner's approval. The page never approves.",
  heldPending: "Still waiting for the owner's approval: the call has not executed yet.",
  token_error: "Token error: no token (or an unaccepted one), so no policy was exercised.",
  unreadable: "Unreadable: a reply could not be read, so this run says nothing about the policy."
};

// ---- Reading replies ---------------------------------------------------------------------------------------------------------------------------
async function readBounded(res, max) {
  if (!res.body) return ""; // 204, 205, 304: no body to read
  const reader = res.body.getReader();
  const chunks = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) { await reader.cancel(); throw new Error("reply larger than the size cap"); }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const TOKEN_SHAPE = /^[A-Za-z0-9._~+/-]+=*$/;
const clean = (v, secrets, n = 120) => redact(String(v ?? ""), secrets).slice(0, n);

function claimsOf(token) {
  try { const c = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")); return c && typeof c === "object" && !Array.isArray(c) ? c : null; } catch { return null; }
}
function scopesOf(claims, tokenReply, secrets) {
  const raw = claims && claims.scope !== undefined ? claims.scope : tokenReply && tokenReply.scope;
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/\s+/) : [];
  return list.filter((s) => typeof s === "string" && s).slice(0, 20).map((s) => clean(s, secrets, 100));
}

// Deep copy with every string passed through redact() and the whole thing capped. Nothing else touches a reply before it is shown.
function scrubBody(value, secrets) {
  const walk = (v) => {
    if (typeof v === "string") return redact(v, secrets);
    if (Array.isArray(v)) return v.slice(0, 50).map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).slice(0, 50).map(([k, x]) => [redact(k, secrets), walk(x)]));
    return v;
  };
  const out = walk(value);
  return JSON.stringify(out ?? null).length > 20000 ? { truncated: true, note: "the reply body is too large to show" } : out;
}

function decisionsFor(cls, { credential, tool }) {
  const d = (id, label, outcome, basis, evidence) => ({ id, label, outcome, basis, evidence });
  const who = credential === "agent-key" ? "Agent key" : "Workload token";
  const accepted = d("authenticated", who, "pass", "inferred", "the gateway answered after the caller was known (inferred from the answer; the gateway reports no per-check detail)");
  switch (cls.observed) {
    case "token-rejected": return [d("authenticated", who, "fail", "inferred", `${cls.reason}. The reply does not say which check failed; the gateway log line does.`), d("policy", "AI policy (Cedar)", "skipped", "inferred", "not reached: the caller was not accepted")];
    case "refused-by-policy": return [accepted, d("policy", "AI policy (Cedar)", "fail", "observed", `the reply says: ${cls.reason}`)];
    case "refused-at-grant": return [accepted, d("grant", "Grant", "fail", "inferred", `${cls.reason}`)];
    case "held": return [accepted, d("hold", "Human approval", "info", cls.basis, `held for a human: ${cls.reason}${cls.held && cls.held.instructionId ? ` (instruction ${cls.held.instructionId})` : ""}. Nothing ran.`)];
    case "allowed": return [accepted, d("policy", "AI policy (Cedar)", "pass", "inferred", `no AI policy refused ${tool || "the call"}: the door served it (inferred from the served reply)`)];
    default: return [d("result", "Reply", "info", "observed", cls.reason)];
  }
}

// ---- The run ----------------------------------------------------------------------------------------------------------------------------------
let runCounter = 0;
const nextRunId = () => { runCounter += 1; return `real-${Date.now()}-${runCounter}`; };

// state: the validated realModeState() result (its .env is the validated .env). approvalId makes it the retry of a hold.
// Never throws for a network or door problem: those are verdicts. It throws only for a programming error or a case with no plan.
export async function runRealCase({ caseId, env, approvalId = null, retryHeader = null, fetchImpl = globalThis.fetch, limits = REAL_LIMITS }) {
  const plan = planFor(caseId, env, { approvalId, retryHeader });
  if (approvalId && !headerName(retryHeader)) throw new Error("a retry needs the approval header name from the door's hold reply");
  if (!plan) throw new Error(`case ${caseId} has no real counterpart`);
  const agentKey = String(env.HOLD_AGENT_KEY ?? "").trim();
  const secrets = [env.PF_CLIENT_SECRET, basicAuthValue(env.PF_CLIENT_ID, env.PF_CLIENT_SECRET), agentKey].filter(Boolean);
  const deadline = AbortSignal.timeout(limits.totalMs);
  const post = async (url, headers, body) => {
    const res = await fetchImpl(url, { method: "POST", headers, body, redirect: "error", signal: AbortSignal.any([deadline, AbortSignal.timeout(limits.callMs)]) });
    const text = await readBounded(res, limits.bodyBytes);
    return { status: res.status, text, ct: res.headers.get("content-type") || "", rid: res.headers.get("x-request-id") || null, sid: res.headers.get("mcp-session-id") || null };
  };
  const failText = (e) => {
    const cause = `${e?.cause?.message || ""} ${e?.message || ""}`;
    if (e?.name === "TimeoutError" || e?.name === "AbortError") return `no answer in time (${limits.callMs / 1000} s per call, ${limits.totalMs / 1000} s per run)`;
    if (/redirect/i.test(cause)) return "answered a redirect, which is never followed";
    if (/network blocked/.test(cause)) return String(cause.match(/network blocked[^\n]*/)?.[0] || "network blocked");
    if (/size cap/.test(cause)) return "the reply was larger than the size cap";
    return String(e?.cause?.code || e?.code || "could not be reached");
  };

  const doorUrl = String((caseId === "hold" ? env.HOLD_DOOR_URL : env.DOOR_URL)).trim();
  const door = new URL(doorUrl);
  // Every displayed URL is origin + path only: a query or fragment (an API key a door URL may carry) and any userinfo never leave the server. The full
  // URL is still what is SENT, and its query values are added to the redaction list for anything a door echoes back.
  const shownUrl = `${door.origin}${door.pathname}`;
  for (const piece of [door.search.slice(1), door.hash.slice(1), ...door.searchParams.values(), door.username, door.password]) if (piece && piece.length >= 4) secrets.push(piece);
  const tokens = []; const byId = new Map();
  const steps = [];
  const at = new Date().toISOString();
  let rpcId = 0;

  const getToken = async (t) => {
    if (byId.has(t.id)) return byId.get(t.id);
    const form = { grant_type: "client_credentials", scope: t.scope, audience: doorUrl, resource: doorUrl };
    const shownForm = { grant_type: form.grant_type, scope: clean(t.scope, secrets, 500), audience: clean(shownUrl, secrets, 300), resource: clean(shownUrl, secrets, 300) };
    const entry = { id: t.id, scope: clean(t.scope, secrets, 500), request: { method: "POST", url: `${new URL(env.PF_ISSUER).origin}/as/token.oauth2`, authorization: "Basic <client credentials, kept on the server>", form: shownForm }, status: null, ok: false };
    try {
      const r = await post(new URL("/as/token.oauth2", env.PF_ISSUER).toString(), { "content-type": "application/x-www-form-urlencoded", accept: "application/json", authorization: `Basic ${basicAuthValue(env.PF_CLIENT_ID, env.PF_CLIENT_SECRET)}` }, new URLSearchParams(form).toString());
      entry.status = r.status;
      const tj = parseMcpBody(r.text);
      if (r.status === 200 && tj && typeof tj.access_token === "string" && tj.access_token.length >= 8 && tj.access_token.length <= 8192 && TOKEN_SHAPE.test(tj.access_token)) {
        const token = tj.access_token;
        secrets.push(token);
        const claims = claimsOf(token);
        const act = describeAct(claims);
        Object.assign(entry, { ok: true, bearer: `[bearer redacted, ${token.length} chars]`, scopes: scopesOf(claims, tj, secrets), actType: act.actType, actSub: act.actSub === null ? null : clean(act.actSub, secrets), mock: false });
        entry.value = token; // kept off the entry below
      } else {
        entry.error = `PingFederate did not issue a token (HTTP ${r.status}): ${clean((tj && (tj.error_description || tj.error)) || "no JSON reply", secrets, 200)}`;
      }
    } catch (e) {
      entry.error = `PingFederate could not be reached: ${clean(failText(e), secrets, 200)}`;
    }
    byId.set(t.id, entry);
    const { value, ...shown } = entry;
    tokens.push(shown);
    return entry;
  };

  const mkTrace = ({ rpc, authorization, requestHeaders, status, ct, rid, body, cls, tool, setup, error, at: when }) => ({
    source: "real",
    request: { method: "POST", url: shownUrl, headers: sentHeaders(authorization, { accept: "application/json, text/event-stream", ...requestHeaders }), body: rpc },
    response: status === null ? null : { status, headers: { ...(ct ? { "content-type": ct } : {}), ...(rid ? { "x-request-id": clean(rid, secrets, 80) } : {}) }, body: scrubBody(body, secrets) },
    decisions: (status === null ? [{ id: "reach", label: "Reach the gateway", outcome: "fail", basis: "observed", evidence: error || "no answer" }] : decisionsFor(cls, { credential: plan.credential, tool })).map((d) => ({ ...d, evidence: clean(d.evidence, secrets, 300) })),
    record: status === null ? null : "Look for the gateway log line for this key or token and call.",
    at: when, ...(rid ? { requestId: clean(rid, secrets, 80) } : {}), ...(setup && setup.length ? { setup } : {})
  });

  // The agent-key door (hold) wants the MCP handshake first; a PingFederate door is called directly, as the 2026-11-16 probe did.
  let session = null; let handshake = null;
  const handshakeFor = async () => {
    const setup = [];
    const send = async (body, extra = {}) => post(doorUrl, { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${agentKey}`, ...(session ? { "mcp-session-id": session } : {}), ...extra }, JSON.stringify(body));
    const init = await send({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "cedar-in-privilege-lab", version: "0.1.0" } } });
    setup.push({ label: "initialize", status: init.status });
    if (init.sid) session = init.sid;
    if (init.status === 401 || init.status === 403) return { setup, failed: init };
    if (init.status >= 200 && init.status < 300) {
      const ack = await send({ jsonrpc: "2.0", method: "notifications/initialized" });
      setup.push({ label: "notifications/initialized", status: ack.status });
    }
    return { setup, failed: null };
  };

  for (const [index, step] of plan.steps.entries()) {
    const base = { index, tool: step.tool, method: step.method, tokenId: step.token, expected: step.expect, expectedText: EXPECT_TEXT[step.expect] };
    if (deadline.aborted) { steps.push({ ...base, observed: null, verdict: "not_run", matches: null, reason: `not run: the ${limits.totalMs / 1000} s run limit was reached`, note: null, trace: null }); continue; }
    let authorization; let requestHeaders = {}; let bearerLabel;
    if (plan.credential === "pf") {
      const tk = await getToken(plan.tokens.find((t) => t.id === step.token));
      if (!tk.ok) { steps.push({ ...base, observed: null, verdict: "not_run", matches: null, reason: "not run: no token", note: null, trace: null }); continue; }
      bearerLabel = bearerForDisplay("kept-on-server", () => tk.value);
      authorization = `Bearer ${tk.value}`;
    } else {
      bearerLabel = bearerForDisplay("kept-on-server", () => agentKey);
      authorization = `Bearer ${agentKey}`;
    }
    rpcId += 1;
    const rpc = step.method === "tools/list" ? { jsonrpc: "2.0", id: rpcId, method: "tools/list", params: {} } : { jsonrpc: "2.0", id: rpcId, method: "tools/call", params: { name: step.tool, arguments: step.args } };
    if (approvalId) requestHeaders = { [retryHeader]: approvalId };
    let answer = null; let setup = null; let netError = null;
    try {
      if (plan.credential === "agent-key" && !handshake) handshake = await handshakeFor();
      if (plan.credential === "agent-key") {
        setup = handshake.setup;
        answer = handshake.failed || await post(doorUrl, { "content-type": "application/json", accept: "application/json, text/event-stream", authorization, ...(session ? { "mcp-session-id": session, "mcp-protocol-version": PROTOCOL_VERSION } : {}), ...(approvalId ? { [retryHeader.toLowerCase()]: approvalId } : {}) }, JSON.stringify(rpc));
      } else {
        answer = await post(doorUrl, { "content-type": "application/json", accept: "application/json, text/event-stream", authorization }, JSON.stringify(rpc));
      }
    } catch (e) { netError = clean(failText(e), secrets, 200); }
    if (!answer) {
      const trace = mkTrace({ rpc, authorization: bearerLabel, requestHeaders, status: null, error: netError, tool: step.tool, setup, at: new Date().toISOString() });
      steps.push({ ...base, observed: "unreadable", verdict: step.expect === "info" ? "info" : "unreadable", matches: step.expect === "info" ? null : false, http: null, reason: `no answer: ${netError}`, note: "no answer, so this step says nothing about the policy", basis: "observed", trace });
      continue;
    }
    const body = parseMcpBody(answer.text);
    let cls = classifyReply({ status: answer.status, body, text: answer.text, expectId: rpcId });
    // A 403 on a retry with no pending text: the door refused the retry (the approval was rejected, expired or already used). Which layer answered is
    // not known, so none is claimed (the shared classifier would call it a grant refusal).
    if (approvalId && cls.observed === "refused-at-grant") cls = { observed: "retry-refused", basis: "observed", reason: "the door refused the retry: the approval was rejected, expired or already used (HTTP 403, no pending_approval text)" };
    const v = stepVerdict(step.expect, cls.observed, { toolError: cls.toolError, policy: step.policy });
    const trace = mkTrace({ rpc, authorization: bearerLabel, requestHeaders, status: answer.status, ct: answer.ct, rid: answer.rid, body, cls, tool: step.tool, setup, at: new Date().toISOString() });
    // What the reply itself said (a JSON-RPC error message), redacted: a rejected hold is recognised by its words, never assumed.
    const said = rpcError(body) && typeof rpcError(body).message === "string" && cls.observed !== "held" ? clean(rpcError(body).message, secrets, 200) : null;
    steps.push({
      ...base, observed: cls.observed, basis: cls.basis, http: answer.status, reason: clean(cls.reason, secrets, 240), verdict: v.verdict, matches: v.matches, note: v.note,
      ...(said ? { message: said } : {}), ...(approvalId && said && v.verdict === "does_not_match" && /reject|will not be held again/i.test(said) ? { rejected: true } : {}),
      ...(cls.held ? { held: { ...cls.held, instructionId: cls.held.instructionId && clean(cls.held.instructionId, secrets, 64), expiresAt: cls.held.expiresAt && clean(cls.held.expiresAt, secrets, 64), policyIds: cls.held.policyIds.map((p) => clean(p, secrets, 80)), reason: cls.held.reason && clean(cls.held.reason, secrets, 200) } } : {}),
      ...(step.method === "tools/list" && body?.result?.tools ? { tools: Array.isArray(body.result.tools) ? body.result.tools.map((t) => t && t.name).filter((n) => typeof n === "string").slice(0, 50).map((n) => clean(n, secrets, 80)) : null } : {}),
      trace
    });
  }

  const tokenFailed = tokens.find((t) => !t.ok);
  let verdict = runVerdict(steps);
  // A token that was never issued exercised no policy: that dominates (a step that ran before it stays shown).
  if (tokenFailed) verdict = "token_error";
  const held = steps.find((s) => s.held)?.held || null;
  const notes = [...new Set(steps.map((s) => s.note).filter(Boolean))];
  const heldAsExpected = steps.some((s) => s.verdict === "held" && s.matches === true);
  const result = {
    runId: nextRunId(), at, label: "real", source: "real", case: caseId, phase: approvalId ? "retry" : "run",
    verdict, matches: verdict === "matches" || (verdict === "held" && heldAsExpected),
    summary: verdict === "held" && !heldAsExpected ? SUMMARY.heldPending : SUMMARY[verdict], expected: plan.expected, notes,
    issuerOrigin: plan.credential === "pf" ? new URL(env.PF_ISSUER).origin : null, doorOrigin: door.origin,
    tokens, steps, partial: steps.some((s) => s.verdict === "not_run") || Boolean(tokenFailed),
    traceBasis: "Every decision in a real trace is observed (read from the reply) or inferred (read from its outcome), never checked: the real gateway reports no per-check detail.",
    ...(held ? { hold: { ...held, retryHeader: held.retryHeader || headerName(String(env.HOLD_RETRY_HEADER ?? "").trim()), canRetry: Boolean(held.instructionId && (held.retryHeader || headerName(String(env.HOLD_RETRY_HEADER ?? "").trim()))) } } : {}),
    ...(approvalId ? { retryOf: approvalId } : {}), ...(steps.some((x) => x.rejected) ? { rejected: true } : {}),
    // The first token's act, as the old probe reported it: the claim's shape and act.sub, never a token.
    act: tokens[0] ? tokens[0].actType : null, actSub: tokens[0] ? tokens[0].actSub : null
  };
  result.hops = hopsOfReal(result);
  return result;
}
