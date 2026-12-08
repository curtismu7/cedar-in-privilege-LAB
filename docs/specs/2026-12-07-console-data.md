# Console data preparation spec

**Status:** blocked before UI wiring  **Tier:** 2

## Goal
Prepare Cedar's existing scenarios and run records for the future shared `ConsoleViews`, while leaving today's Agent + Evidence page unchanged. No lab-owned Console is built.

The input contract is the runner-owned records returned by `runScenario`/`askAgent` and `runRealCase`, not arbitrary or externally supplied JSON. Real request, response, claim and decision payloads are already redacted by the server at capture; the adapter preserves those nested payloads exactly as Details does and is not a second redactor or a sanitizer for untrusted content. Malformed containers, missing required structural fields, and inconsistent token/issuance records return empty evidence rather than a partial projection.

## Acceptance criteria (each one a runnable check)
1. The three existing suggested prompts of every scenario remain verbatim, grouped under their existing case title. Each entry identifies its scenario for the existing prompt-pick flow; no question, case or tool choice is invented.
2. One read-only adapter returns the same Mock `run.hops` objects Details uses, the run key, and Details-compatible trace exchanges. `consoleDataOf(run, exchanges)` preserves an Ask response's existing exchanges, including its token request; without that optional argument it projects the direct run's call traces exactly as Details does. An empty run returns empty hops and an honest no-token state.
3. The same adapter accepts the existing runner-owned Real result and preserves its `hopsOfReal` objects, ordered redacted frames, run id and `source: real`. Real traces use the existing panel's `{step, title, status, trace}` shape. Successful token hops associate by runner-recorded order and verdict, never a non-unique bearer label or HTTP status alone; failed tokens, including HTTP 200 without an access token, have no successful hop link. The Real tests obtain the result through the existing case runner with every upstream stubbed and fail if its Real hops are removed. Required record structure and token/issuance consistency are validated; already-redacted nested runner payloads are preserved, not independently sanitized.
4. Mock tokens remain the raw mock-issued token, its non-secret claims and an explicit MOCK label. Real token cards remain redacted, with only their existing non-secret scope and act.sub fields and bearer label. Agent-key or failed token requests say why there is no raw token; no token is fabricated or decoded as verified.
5. Selection is a pure operation and sends no request. Today's AgentRunTab, RealRunPanel, execution paths, reset behavior and vendored files remain unchanged.
6. The lab opens a draft PR with fresh local gates and an independent exact-diff review. Console criteria 29.1–29.9 remain blocked until a coordinator publishes a `ConsoleViews` commit; nothing is merged.

## Unhappy paths (each needs a check too)
- Empty or malformed run: empty evidence, never a partial or fabricated hop.
- A run without calls or a failed token request: explicit no-token state.
- Agent-key Real hold: no mock bearer or decoded token appears.
- Terminal refusal, hold and partial/unreadable Real outcomes: retain exactly the recorded hops and redacted bounds.
- Long prompt/case text: remain text with no execution as a side effect; UI fit waits for the shared component.

## Out of scope
No Console JSX/CSS or wiring; no Classic view; no run-engine, Privilege door, tenant, credential, live Real, vendored kit, deployment or meta-pin work; no merge.

## Protected / must not break
Today's Details page and single agent conversation, existing Mock and Real execution routes, raw-Mock/redacted-Real contract, per-workspace state, W3C trace evidence, exact scenario prompts, and every vendored pin.

## Verification plan
Write the adapter tests first and prove the Mock projection and Real projection fail without their respective source data. Run the focused suite, full tests, build, doctor, pin/security/conformance gates and an isolated Mock browser smoke of unchanged Details. Record local one-at-a-time heavy checks because the Air is unreachable. Review the saved exact diff, then open a draft PR and report `BLOCKED: kit, ConsoleViews not published`.
