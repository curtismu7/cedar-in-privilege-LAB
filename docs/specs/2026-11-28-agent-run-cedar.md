# Agent run tab for cedar-in-privilege-LAB spec

**Status:** draft   **Owner:** the lab owner (decisions below are changeable on request)
**Standard:** `AGENT-RUN-ADOPTION-GUIDE.md` and `UI-STANDARD.md` of AI-DEMO-Standalone PR #724 (merged since; components first vendored from that branch, re-vendored 2026-11-29 from `shared/agent-run` on main).

## Goal
The lab's one Tour page stacks an intro, nine cases, the Ask box, and a diagram, with two ways to run (a scenario button and a typed prompt) that both
answer in different places. Visitors say it is confusing. Give it the fleet's standard agent interface in an **Agent run** tab (first and default): agent
column on the left, evidence column (Sequence, Movie reel, Topology, Tokens) on the right, and tabs for everything else, so each page shows one thing.

## What is where (inventory: nothing is dropped)
| Today (Tour tab, one long page) | After |
|---|---|
| Simulation banner | replaced by the Real-or-mock modal (shared mode-modal); no banner element on any tab |
| Intro card (what Cedar is, links to cedarpolicy.com and the policy reference) | Agent run: short intro card (same testids `intro`, `cedar-link-*`); the full paragraph stays on the Tour tab |
| Case dropdown, Story setting, scenario buttons, "about this scenario" (ScenarioPicker) | Agent run: the use-case bar above the two columns (lab chrome, per the guide). A scenario button still **runs that scenario** (POST /api/run), same ids `scenario-<id>`, `case-select`, `pack-select` |
| Ask the agent (prompt, conversation, Approve + step-up, policies, API calls, mock token) | prompt, conversation and the approval card (with step-up factor / code) live in the **agent column** (composer, turns, turn `extra`); the policies on the door (Cedar text), API calls (LabTrace) and mock token live under the evidence views (`children`) |
| "One call, one door" diagram (FlowSim), Simulate, step-up panel, RunResult, LabTrace | **Tour** tab, unchanged (hash `#flow` still opens it); mounted only while that tab is open so a hidden copy never runs |
| Set up, Is / Is not, Measured | tabs unchanged (`#setup`, `#is`, `#evidence`), after Agent run |
| Real run panel (Real mode) | Agent run tab, under the use-case bar, as now |
| Story mode (34 bubbles), take.py, captions | re-pointed: targets move to the new DOM; wording and honesty labels unchanged |
Tab order: Agent run (`#agent`, default when the hash is empty) | Tour (`#flow`) | Set up | Is / Is not | Measured. Roles are `tablist` / `tab` with `aria-selected`.

## Decisions I made (say if you want one changed)
1. **A scenario button runs the scenario's own scripted calls** (as today); **typing a prompt (or picking a "possible prompt") runs the Ask path**. Both answer in the same two columns, so there is one place to look. *(Superseded 2026-12-05: the fill-only "possible prompts" drop-down is gone; All prompts sends, see AI-DEMO-Standalone `docs/specs/2026-12-05-chat-consistency.md`.)*
2. **The engine names its hops**: `server/src/hopsOf.js` maps the mock door's own steps (token request, sign-in check, Cedar policy check, tool result, human approval, step-up) to `demo-hop/1`. Nothing is invented; old response fields are untouched; `run.hops` is new.
3. A hold is a `held` hop; once a person approves, the earlier hold hop becomes `obligation` (needs approval, satisfied) so the reveal carries on, and the run continues with the approval and the retry.
4. FlowSim stays on `reactflow` v11 in the Tour tab; the standard's views use `@xyflow/react` ^12.12 (MIT, maintained by xyflow). Both are bundled for now. Porting FlowSim is out of scope.

## Acceptance criteria (each is a check)
1. Empty hash opens **Agent run**, `aria-selected=true`; each other tab opens and shows only its own content (test per tab). Old hashes `#flow #setup #is #evidence` and `#scenario-*` open what they opened.
2. Pressing every scenario (23) runs it; evidence shows its hops; hop verdicts match the run's call verdicts (test over all 23).
3. Every hop from the server passes `validateHop(hop, catalog, {tokens:"raw"})` in mock mode (server test over all 23 scenarios + an Ask run with and without approval). `run.calls` and every other old field are byte-identical to before.
4. Typed prompt: reply text is derived from the run (held, refused, allowed); Up arrow recalls the last prompt; the "Possible prompts" drop-down fills the box without sending; busy blocks a second send.
5. Hold case: the run stops with WAITING FOR APPROVAL and an Approve button (and a factor/code control on the step-up cases); Approve resumes the same run; a wrong code leaves the hold standing and lets the person retry.
6. Forged-token cases show the edited token label; the PingFederate exchange still shows the issuer's genuine token (existing honesty rule, pinned by test).
7. Honesty: only act.sub is labelled measured; everything else "simulated" / UNVERIFIED; `test/honesty-text.test.js` passes.
8. Story: Play for me walks all bubbles to the end without a stall in a real browser; film re-recorded.
9. Vendored `agent-run/`, `evidence/`, `diagram-kit/` have pin tests and no lab-local `.agentcol .evcol .turn .composer` rules remain in `web/app.css`.
10. Browser: 1600x950 and 375 wide, light and dark: no console errors, no horizontal scroll at 375, header sticky, screenshots read.

## Unhappy paths (each has a check)
- No scenario picked: the starter shows, Send works with the default door setup message ("Pick a use case first" if the engine needs one).
- Server error on a run or an ask: an error line with Retry that repeats exactly the same request (an Approve stays an Approve).
- Reset during a run: the run is dropped (generation counter); history, turns and selection cleared.
- Double Send / double press: only one run starts.
- Prompt empty, over 280 characters, or hostile text: refused by the existing server checks; rendered as text only.
- Run with no token (sign-in refused 401) and a forged token: the hops show the refusal at sign-in and the policy check as skipped, never a missing hop.
- `prefers-reduced-motion` and test mode: every hop shown at once.

## Out of scope
Porting FlowSim to @xyflow/react; a real Cedar engine; Real-mode changes; new cases; deploying (needs the owner's go in this conversation).

## Protected / must not break
Mock/Real toggle and `/api/info` (rule 26); `/api/run` and `/api/agent/ask` old fields; "a prompt cannot change a policy, token or verdict"; netguard; the 131 web and the server tests (updated only where the DOM moved); no AI attribution.

## Verification plan
`air-test . -- npm test` (fall back to local and say so), browser drive with Playwright through the lab-proxy URL (desktop, 375, dark), `take.py` rehearsal then the film, then an independent `/code-review` of the diff. No deploy, pin or merge until the owner says go.
