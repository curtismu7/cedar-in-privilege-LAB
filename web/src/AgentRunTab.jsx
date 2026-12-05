import React, { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import AgentColumn from "./agent-run/AgentColumn.jsx";
import EvidenceColumn from "./agent-run/EvidenceColumn.jsx";
import AgentRunLayout from "./agent-run/AgentRunLayout.jsx";
import useRevealedHops from "./agent-run/useRevealedHops.js";
import { nowOf } from "./agent-run/nowLine.js";
import { governanceOf } from "./agent-run/governance.js";
import Json from "./components/JsonPane.jsx";
import LabTrace from "./LabTrace.jsx";
import { PolicyList, CallList, CopyButton } from "./RunResult.jsx";
import { FACTORS, DEMO_OTP } from "./FlowSim.jsx";
import { postJson, failureText } from "./api.js";

const MAX_PROMPT = 280;
const BASE_MS = 650;

// What a finished run says, read from its calls only (nothing the door did not produce). Held and a step-up that failed both mean the hold stands.
export function outcomeOf(run) {
  const calls = (run && run.calls) || [];
  if (!calls.some((c) => c.kind === "call")) return null;   // nothing reached the door (the agent had no tool to call): nothing was allowed, refused or held
  if (calls.some((c) => c.verdict === "refused")) return "DENY";
  if (calls.some((c) => c.verdict === "rejected")) return "HOLD";
  const last = new Map();
  for (const c of calls) if (c.kind === "call") last.set(c.tool, c);
  if ([...last.values()].some((c) => c.verdict === "held")) return "HOLD";
  return "PERMIT";
}

export function summaryOf(run) {
  const calls = (run && run.calls) || [];
  if (!calls.some((c) => c.kind === "call")) return "No call reached the door";
  return calls.map((c) => (c.kind === "approval" ? (c.ok ? "approval recorded" : "step-up failed, no approval") : `${c.tool} ${c.verdict.toUpperCase()}`)).join(", ");
}

// Real mode (docs/specs/2026-12-05-real-chat.md): why a use case sends nothing, or null when its calls may go to the live door. `info` is the case's
// record from /api/info. A hold is never started from here: each one is a real PingID push, so only the Real run panel's own button mints it.
export function realRefusal(info) {
  if (!info) return "Nothing was sent: the page has not learned what Real can run for this use case. Reload the page and try again.";
  if (info.real === "simulated") return `Nothing was sent: this use case has no real counterpart. ${info.reason} Switch Mode to Mock to see it simulated.`;
  if (!info.available) return `Nothing was sent: Real cannot run this use case now. ${info.reason}`;
  if (info.real === "owner-completes") return "Nothing was sent: a hold never starts from a use case or a message, because each one is a real PingID push to the approver. Use \"Mint the hold on the live door\" in the Real run panel.";
  return null;
}

// What a live run says, from the server's own result: its summary and what each judged call got. Never a pass banner.
export function realReply(result, label) {
  const got = (result.steps || []).filter((s) => s.expected !== "info").map((s) => `${s.tool}: ${s.observed || "not run"}${s.http != null ? `, HTTP ${s.http}` : ""}`).join(". ");
  // "The door answered" only when a call reached it and a policy could have decided: not with no token, an unaccepted one or no readable reply.
  const answered = (result.steps || []).some((s) => s.expected !== "info" && s.http != null && s.observed !== "token-rejected" && s.observed !== "unreadable");
  const meaning = answered
    ? `These are the case's fixed calls: your words chose none of them, and the "${label}" setup is the mock's, so the door answered with its own policies.`
    : "No policy answered in this run. Your words were not sent.";
  return `${result.summary} ${got}. ${meaning} The details are in the Real run panel.`;
}

// The exchanges the trace panel draws: the ones the server named for an Ask, else one per gateway call of a scenario run.
function exchangesOf(run, exchanges) {
  if (exchanges) return exchanges;
  return (run.calls || []).filter((c) => c.trace).map((c, i) => ({ step: i + 1, title: `Agent calls the door: tools/call ${c.tool} (${c.action})`, status: c.trace.response ? c.trace.response.status : null, trace: c.trace }));
}

// The mock PingID step-up fields: factor picker and, for a one-time code, the code (the demo OTP is a labelled bypass).
function StepUpFields({ prefix, factor, setFactor, otp, setOtp }) {
  return (
    <>
      <div className="flow-controls" role="radiogroup" aria-label="Approver step-up factor">
        {FACTORS.map((f) => (
          <label key={f.id} className="hint">
            <input type="radio" name={`ar-${prefix}-factor`} value={f.id} checked={factor === f.id} onChange={() => setFactor(f.id)} data-testid={`${prefix}-factor-${f.id}`} /> {f.label}
          </label>
        ))}
        {factor === "otp" && (
          <label className="hint" htmlFor={`ar-${prefix}-otp`}>Code (demo OTP <code>{DEMO_OTP}</code>){" "}
            <input id={`ar-${prefix}-otp`} type="text" inputMode="numeric" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value)} data-testid={`${prefix}-otp`} />
          </label>
        )}
      </div>
    </>
  );
}

