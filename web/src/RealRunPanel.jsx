import React, { useEffect, useRef, useState } from "react";
import { postJson, failureText, workspaceHeaders } from "./api.js";
import LabTrace from "./LabTrace.jsx";
import EvidenceColumn from "./agent-run/EvidenceColumn.jsx";
import useRevealedHops from "./agent-run/useRevealedHops.js";
import Json from "./components/JsonPane.jsx";
import { VERDICT_LABEL, kindTitle } from "./realKinds.js";

// The Real run panel: the evidence column while Mode is Real, for the case the Case list shows (a use case or a chat message runs it too). Four cases have a real counterpart (act.sub, scope, block, and the
// first step of the hold); the rest send nothing in Real and the panel says so, with the reason from /api/info. Everything drawn here is the server's own
// answer rendered as text: the bearer token never reaches the page (a label with its length stands in), and a verdict says "matches" or "does NOT
// match" what the case expects, never a pass banner.

const APPROVAL_ID = /^[A-Za-z0-9_.:-]{1,64}$/;
const when = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? String(iso || "") : d.toLocaleString(); };

function Verdict({ v, testId }) {
  return <span className={`chip real-verdict-chip verdict-${String(v).replace(/_/g, "-")}`} data-testid={testId}>{VERDICT_LABEL[v] || String(v).toUpperCase()}</span>;
}

