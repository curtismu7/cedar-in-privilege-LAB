import React from "react";

// Simulation banner: required first on every page (rule 2), also in presenter mode. In Mock it says what is simulated; in Real it says plainly
// that the Real run panel is calling a live door and that everything else on the page is still the mock.
export default function SimulationBanner({ source }) {
  if (source === "real") {
    return (
      <div className="banner" role="note" data-testid="sim-banner" data-state="live" data-mode="real">
        <strong data-testid="real-banner-title">Real: calling a live door</strong> — the Real run panel below sends read-only calls to the PingFederate and door named in this lab's
        local .env, and shows what they answered next to what the case expects (matches or does not match, never a pass banner). It reaches the act.sub, scope and block
        cases, and the first step of the hold case; the owner approves a hold on their phone or in the console, never this page. The step-up, claims, user, group and
        layered cases have no real counterpart yet and stay simulated, each with its reason. Everything else on this page is still simulated, also in Real mode: the Agent run, the Tour and
        every scenario run on a mock PingFederate token and a mock Privilege door in-process. That door is an evaluator of FIVE Cedar rule shapes: it is not a Cedar engine and it decides
        nothing real. Measured: act.sub on a real tenant (2026-11-16, one agent, one run); scope once on the previous tenant (2026-10-27, one run, not re-run on the current tenant); a real hold's HTTP 403 pending_approval reply on another door (2026-11-25 to 27, approve-and-retry seen once). Everything else is simulated or console text. (The Measured tab holds the act.sub record.)
      </div>
    );
  }
  return (
    <div className="banner" role="note" data-testid="sim-banner" data-mode="mock">
      <strong>Simulation</strong> — the runs on this page are simulated. A mock PingFederate token and a mock Privilege door run in-process
      (mode: mock). The door is an evaluator of FIVE Cedar rule shapes (hold for a human, token scope, agent act.sub, a claim in the token, a blocked tool),
      each compared exactly: it is not a Cedar engine and it decides nothing real. Measured: act.sub on a real tenant (2026-11-16, one agent, one run); scope once on the previous tenant (2026-10-27, one run, not re-run on the current tenant); a real hold's HTTP 403 pending_approval reply on another door (2026-11-25 to 27, approve-and-retry seen once). Everything else is simulated or console text. Every mock run is simulated. Real mode (owner-gated, needs a local .env) can run four of the cases on a live door; the others have no real counterpart yet and stay simulated.
      Nothing leaves this machine in Mock.
    </div>
  );
}
