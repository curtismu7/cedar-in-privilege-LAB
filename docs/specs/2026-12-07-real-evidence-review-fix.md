# Real evidence review fix spec

**Status:** implemented; independent re-review pending **Owner:** demo owner

## Goal
Correct four independent-review findings in the local-fake Real evidence path: do not summarize mixed call outcomes as one allow/deny banner; keep token, call, and skipped hops in execution order; stop terminal holds/refusals without an invented agent reply; and stop unreadable responses without invented gateway or tool success.

## Acceptance criteria
1. Normal mixed `actsub` and `scope` results keep their comparison verdict (`MATCHES`) and summary, with no evidence-level PERMIT/DENY banner.
2. Each token request appears immediately before the first step that uses it. A failed later token and its not-run step follow earlier observed calls; no reply follows a partial run.
3. A terminal held or refused run has no `agent-reply`. Pending and rejected hold retries preserve this behavior; a served retry may have a reply.
4. `withSkipped` remains unchanged: enabled skipped rows are regrouped after revealed running hops, while the server input keeps each skip beside its step.
5. Sequence, Movie reel, Topology, Tokens, and Flow render the resulting redacted evidence in a local-fake browser run without additional Real calls or console errors.

## Unhappy paths
- Scope token refusal after an earlier policy refusal: failed token immediately precedes its skipped call.
- Terminal hold/rejected retry: the tool-held/refused hop is final and reveal stops there.
- Mixed allowed/refused calls: per-call details remain visible without an overall allow/deny claim.
- Successful hold retry: existing result and retry semantics remain intact.
- An unreadable terminal HTTP/JSON-RPC call stops at a gateway error with that call's observed redacted response: no authentication, policy or tool-dispatch success is invented. Reply suppression stays the existing run-level terminal-failure guard.

## Out of scope
Live Real checks; tenant, door, or policy calls; credentials; vendored/shared component changes; mock `hopsOf` changes; containers, publishing, pins, and status files.

## Protected / must not break
Existing Real payloads apart from `hops`, comparison-verdict vocabulary, restricted hosts, redaction, Retry-only continuation, PingAir branding, customer overrides, and generators.

## Verification plan
Add focused server and UI regressions and prove they fail against the unmodified implementation. Run the complete local suite/build only if `air-test` is unavailable, recording that fallback and exit codes. Exercise all five views in Chromium against `scripts/real-stub.mjs` for mixed, scope/failed-token ordering, held, refused/retry branches, then inspect fresh screenshots. Save the exact diff and hash, commit locally with explicit paths, and leave independent re-review pending.
