import React from "react";
import GatewayTrace from "./gateway-trace/GatewayTrace";

// The family's trace panel (vendored, byte-pinned) with this lab's honest labels. Its defaults say "What Privilege did" and "Real mode shows
// the actual gateway", which would be wrong over a mock, so the panel's own title and basisNote props carry the truth. Its fixed lead sentence
// ("... sent to the Privilege gateway ...") cannot be changed without editing the pinned file; app.css hides it inside .lab-trace, and the basis
// note below says what the panel is. A real run reads "What the real door answered" and says its decisions are observed or inferred.
export const TRACE_TITLE = "What the mock door did (simulated)";
export const TRACE_BASIS =
  "Simulated: this lab's in-process mock door computed every request, reply and decision below. It is not Privilege and not a Cedar engine. " +
  "Real mode (owner-gated, with a local .env) can run four of the cases from the page on a live door (act.sub, scope, block and the first step of the hold); this panel is the mock either way, and the measured card further down is the act.sub record from a real tenant (2026-11-16); the scope (previous tenant, 2026-10-27) and hold (another door, 2026-11-25 to 27) observations are noted on their cases.";

export const REAL_TRACE_TITLE = "What the real door answered";
export const REAL_TRACE_BASIS =
  "Real: each request is what this lab sent to the live door and each response is what came back (the bearer token and the client credentials are never shown). " +
  "The real door reports no per-check detail, so every decision below is either observed (read from the reply) or inferred (read from the outcome), and says which. This is one observation from one run.";

// The panel's default marks `result` as hot, which draws an allowed (200) reply in the same strong style as a refusal's `error`. Only the
// refusal is an alert here, so the panel is told to mark `error` alone.
export const TRACE_HOT = ["error"];

export default function LabTrace({ exchanges, source = "mock" }) {
  const real = source === "real";
  const title = real ? REAL_TRACE_TITLE : TRACE_TITLE;
  const basis = real ? REAL_TRACE_BASIS : TRACE_BASIS;
  const none = !exchanges || exchanges.length === 0;
  return (
    <div className="lab-trace" data-source={real ? "real" : "mock"}>
      {none ? (
        <section className="gw-trace" data-testid="gateway-trace" aria-label={title}>
          <h2>{title}</h2>
          <p className="gw-muted" data-testid="gateway-trace-basis">{basis}</p>
          <p className="gw-muted" data-testid="gateway-trace-empty">
            Pick a scenario above: each request, each response and each decision appears here.
          </p>
        </section>
      ) : (
        <GatewayTrace source={real ? "real" : "mock"} title={title} basisNote={basis} hot={TRACE_HOT} exchanges={exchanges} />
      )}
    </div>
  );
}