function Tokens({ tokens }) {
  if (!tokens || tokens.length === 0) return <p className="hint" data-testid="real-no-token">No PingFederate token was asked for: this case calls the door with an agent key that stays on the server.</p>;
  return (
    <div data-testid="real-tokens">
      <h3>Token requests</h3>
      <p className="hint">The client credentials and the bearer stay on the server; only the length of the bearer and the claims this case needs are shown.</p>
      <ul className="real-token-list">
        {tokens.map((t) => (
          <li key={t.id} className="real-frame" data-testid={`real-token-${t.id}`}>
            <dl className="real-frame-body">
              <dt>Token</dt><dd>{t.id}</dd>
              <dt>Asked for scope</dt><dd><code>{t.scope}</code></dd>
              <dt>Answer</dt><dd>{t.ok ? `HTTP ${t.status}` : `${t.status ? `HTTP ${t.status}: ` : ""}${t.error || "no token"}`}</dd>
              <dt>Bearer</dt><dd><code data-testid={`real-bearer-${t.id}`}>{t.bearer || "none issued"}</code></dd>
              <dt>Scopes in it</dt><dd>{Array.isArray(t.scopes) && t.scopes.length ? t.scopes.join(" ") : "none"}</dd>
              <dt>act.sub</dt><dd>{t.actSub ? <code>{t.actSub}</code> : "none"}{t.actType ? <span className="hint"> (act is {t.actType})</span> : null}</dd>
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Frames({ steps }) {
  return (
    <ol className="real-frames" data-testid="real-frames">
      {(steps || []).map((s, i) => (
        <li key={i} className="real-frame" data-testid={`real-frame-${i + 1}`} data-verdict={s.verdict}>
          <div className="real-frame-head">
            <span className="real-frame-n" aria-hidden="true">{i + 1}</span>
            <strong>{s.tool}</strong>
            <span className="hint">{s.method}{s.tokenId ? ` with token ${s.tokenId}` : ""}</span>
            <Verdict v={s.verdict} testId={`real-frame-verdict-${i + 1}`} />
          </div>
          <dl className="real-frame-body">
            <dt>Expected</dt><dd data-testid={`real-frame-expected-${i + 1}`}>{s.expectedText}</dd>
            <dt>The door answered</dt>
            <dd data-testid={`real-frame-observed-${i + 1}`}>
              {s.observed ? s.observed : "nothing readable"}{s.http != null ? `, HTTP ${s.http}` : ""}
              {s.basis ? <span className="hint"> ({s.basis === "observed" ? "observed in the reply" : "inferred from the outcome"})</span> : null}
            </dd>
            {s.reason ? <><dt>Reason</dt><dd>{s.reason}</dd></> : null}
            {s.note ? <><dt>Note</dt><dd data-testid={`real-frame-note-${i + 1}`}>{s.note}</dd></> : null}
            {s.tools ? <><dt>Tools listed</dt><dd>{s.tools.join(", ")}</dd></> : null}
          </dl>
        </li>
      ))}
    </ol>
  );
}

function HoldBox({ result, onRetry, busy }) {
  const hold = result.hold;
  const [id, setId] = useState(hold ? hold.instructionId : "");
  useEffect(() => { setId(hold ? hold.instructionId : ""); }, [hold && hold.instructionId]);
  if (!hold) return null;
  const valid = APPROVAL_ID.test(id);
  return (
    <div className="real-hold" data-testid="real-hold">
      <h3>Held for a human</h3>
      <dl className="real-frame-body">
        <dt>Reply</dt><dd data-testid="hold-http">{hold.http != null ? `HTTP ${hold.http} ` : ""}pending_approval</dd>
        <dt>Instruction id</dt><dd><code data-testid="hold-id">{hold.instructionId}</code></dd>
        <dt>Expires</dt><dd data-testid="hold-expires">{hold.expiresAt ? when(hold.expiresAt) : "not stated"}</dd>
        <dt>Retry header</dt><dd data-testid="hold-header">{hold.retryHeader ? <code>{hold.retryHeader}</code> : "the door's reply named none"}</dd>
        {hold.policyIds && hold.policyIds.length ? <><dt>Policy ids</dt><dd><code>{hold.policyIds.join(", ")}</code></dd></> : null}
        {hold.reason ? <><dt>Reason</dt><dd>{hold.reason}</dd></> : null}
      </dl>
      <p data-testid="hold-instruction"><strong>Approve this on your phone or in the Privilege console.</strong> This page never approves and cannot: a person has to. When you have approved it, press Retry. The retry sends the same call once with the approval id in the header the door named. There is no automatic retry loop, and a hold that was rejected is not held again.</p>
      {hold.canRetry ? (
        <form className="real-retry" onSubmit={(e) => { e.preventDefault(); if (valid && !busy) onRetry(id); }}>
          <label htmlFor="retry-id">Approval id</label>
          <input id="retry-id" data-testid="retry-id" type="text" value={id} maxLength={64} spellCheck={false} autoComplete="off" onChange={(e) => setId(e.target.value.trim())} aria-describedby="retry-hint" />
          <button type="submit" className="primary" data-testid="retry-btn" disabled={busy || !valid}>Retry with approval id</button>
          <span id="retry-hint" className="hint">{valid ? "Sent in the header the door named." : "An approval id is 1 to 64 letters, digits or _ . : -"}</span>
        </form>
      ) : (
        <p className="hint" data-testid="retry-unavailable">Retry is not available from the page: the door's reply named no approval header. The owner can set HOLD_RETRY_HEADER (an X- header name) in .env.</p>
      )}
    </div>
  );
}

export function RealResult({ result, onRetry, busy }) {
  const [selected, setSelected] = useState(null);
  const hops = Array.isArray(result.hops) ? result.hops : [];
  const reveal = useRevealedHops({ hops, runKey: result.runId, holds: "terminal" });
  const decision = result.verdict === "held" ? { outcome: "HOLD", text: result.summary }
    : result.steps?.some((s) => s.observed === "refused-by-policy") ? { outcome: "DENY", text: result.summary }
      : result.verdict === "matches" ? { outcome: "PERMIT", text: result.summary } : null;
  const retry = result.phase === "retry";
  const exchanges = (result.steps || []).filter((s) => s.trace).map((s, i) => ({
    step: i + 1,
    title: `Frame ${i + 1}: ${s.method} ${s.tool}`,
    status: s.trace.response ? s.trace.response.status : null,
    trace: s.trace
  }));
  return (
    <div className="real-result" data-testid="real-result" data-verdict={result.verdict} aria-live="polite">
      <div className={`real-verdict verdict-box-${String(result.verdict).replace(/_/g, "-")}`} data-testid="real-verdict">
        <Verdict v={result.verdict} testId="real-verdict-chip" />
        <strong data-testid="real-summary">{result.summary}</strong>
        {retry && <span className="chip basis-partial" data-testid="real-phase">retry with approval id</span>}
        {result.partial && <span className="chip basis-unmeasured" data-testid="real-partial">partial: the run stopped early</span>}
        {result.rejected && <span className="chip verdict-does-not-match" data-testid="real-rejected">rejected: not held again</span>}
      </div>
      <p><strong>What this case expects:</strong> <span data-testid="real-expected">{result.expected}</span></p>
      {Array.isArray(result.notes) && result.notes.length > 0 && (
        <ul className="real-notes" data-testid="real-notes">{result.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
      )}
      <p className="hint" data-testid="real-meta">
        {result.issuerOrigin ? `Token from ${result.issuerOrigin}` : "No PingFederate token"}, door {result.doorOrigin} · {when(result.at)} · one observation from this run
        {result.actSub ? ` · act.sub = ${result.actSub}` : ""}
      </p>
      {hops.length > 0 && (
        <div className="real-evidence" data-testid="real-evidence">
          <p className="hint"><span className="chip real-kind kind-real">REAL</span> Observed replies and redacted records from this one run; the policy depiction is not a separate gateway report.</p>
          <EvidenceColumn
            hops={hops} shown={reveal.shown} selected={selected} onSelect={setSelected}
            onCloseDetail={() => setSelected(null)} decision={decision} started={true}
            JsonView={Json} runKey={result.runId} holds="terminal" onReplay={reveal.replay}
            views={["sequence", "reel", "topology", "tokens", "flow"]}
            onSkip={reveal.skip} working={reveal.playing} flowControls={false}
          />
        </div>
      )}
      <Tokens tokens={result.tokens} />
      <h3>The frames, in order</h3>
      <Frames steps={result.steps} />
      <HoldBox result={result} onRetry={onRetry} busy={busy} />
      {exchanges.length > 0 && <LabTrace source="real" exchanges={exchanges} />}
      {result.traceBasis && <p className="hint" data-testid="real-trace-basis">{result.traceBasis}</p>}
    </div>
  );
}

// Props: `caseInfo` is this case's record from /api/info (id, n, title, real, available, reason). `resetKey` changes when the page was reset.
// `incoming` is a result the chat just got (taken once: `onTaken`); `busyCase` is the case the chat has a request out for; `onCalling` tells the page
// when this panel's own request is out, so the chat does not send a second one.
export default function RealRunPanel({ caseInfo, resetKey = 0, incoming = null, busyCase = null, onTaken = null, onCalling = null }) {
  const [byCase, setByCase] = useState({});
  const [calling, setCalling] = useState(null);   // the case this panel's own request is for
  const [error, setError] = useState(null);
  const gen = useRef(0);
  const id = caseInfo && caseInfo.id;
  const running = Boolean(id) && (calling === id || busyCase === id);
  const anyOut = calling !== null || busyCase !== null;   // one real run at a time, whoever started it

  // The last real runs of this workspace (they survive a page reload; Reset clears them).
  useEffect(() => {
    let live = true;
    fetch("/api/real/last", { headers: workspaceHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (live && d && d.byCase) setByCase((m) => ({ ...d.byCase, ...m })); })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  useEffect(() => { if (resetKey) { gen.current += 1; setByCase({}); setError(null); setCalling(null); } }, [resetKey]);
  useEffect(() => { setError(null); }, [id]);
  // Taken once: a result kept by the page would come back on the next mount and cover a newer one.
  useEffect(() => { if (incoming && incoming.case) { setByCase((m) => ({ ...m, [incoming.case]: incoming })); setError(null); if (onTaken) onTaken(); } }, [incoming]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (onCalling) onCalling(calling !== null); }, [calling]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (onCalling) onCalling(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const call = async (url, body) => {
    const mine = ++gen.current;
    setCalling(url === "/api/real/hold/retry" ? "hold" : body.case); setError(null);
    const r = await postJson(url, body);
    if (mine !== gen.current) return;   // a Reset took over while the call was out: its reply never lands
    setCalling(null);
    if (r.status === 200 && r.body && r.body.verdict) setByCase((m) => ({ ...m, [r.body.case]: r.body }));
    else setError(`${r.body && r.body.error ? `${r.body.error}: ` : ""}${failureText(r.status, r.body)}`);
  };

  if (!caseInfo) return null;
  const result = byCase[id] || null;
  const kind = kindTitle(caseInfo);
  const simulated = caseInfo.real === "simulated";

  return (
    <section className="card real-run" data-testid="real-run" data-kind={caseInfo.real} aria-label="Real run">
      <h2>
        Real run: case {caseInfo.n}, {caseInfo.title}
        <span className={`chip real-kind kind-${caseInfo.real}`} data-testid="real-kind">{kind}</span>
      </h2>
      {simulated ? (
        <p data-testid="real-simulated-reason">
          This case has no real counterpart yet, so nothing is sent for it while Mode is Real. Switch Mode to Mock to see it simulated. {caseInfo.reason}
        </p>
      ) : !caseInfo.available ? (
        <p data-testid="real-unavailable-reason">Real is not available for this case: {caseInfo.reason}</p>
      ) : (
        <>
          {caseInfo.real === "owner-completes" ? (
            <p data-testid="real-intro">
              Makes ONE call on the live hold door with the agent key kept in the local .env, and shows the reply: HTTP 403 pending_approval with an instruction id, an expiry and the retry header.{" "}
              <strong>The click creates a real hold on the live door and sends a PingID push to the approver, once per cooldown.</strong> The owner approves on their phone or in the console; the page never approves, it only retries with the approval id. Only this button mints a hold: a use case or a typed message never does.
            </p>
          ) : (
            <p data-testid="real-intro">
              Sends read-only calls only to the live PingFederate and door named in the local .env and shows what each answered, next to what this case expects. Nothing is created, changed or deleted on the tenant. A use case button, a picked prompt or a typed message in the chat runs this too.
            </p>
          )}
          <button type="button" className="primary" data-testid="real-run-btn" onClick={() => call("/api/real/run", { case: id })} disabled={anyOut}>
            {running ? "Calling the live door…" : caseInfo.real === "owner-completes" ? "Mint the hold on the live door" : "Run on the live door"}
          </button>
          {running && <span className="hint" data-testid="real-running"> Up to 25 seconds; one real run at a time.</span>}
        </>
      )}
      {error && <div className="real-error" role="alert" data-testid="real-error">The real call did not run: {error}</div>}
      {!simulated && result && !running && <RealResult result={result} busy={anyOut} onRetry={(approvalId) => call("/api/real/hold/retry", { instructionId: approvalId })} />}
      {!simulated && caseInfo.available && !result && !running && !error && <p className="hint" data-testid="real-empty">No real run of this case yet in this workspace.</p>}
    </section>
  );
}
