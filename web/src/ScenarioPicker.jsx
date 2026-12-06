import React, { useEffect, useState } from "react";
import { kindTitle, kindNote } from "./realKinds.js";

const BASIS = {
  "matches-measured": { cls: "basis-measured", text: "outcome matches the real run (2026-11-16)" },
  simulated: { cls: "basis-unmeasured", text: "simulated, not measured" }
};

// The cases, each a few scenarios. In Mock every button runs one scenario against the mock door; in Real it runs the case on the live door, or sends nothing. A case says where its shape came from
// (measured, console text or UNVERIFIED) and where its real counterpart runs; the page never says a simulated case was measured.
// ONE case is shown at a time, picked from a dropdown (nine stacked on one page was too much). The other cases stay in the page, hidden, so a
// scenario button anywhere can still be pressed by the Story or the film. The shown case follows the active scenario (pressing a scenario shows its
// case) and the Story's `cip:case` event (it shows the case a bubble points into).
export default function ScenarioPicker({ cases, scenarios, active, onSelect, stories, packs, pack, onPack, plain, compact, realCases, source, onShown }) {
  const [picked, setPicked] = useState(null);
  const caseList = cases || [];
  const shown = picked && caseList.some((c) => c.id === picked) ? picked : (active && caseList.some((c) => c.id === active.case) ? active.case : (caseList[0] && caseList[0].id));
  useEffect(() => { if (active && active.case) setPicked(active.case); }, [active && active.id]);
  // The page tells the Real run panel which case is shown. `realCases` is /api/info's per-case list: the label of each case (Real, Real (owner
  // completes), Simulated) and, for a simulated one, why. Without it (info not loaded yet) no label is drawn rather than a guessed one.
  const kindOf = (id) => (realCases || []).find((k) => k.id === id) || null;
  // A case with a real counterpart carries its kind chip (Real / Real (owner completes)); its basis chip then says the MOCK run is the simulated part,
  // so the two chips do not read as a contradiction. Simulated-kind cases, and a page with no kind information, keep "simulated here".
  const hasRealCounterpart = (id) => { const k = kindOf(id); return Boolean(k && (k.real === "real" || k.real === "owner-completes")); };
  useEffect(() => { if (onShown && shown) onShown(shown); }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onCase = (e) => { if (e.detail) setPicked(String(e.detail)); };
    window.addEventListener("cip:case", onCase);
    return () => window.removeEventListener("cip:case", onCase);
  }, []);
  const button = (s) => (
    <button
      key={s.id}
      type="button"
      className="scenario-btn"
      data-testid={`scenario-${s.id}`}
      aria-pressed={Boolean(active && active.id === s.id)}
      onClick={() => onSelect(s)}
    >
      {s.label}
    </button>
  );
  const basis = active ? BASIS[active.matchesMeasured ? "matches-measured" : "simulated"] : null;
  // `plain`: the case list renders without its own card and heading (the Tour tab's numbered section owns them).
  const body = (
    <>
      <div className={compact ? "use-case-row" : undefined}>
      {packs && packs.length > 0 && (
        <label className="pack-control" htmlFor="pack">Story setting{" "}
          <select id="pack" data-testid="pack-select" value={pack || ""} onChange={(e) => onPack && onPack(e.target.value)}>
            {packs.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
          {!compact && <span className="hint"> Only the framing story changes; the policies, ids and results do not.</span>}
        </label>
      )}
      {caseList.length > 0 && (
        <label className="case-control" htmlFor="case-select">Case{" "}
          <select id="case-select" data-testid="case-select" value={shown || ""} onChange={(e) => setPicked(e.target.value)}>
            {caseList.map((c) => <option key={c.id} value={c.id}>{c.n}. {c.title}{kindOf(c.id) ? ` · ${kindTitle(kindOf(c.id))}` : ""}</option>)}
          </select>
          {!compact && <span className="hint"> {caseList.length} cases; pick one to see its scenarios.</span>}
        </label>
      )}
      </div>
      {caseList.map((c) => (
        <div key={c.id} className="case" data-testid={`case-${c.id}`} data-case={c.id} hidden={c.id !== shown}>
          <h3>
            {c.n}. {c.title}{" "}
            <span className={`chip ${c.basis === "simulated" ? "basis-unmeasured" : c.basis === "measured once" ? "basis-measured" : "basis-partial"}`} data-testid={`case-basis-${c.id}`}>
              {c.basis === "simulated" ? (hasRealCounterpart(c.id) ? "mock run: simulated" : "simulated here") : c.basis === "measured once" ? "measured, 2026-11-16" : "mock run: simulated; a real PingID enrolment and sign-in chain was recorded once on 2026-11-18 outside this lab and not re-run here; its composition with a real hold is not tested"}
            </span>{" "}
            {kindOf(c.id) && <span className={`chip real-kind kind-${kindOf(c.id).real}`} data-testid={`case-kind-${c.id}`}>{kindTitle(kindOf(c.id))}</span>}
          </h3>
          {kindOf(c.id) && <p className="hint case-kind-note" data-testid={`case-kind-note-${c.id}`}>{kindNote(kindOf(c.id), source)}</p>}
          {compact ? (
            <>
              <p className="case-summary">{c.summary}</p>
              <div className="scenario-list" data-testid={`scenarios-${c.id}`}>{scenarios.filter((s) => s.case === c.id).map(button)}</div>
              <details className="case-about">
                <summary>About this case: its story, where it comes from, where the real one runs</summary>
                {stories && stories[c.id] && <p className="story" data-testid={`story-${c.id}`}>{stories[c.id]}</p>}
                <p className="hint" data-testid={`case-source-${c.id}`}>{c.source}</p>
                <p className="hint" data-testid={`case-real-${c.id}`}>{c.real}</p>
              </details>
            </>
          ) : (
            <>
          <p>{c.summary}</p>
          {stories && stories[c.id] && <p className="story" data-testid={`story-${c.id}`}>{stories[c.id]}</p>}
          <p className="hint" data-testid={`case-source-${c.id}`}>{c.source}</p>
          <p className="hint" data-testid={`case-real-${c.id}`}>{c.real}</p>
              <div className="scenario-list" data-testid={`scenarios-${c.id}`}>{scenarios.filter((s) => s.case === c.id).map(button)}</div>
            </>
          )}
        </div>
      ))}
      {active && active.case === shown && (
        <div className="scenario-about" data-testid="scenario-about">
          <p><strong>{active.title}</strong></p>
          {compact ? <details className="case-about"><summary>What this scenario does</summary><p>{active.what}</p></details> : <p>{active.what}</p>}
          <p className="hint">
            {source === "real" ? "Mock setup, not applied in Real. " : <><span className={`chip ${basis.cls}`}>{basis.text}</span>{" "}</>}
            Policies on the door: {active.policyCount}{active.policyCount ? ` (${active.policyState})` : ""}.
            {active.expect && active.expect.length > 0 && <> Expected: {active.expect.join(", ")}.</>}
          </p>
        </div>
      )}
    </>
  );
  if (plain) return body;
  return (
    <section className="card" data-testid="scenario-picker">
      <h2>The tour: the cases</h2>
      <p className="hint">Pick a case from the list, then a scenario in it, then press Simulate. Every case runs on a mock door; each is labelled Real, Real (owner completes) or Simulated for what its real counterpart is. Measured: act.sub on a real tenant (2026-11-16, one agent, one run); scope once on the previous tenant (2026-10-27, one run, not re-run on the current tenant); a real hold's HTTP 403 pending_approval reply on another door (2026-11-25 to 27, approve-and-retry seen once); act.sub again and a blocked tool in this lab's Real mode (2026-12-05, one agent). Everything else is simulated or console text.</p>
      {body}
    </section>
  );
}