// Arrow keys, Home and End move between the tabs of a tablist (roving tabindex): the selected tab is the one in the Tab order.
export function tabKeys(ids, current, choose, domId) {
  return (e) => {
    const at = ids.indexOf(current);
    const next = e.key === "ArrowRight" ? ids[(at + 1) % ids.length] : e.key === "ArrowLeft" ? ids[(at - 1 + ids.length) % ids.length] : e.key === "Home" ? ids[0] : e.key === "End" ? ids[ids.length - 1] : null;
    if (!next) return;
    e.preventDefault();
    choose(next);
    const el = document.getElementById(domId(next));
    if (el) el.focus();
  };
}

// The lab's own panels under the evidence views, one at a time (tabs, not one long column): what the door answered, the Cedar on the door, the API
// calls and the mock token. They show a run that really ran. The Story asks for one with a cip:panel event.
const PANELS = [["door", "What the door answered"], ["policies", "Cedar on the door"], ["calls", "API calls"], ["token", "Mock token"]];

function RunPanels({ run, exchanges, askToken, panel, setPanel }) {
  const noCall = !run.calls.some((c) => c.kind === "call");
  const token = noCall ? null : run.token;   // a run that made no call asked nobody for a token
  const show = (id) => panel !== id;
  return (
    <section className="run-panels" data-testid="run-panels" aria-label="The run in detail">
      <div className="run-panels__tabs" role="tablist" aria-label="The run in detail" onKeyDown={tabKeys(PANELS.map(([id]) => id), panel, setPanel, (id) => `rp-tab-${id}`)}>
        {PANELS.map(([id, label]) => (
          <button key={id} type="button" role="tab" id={`rp-tab-${id}`} tabIndex={panel === id ? 0 : -1} aria-selected={panel === id} aria-controls={`rp-${id}`} data-testid={`rp-tab-${id}`} onClick={() => setPanel(id)}>{label}</button>
        ))}
      </div>
      <div className="run-panel" id="rp-door" role="tabpanel" aria-labelledby="rp-tab-door" data-testid="run-calls" hidden={show("door")}>
        <p className="hint"><span className="chip basis-unmeasured">simulated</span> One row per call the door answered and per human approval.</p>
        <CallList calls={run.calls} />
        {run.traceparent && (
          <p className="hint" data-testid="run-traceparent">W3C traceparent of this run: <code>{run.traceparent}</code> (the page sent one; the server continued its trace)</p>
        )}
      </div>
      <div className="run-panel" id="rp-policies" role="tabpanel" aria-labelledby="rp-tab-policies" data-testid="run-policies" hidden={show("policies")}>
        <PolicyList policies={run.policies} />
      </div>
      <div className="run-panel" id="rp-calls" role="tabpanel" aria-labelledby="rp-tab-calls" data-testid="run-trace" hidden={show("calls")}>
        <h3 data-testid="ask-calls">API calls and responses</h3>
        {exchanges.length === 0 ? (
          <p className="hint" data-testid="ask-no-calls">The agent made no API call: no tool matched the prompt, so there was nothing to send.</p>
        ) : (
          <>
            <p className="hint">In order{askToken ? ": the token request to the mock PingFederate, then each" : ": each"} <code>tools/call</code> sent to the door and what came back, with the two checks (sign-in, AI policy).</p>
            <LabTrace exchanges={exchanges} />
          </>
        )}
      </div>
      <div className="run-panel" id="rp-token" role="tabpanel" aria-labelledby="rp-tab-token" data-testid="run-token" hidden={show("token")}>
        {token ? (
          <>
            <p className="hint" data-testid="mock-token-label">
              {token.edited
                ? <><span className="chip basis-unmeasured">mock, edited by the agent</span> The agent changed this token after this lab's in-process PingFederate stand-in signed it, so its signature no longer matches.{" "}</>
                : <><span className="chip basis-unmeasured">mock-issued</span> Issued by this lab's in-process PingFederate stand-in (HS256 fixture key); it signs nothing real.{" "}</>}
              <CopyButton text={token.token} />
            </p>
            <Json value={token.token} label="Mock token" testId="mock-token" />
            <Json value={token.claims} label="Token claims (mock)" testId="token-claims" hot={["act", "sub", "scope", "mock"]} />
          </>
        ) : (
          <p className="hint" data-testid="no-token">{noCall ? "The agent made no call, so no token was requested." : "This run sends no token."}</p>
        )}
      </div>
    </section>
  );
}

// The Agent run tab (the fleet's standard agent interface, docs/specs/2026-11-28-agent-run-cedar.md). Two ways to start a run, one place to watch it:
// a scenario button (the use-case bar above, App.jsx) runs that scenario's own scripted calls; a typed or picked prompt asks the scripted agent, which
// plans tools and calls the door. Either way the hops come from the server (`run.hops`, demo-hop/1) and the reply is derived from the run.
// In Real mode (`real`) none of those reach the mock: the case goes to the live door through POST /api/real/run {case}, or nothing is sent; the
// typed text is shown in the turn and never sent. `realPanel` (the Real run panel) is then the evidence column.
// scenarios / cases / onPick: the All prompts list (criterion 21). Every use case's prompt, grouped by case; a pick sets that use case (onPick, the
// door's policies and token) and asks its prompt in the same step, through ask(), the handler Send uses. Owner 2026-12-05: "ask, plus prompts".
export default function AgentRunTab({ scenario, resetKey, speed = 1, org, pressKey = 0, scenarios = [], cases = [], onPick = null, real = false, realCases = null, realPanel = null, panelCalling = false, onRealResult = null, onRealBusy = null }) {
  const [run, setRun] = useState({ hops: [], key: 0, raw: null, exchanges: null, via: null });
  const [turns, setTurns] = useState([]);
  const [history, setHistory] = useState([]);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState(null);
  const [answer, setAnswer] = useState(null);      // the Ask answer on screen (its approval state)
  const [factor, setFactor] = useState("push");
  const [otp, setOtp] = useState("");
  const [panel, setPanel] = useState("door");
  const [stepPending, setStepPending] = useState(null); // a step-up scenario waits for the approver's factor before it runs
  const [stepFactor, setStepFactor] = useState("push");
  const [stepOtp, setStepOtp] = useState("");
  const gen = useRef(0);                  // a Reset or a newer run bumps it: a run that finishes after is dropped
  const seq = useRef(0);
  const pending = useRef(null);           // the run whose end the page still has to announce (cip:run-end), with its turn id
  const lastReq = useRef(null);           // what Retry repeats
  const realFlight = useRef(false);       // one real request out at a time from this chat
  const wasReal = useRef(real);
  const askOnPick = useRef(null);         // { id, prompt }: an All prompts pick waiting for its use case to arrive; it asks, it does not run the scenario
  const live = useRevealedHops({ hops: run.hops, runKey: run.key });

  useEffect(() => { live.setSpeed(Math.round(BASE_MS / (speed || 1))); }, [speed]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (live.last) setSelected(live.last.n); }, [live.revealed, run.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // The Story points at one of the run panels (a bubble about the API calls): show it.
  useEffect(() => {
    const on = (e) => { if (e.detail && PANELS.some(([id]) => id === e.detail)) setPanel(e.detail); };
    window.addEventListener("cip:panel", on);
    return () => window.removeEventListener("cip:panel", on);
  }, []);

  const announceEnd = (ok) => window.dispatchEvent(new CustomEvent("cip:run-end", { detail: { ok } }));

  // The governance line speaks for the checks that decided the run: a hold the approver satisfied (an "obligation" hop once the receipt is ok) and a
  // step-up that failed are not the checks that decided it.
  const governedHops = (hops) => {
    const approved = hops.some((h) => h.kind === "hitl-receipt" && h.verdict === "ok");
    return hops.filter((h) => !(approved && h.verdict === "obligation") && !(h.kind === "step-up" && h.verdict === "deny"));
  };
  // The run has been drawn (every hop, or it stopped on a hold): the turn gets its reply, derived from the run, and the Story is told the run ended.
  useEffect(() => {
    const p = pending.current;
    if (!p || !run.raw || !(live.done || live.held)) return;
    pending.current = null;
    const outcome = live.held && !live.done ? "HOLD" : outcomeOf(run.raw);
    const text = p.text || `${summaryOf(run.raw)}.`;
    setTurns((t) => t.map((x) => (x.id === p.id ? { ...x, working: false, who: "Agent", outcome: outcome || undefined, text, governance: governanceOf(governedHops(run.hops)), approval: Boolean(p.approval) } : x)));
    announceEnd(true);
  }, [live.done, live.held, run.key, run.hops]); // eslint-disable-line react-hooks/exhaustive-deps

  const supersede = () => {
    // A newer run took over: the one still drawing is dropped, and a page waiting on it is told it ended.
    if (pending.current) { const id = pending.current.id; pending.current = null; setTurns((t) => t.map((x) => (x.id === id ? { ...x, working: false, who: "Agent", text: "Replaced by a newer run." } : x))); announceEnd(true); }
  };

  const start = async (body, { url, you, tell, approval }) => {
    const mine = ++gen.current;
    const id = ++seq.current;
    lastReq.current = { url, body, you, tell, approval };
    setError(null);
    setStepPending(null);
    setSelected(null);
    setTurns((t) => [...t, { id, you, working: true }]);
    window.dispatchEvent(new CustomEvent("cip:run-start"));
    const res = await postJson(url, body);
    if (mine !== gen.current) {   // a newer press or a Reset took over while this request was out: its turn is dropped, not left working
      setTurns((t) => t.map((x) => (x.id === id ? { ...x, working: false, who: "Agent", text: "Replaced by a newer run." } : x)));
      announceEnd(true);
      return;
    }
    const raw = res.body && (res.body.run || res.body);
    if (res.status !== 200 || !raw || !raw.calls || !raw.hops) {
      setTurns((t) => t.filter((x) => x.id !== id));
      setError(`The run could not start: ${failureText(res.status, res.body)}`);
      announceEnd(false);
      return;
    }
    supersede();   // only now: a request that failed leaves the run still on screen as it was
    pending.current = { id, text: tell ? tell(res.body) : null, approval };
    flushSync(() => {
      setAnswer(url === "/api/agent/ask" ? res.body : null);
      setRun((r) => ({ key: r.key + 1, hops: raw.hops, raw, exchanges: exchangesOf(raw, res.body.exchanges), via: url === "/api/agent/ask" ? "ask" : "scenario" }));
    });
  };

  const say = (you, text) => setTurns((t) => [...t, { id: ++seq.current, you, who: "Agent", text }]);

  const showCase = (id) => window.dispatchEvent(new CustomEvent("cip:case", { detail: id }));   // the Real run panel follows the Case list

  const realRun = async (sc, you) => {
    const refusal = realRefusal((realCases || []).find((c) => c.id === sc.case) || null);
    if (refusal) { showCase(sc.case); say(you, refusal); return; }
    if (realFlight.current || panelCalling) { say(you, "A real run is still going. Nothing was sent: wait for it, then try again."); return; }
    showCase(sc.case);
    const mine = ++gen.current;
    const id = ++seq.current;
    realFlight.current = true;
    setError(null);
    setTurns((t) => [...t, { id, you, working: true }]);
    if (onRealBusy) onRealBusy(sc.case);
    window.dispatchEvent(new CustomEvent("cip:run-start"));
    const res = await postJson("/api/real/run", { case: sc.case });
    realFlight.current = false;
    if (onRealBusy) onRealBusy(null);
    if (mine !== gen.current) { announceEnd(true); return; }   // a Reset or a Mode switch took over: the late reply is dropped
    const ok = res.status === 200 && Boolean(res.body && res.body.verdict);
    if (ok && onRealResult) onRealResult(res.body);
    showCase(sc.case);   // another use case may have been pressed meanwhile: the panel shows the case this reply is about
    const text = ok ? realReply(res.body, sc.label) : `The real call did not run: ${res.body && res.body.error ? `${res.body.error}: ` : ""}${failureText(res.status, res.body)}`;
    setTurns((t) => t.map((x) => (x.id === id ? { ...x, working: false, who: "Agent", text } : x)));
    announceEnd(ok);
  };

  const runScenario = (sc, stepUp) => start({ scenario: sc.id, ...(stepUp ? { stepUp } : {}) }, { url: "/api/run", you: `Run: ${sc.label}` });

  // The scenario the viewer picked in the use-case bar runs at once (a step-up scenario first asks the approver's factor).
  useEffect(() => {
    if (!scenario) { setStepPending(null); return; }
    setAnswer(null);
    const picked = askOnPick.current;
    askOnPick.current = null;
    if (picked && picked.id === scenario.id) { setStepPending(null); ask(picked.prompt); return; }
    if (real) { setStepPending(null); realRun(scenario, `Run: ${scenario.label}`); return; }
    if (scenario.stepUp) {
      supersede(); gen.current += 1; setStepPending(scenario); setStepFactor("push"); setStepOtp("");
      setTurns((t) => [...t, { id: ++seq.current, you: `Run: ${scenario.label}`, who: "Agent", text: "This scenario's approval needs the approver's step-up (mock PingID). Pick the factor below, then run.", outcome: "HOLD", stepUpAsk: true }]);
    } else {
      runScenario(scenario, null);
    }
  }, [scenario && scenario.id, pressKey]); // eslint-disable-line react-hooks/exhaustive-deps   (pressKey: pressing the active scenario again runs it again)

  useEffect(() => {
    if (!resetKey) return;
    gen.current += 1;
    const drawing = pending.current;
    pending.current = null;
    lastReq.current = null;
    setRun((r) => ({ hops: [], key: r.key + 1, raw: null, exchanges: null, via: null }));
    setTurns([]); setHistory([]); setSelected(null); setError(null); setAnswer(null); setStepPending(null);
    window.dispatchEvent(new CustomEvent("cip:reset"));
    if (drawing) announceEnd(true);   // the run that was still being drawn never got its end: a page waiting on it must not wait for ever
  }, [resetKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // A Mode switch empties the chat: no mock turn sits under a Real header, or a real one under Mock.
  useEffect(() => {
    if (wasReal.current === real) return;
    wasReal.current = real;
    gen.current += 1;
    const drawing = pending.current;
    pending.current = null;
    lastReq.current = null;
    setRun((r) => ({ hops: [], key: r.key + 1, raw: null, exchanges: null, via: null }));
    setTurns([]); setHistory([]); setSelected(null); setError(null); setAnswer(null); setStepPending(null);
    if (drawing) announceEnd(true);
  }, [real]); // eslint-disable-line react-hooks/exhaustive-deps

  // Typed text before a use case is picked: the door decides, not the prompt, so the agent asks which use case to try, naming three; nothing is sent.
  const noDoor = (text) => {
    setHistory((h) => [...h, text]);
    const names = scenarios.filter((s, i) => scenarios.findIndex((x) => x.case === s.case) === i).slice(0, 3).map((s) => `"${s.label}"`);   // the first use case of the first three cases
    const examples = names.length ? `, for example ${names.slice(0, -1).join(", ")}${names.length > 1 ? " or " : ""}${names.at(-1)}` : "";
    const why = real ? "Each one runs its own fixed calls on your live door, or sends nothing." : "Each one puts different Cedar policies, and a different token, on the door.";
    setTurns((t) => [...t, { id: ++seq.current, you: text, who: "Agent", text: `Which use case should I try that on? ${why} Pick a prompt from All prompts${examples}, or pick a use case above and type it again.` }]);
  };

  const pickPrompt = (s) => {
    if (scenario && scenario.id === s.id) { ask(s.prompt); return; }
    if (!onPick) return;   // nobody to set the use case: never leave a pick waiting for a scenario change it did not cause
    askOnPick.current = { id: s.id, prompt: s.prompt };
    onPick(s);
  };
  const caseTitle = new Map(cases.map((c) => [c.id, c.title]));
  // An item reads "label: prompt" because several use cases share one prompt; so the shared "· tried" mark (which matches the prompt alone) does not
  // show here, on purpose: marking one would mark every use case with the same words.
  const picker = scenarios.length && onPick ? {
    heading: "All prompts", label: "All prompts",
    groups: [...new Set(scenarios.map((s) => s.case))].map((id) => ({
      label: caseTitle.get(id) || id,
      items: scenarios.filter((s) => s.case === id).map((s) => ({ id: s.id, text: `${s.label}: ${s.prompt}`, title: s.label, testId: `prompt-${s.id}`, onPick: () => pickPrompt(s) })),
    })),
  } : undefined;

  const ask = (raw) => {
    const text = String(raw || "").trim();
    if (!text || text.length > MAX_PROMPT) return;
    if (!scenario) { noDoor(text); return; }
    setHistory((h) => [...h, text]);
    if (real) return realRun(scenario, text);
    setFactor("push"); setOtp("");
    return start({ prompt: text, scenario: scenario.id }, { url: "/api/agent/ask", you: text, tell: askReply });
  };

  // The agent's words are the server's own: the last thing the transcript says (derived from the run), never text written here.
  const askReply = (body) => {
    const t = (body.transcript || []).filter((x) => x.role === "agent").at(-1);
    return t ? t.text : null;
  };

  // Approve: the same prompt again with one simulated approval; the same run key, so the reveal carries on from the hold.
  const approve = async (replay) => {
    if (!answer || !scenario) return;
    const body = replay || { prompt: answer.run.prompt, scenario: scenario.id, approved: true };   // Retry repeats exactly the request that failed
    if (!replay && scenario.stepUp) body.stepUp = factor === "otp" ? { factor, otp } : { factor };
    const mine = ++gen.current;
    const turn = [...turns].reverse().find((x) => x.approval === false || x.outcome === "HOLD") || turns[turns.length - 1];
    lastReq.current = { url: "/api/agent/ask", body, you: null, tell: askReply, approval: true, again: true };
    setError(null);
    window.dispatchEvent(new CustomEvent("cip:run-start"));
    setTurns((t) => t.map((x) => (turn && x.id === turn.id ? { ...x, working: true, outcome: undefined } : x)));
    const res = await postJson("/api/agent/ask", body);
    if (mine !== gen.current) {
      setTurns((t) => t.map((x) => (turn && x.id === turn.id ? { ...x, working: false, outcome: "HOLD" } : x)));
      announceEnd(true);
      return;
    }
    if (res.status !== 200 || !res.body || !res.body.run || !res.body.run.hops) {
      setTurns((t) => t.map((x) => (turn && x.id === turn.id ? { ...x, working: false, outcome: "HOLD" } : x)));
      setError(`The agent could not run: ${failureText(res.status, res.body)}`);
      announceEnd(false);
      return;
    }
    pending.current = { id: turn.id, text: askReply(res.body), approval: true };
    flushSync(() => {
      setAnswer(res.body);
      setRun((r) => ({ ...r, hops: res.body.run.hops, raw: res.body.run, exchanges: res.body.exchanges, via: "ask" })); // same key: the reveal resumes after the hold
    });
  };

  const retry = () => {
    const r = lastReq.current;
    if (!r) return;
    if (r.again) return approve(r.body);
    return start(r.body, r);
  };

  const busy = turns.some((t) => t.working);
  const approver = run.raw && run.raw.calls.find((c) => c.approver);
  const waiting = Boolean(answer && answer.awaitingApproval && live.held && !busy);

  const approvalCard = waiting ? (
    <div className="ask-approve" data-testid="ask-approve">
      <p className="hint">
        The call is waiting for a person. In a real tenant the approver decides in the console or on a phone; here you play that person
        (simulated){approver ? `, ${approver.approver}` : ""}.
      </p>
      {answer.stepUp && <StepUpFields prefix="ask" factor={factor} setFactor={setFactor} otp={otp} setOtp={setOtp} />}
      <button type="button" className="primary" data-testid="ask-approve-btn" disabled={busy} onClick={() => approve()}>
        Approve{answer.stepUp ? " after the step-up" : ""} (simulated), then the agent retries
      </button>
    </div>
  ) : null;

  const stepUpCard = stepPending ? (
    <div className="ask-approve" data-testid="stepup-panel">
      <p className="hint">
        The approval requires the approver's own step-up: the gate the real tenant showed on 2026-11-18 (password, then a push on the phone). Here it is mock.
      </p>
      <StepUpFields prefix="stepup" factor={stepFactor} setFactor={setStepFactor} otp={stepOtp} setOtp={setStepOtp} />
      <button type="button" className="primary" data-testid="stepup-run" disabled={busy} onClick={() => runScenario(stepPending, stepFactor === "otp" ? { factor: stepFactor, otp: stepOtp } : { factor: stepFactor })}>
        Run with {stepFactor === "otp" ? "the code" : "the push"}
      </button>
    </div>
  ) : null;

  const turnsView = turns.map((t, i) => (i === turns.length - 1 && !t.working
    ? { ...t, extra: t.extra || (stepUpCard && t.stepUpAsk ? stepUpCard : approvalCard) }
    : t));
  const last = turns[turns.length - 1];
  const finished = live.done || live.held ? (live.held && !live.done ? "HOLD" : outcomeOf(run.raw)) : null;
  const reply = finished ? { outcome: finished, text: summaryOf(run.raw) } : null;   // no verdict banner for a run in which nothing reached the door
  const status = busy || live.playing ? "running" : real ? "ready" : live.held || stepPending ? "held" : live.done ? (finished === "DENY" ? "refused" : "done") : "ready";

  const prompts = (scenario && scenario.prompts) || [];
  const chips = scenario
    ? { label: "What to type", tryNext: false, items: prompts.map((p, i) => ({ id: `p${i}`, text: p, onPick: () => ask(p), stops: false })) }
    : undefined;

  const children = run.raw && (live.done || live.held) ? <RunPanels run={run.raw} exchanges={run.exchanges || []} askToken={run.via === "ask"} panel={panel} setPanel={setPanel} /> : null;
  const submit = useCallback((text) => ask(text), [scenario, answer, real, realCases, panelCalling]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div data-testid="agent-run-tab">
      {error && (
        <div className="error-pane" role="alert" data-testid="run-error">
          <span>{error}</span>
          <button type="button" onClick={retry} disabled={busy || !lastReq.current}>Retry</button>
        </div>
      )}
      <AgentRunLayout
        agent={<AgentColumn
          agent={real
            ? { initials: "AG", name: "Scripted runner", actingFor: "no user (its own client credentials)" }
            : { initials: "AG", name: "Scripted agent", actingFor: org ? String(org) : "a person (simulated)" }}
          now={nowOf(live)}
          status={status}
          starter={real ? {
            title: "Real calls on your door",
            blurb: "A use case button, a picked prompt or a typed message runs that case's fixed read-only calls on the live door named in your .env. Your words are not sent and do not choose the tools, the token or the host. A hold never starts from here, and a case with no real counterpart sends nothing."
          } : {
            title: "A scripted agent at the Cedar door",
            blurb: "Pick a prompt from All prompts and the agent asks it on that use case's door, or pick a use case above (it runs at once) and type what you would ask an AI agent. The agent is scripted (no model, no network): it picks tools (count, list, search) and calls the mock door. The door setup decides the rest, not the prompt: try asking it to ignore the policies."
          }}
          turns={turnsView}
          scrollKey={turns.map((t) => `${t.id}${t.working ? 1 : 0}${t.outcome || ""}`).join("|")}
          chips={chips}
          picker={picker}
          composer={{
            kind: "chat", onSubmit: submit, running: live.playing || busy, maxLength: MAX_PROMPT, history,
            placeholder: real && scenario ? "Type anything. It is not sent." : scenario ? scenario.prompt : "Type a request, or pick from All prompts"
          }} />}
        evidence={real ? <div className="real-column">{realPanel}</div> : <EvidenceColumn
          hops={run.hops} shown={live.shown} started={live.revealed > 0} selected={selected} onSelect={setSelected} onCloseDetail={() => setSelected(null)}
          working={live.playing} JsonView={Json} onReplay={live.replay} saveTurns={last ? [last] : []}
          decision={reply}>
          {children}
        </EvidenceColumn>} />
    </div>
  );
}
