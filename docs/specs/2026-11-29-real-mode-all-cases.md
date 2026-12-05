# Real mode for the nine Cedar cases: spec

**Status:** draft (owner decisions needed, see "Decisions")   **Owner:** the lab owner   **Tier:** 2 (live tenant)

Scouted 2026-11-29 by four read-only readers (nothing was called on the tenant). Replaces the "real mode for the hold and scope cases is out of scope" line in `2026-11-26-real-mode.md`.

## Goal
Today only case 3 (act.sub) has a Real run: a read-only probe of four POSTs (`server/src/realMode.js`). The owner asked for all nine cases to have a real counterpart, using the cedar-act-sub door, with the policies put on the tenant by an owner-run setup script. Make every case honest about what it is: **real** (a call went to the live door and its reply is shown), **real, owner completes** (a human step is needed), or **simulated** (no real counterpart exists yet), each labelled on the page.

## What the scouting found (why "all 9 fully automatic" is not possible)

| # | Case | Real counterpart | What it needs | Page-run? |
|---|---|---|---|---|
| 1 | Hold | Measured 2026-11-25 to 27 on door `lab-banking-hitl`, held reply is **HTTP 403** with `pending_approval` and an `ins_` id | An agent key (not a PF token), an Active hold policy, a human approval | First step only (mint the hold). Approve and retry need the owner at the phone |
| 2 | Scope gate | Measured 2026-10-27 (old tenant) | Active scope policy; token request must send `resource=` | Yes, once the policy exists |
| 3 | act.sub | Measured 2026-11-16, already wired | Two Active policies; door may have moved in the 11-24 tenant rebuild | Yes (re-verify first) |
| 4 | Step-up | No Cedar text; it is the tenant MFA setting plus a PingID tap | A human | No. Stays labelled simulated; page can only wait and poll the retry |
| 5 | Claims | Console text only for a custom claim | A PingFederate mapping for the claim, then a policy | After owner adds the mapping. Forged-token refusal can run now |
| 6 | User (sub) | None measured | A user token (sign-in plus exchange) | No. Simulated until the owner supplies one |
| 7 | Group in list | None measured | A PingFederate array claim that does not exist yet | No. Simulated until then |
| 8 | Block | Run once 2026-12-05: refused by policy, HTTP 400 (reply wording not recorded) | An Active block policy on a read-only tool | Yes, once the policy exists |
| 9 | Layered | Semantics only | Three Active policies on one tool | Scope plus act.sub variants; the claim variant needs case 5's mapping |

Other findings that shape the work:
- **The mock is wrong about the hold.** It says HTTP 202; the real reply on our tenant is 403 `pending_approval`. Fix the mock and its honesty test.
- **The shared lab can never write policies** (rulebook section 2: writes that change a real system are owner-run). No policy DELETE is documented anywhere, so teardown cannot be scripted until a throwaway test proves it.
- **API-created policies land as Candidate** (shadow only, call still allowed) unless created with `State: Active`. Propagation is 7 seconds to about 4 minutes, so a run right after setup can show a false allow. A deleted or principal-pinned hold policy fails open.
- **The tenant moved to 5bfb4e12 on 2026-11-24.** The 11-16 door `pftoken` is now `lab-pftoken-full`. Whether the lab's `.env` and the act.sub policies still work is UNVERIFIED.
- **Existing probe sends `audience=`, not `resource=`**; without `resource=` another token manager can answer and the gateway returns 401 `token_not_found`.
- **Naming:** the convention only defines `hold|expiry` for AI policies. Scope, claim, act.sub, block and layered policies need a convention update (worktree PR on the full demo app, rule 13).
- **MFA stays on.** A real hold needs the owner's PingID tap; automated tests use an in-process stub.
- Docs and tests that say "no Real" (`CLAUDE.md` lines 6 to 8, README, honesty tests, Story wording, the 409 test) are stale or would become false.

## Proposed design (minimum that is honest)
1. **Case-keyed real runner** replacing the single probe: each case lists its token request (scope, `resource=`), its tool calls (read-only tools only: `CountTool`, `ListIndexTool`, `SearchIndexTool`) and the verdict it expects. Result is "matches / does not match what the case expects", never a pass banner, and a call that executed when a hold or refusal was expected is reported as **fail-open**.
2. **Netguard** keeps allowing only the origins validated from the lab's own `.env` (PF issuer, door). Mode stays Mock by default. Mode and last real run become per-workspace (today `state.source` is process-global).
3. **Case 1** copies `hitl-mfa-lab-LAB/server/src/privilegeReal.js`: one click mints the hold and shows the 403, `ins_` id, `expires_at`, `retry_header`. Approval and retry stay owner-run; the page offers a "retry with approval id" box.
4. **Cases 4, 6, 7** show a visible "Real: not available, because ..." reason and stay simulated; each reason names the owner action that would unlock it.
5. **Setup script (owner-run, not in this lab):** extend the full demo app's `privilege/scripts/provision-act-sub-cedar-policy.mjs` (exists, dry run by default, `--apply`, `--state Active`) to the scope, block and layered shapes, with a read-back and a poll with a ceiling. Names follow the updated NAMING-CONVENTION. The lab repo gets no admin credentials and no tenant ids.
6. **Trace honesty:** real decisions in the trace panel are `observed` or `inferred`, never `checked`.
7. Fix docs, the mock hold status, the stale scope-case labels, and the Story/captions wording for the cases that become real.

## Acceptance criteria (each a runnable check)
1. With no `.env`: `POST /api/mode {"source":"real"}` answers 409 with a reason; `/api/info` lists each case as real, owner-completes or simulated. (server test)
2. With a stub PF and stub door (in-process): cases 2, 3 and 8 return `matches`; a stub that answers 200 where a refusal was expected returns `fail-open`; a stub 403 `pending_approval` is classed as held, not as a grant refusal. (server tests, one per case)
3. The real token request carries `resource=`; the netguard rejects any host other than the two validated origins, also after a request that tries to widen it. (test)
4. No secret, client secret or Basic value appears in any response or trace; the real bearer is redacted in the trace. (test over every real response)
5. Mode switch or Reset during a real run answers 409 `run_in_progress` and a late reply never lands in the next run. (test)
6. The mock hold reply is 403 `pending_approval`; `honesty-text.test.js` is updated and still forbids "verified" for unmeasured claims. (test)
7. Browser, 1440x800 and 390 wide: the Real toggle and each case's label read correctly in Mock, Real-available and Real-unavailable states; screenshots read. (manual, Playwright)
8. Owner-run live proof: after the owner runs the setup script with `--apply` and says go, the lab's Real run for cases 2, 3, 8 returns `matches` on the live door, and case 1 shows a real 403 hold. Evidence pasted. (owner present)

## Unhappy paths (each needs a check)
- Policy still Candidate or not yet propagated: run reports `does not match`, with the note "may not be Active yet", never a failure of the lab.
- Policy deleted or principal-pinned: hold case reports `fail-open`.
- PF client not allowed the second scope: token error is shown, not hidden; no retry loop.
- 401 `token_not_found` (wrong token manager): shown with the `resource=` hint.
- Door or tenant unreachable or slow: 15 s timeout per call, 25 s per run, partial frames kept.
- Rejected hold: "same request will not be held again" is shown as such; no loop.
- Hostile input in the prompt box: the prompt is rendered only as text and never selects an action, token or host.

## Out of scope
- The lab creating, changing or deleting any tenant object. Any change to MFA, sign-on policy or the Privilege app's access control.
- Real runs for cases 4, 6 and 7 until the owner supplies a human step, a user token and an array claim.
- Typed prompts reaching a real model (the agent stays a scripted planner).

## Protected / must not break
Mock stays the default; Docker publishes loopback only; `repo-checks`, honesty tests, vendored and pinned files (`agent-run`, `gateway-trace`, `top-menu`; re-vendor, never edit), the mock runs and the Story, and the cedar-act-sub-LAB lab (its measured evidence and `real-probe-lib.mjs` are shared; wrap, do not edit).

## Decisions needed from the owner before any build
1. **Scope:** build cases 2, 3, 8 and the case-1 hold step as real, and keep 4, 6, 7 simulated with a stated reason (recommended). Or wait until PF mappings and a user token exist and do all nine together.
2. **Door:** cedar-act-sub's door is the old `pftoken` object, now `lab-pftoken-full` on tenant 5bfb4e12. Reusing it mixes new policies with the measured 11-16 run. Add new policies there (accepted: the owner chose it), or a new `lab-cedar-*` trio per the naming convention?
3. **Token display:** keep the owner's 2026-11-16 raw-token view in the Real panel, or redact the real bearer to match the shared agent-run guide?
4. **Per-workspace mode:** accept the process-global switch (any visitor flips the lab), or make mode per workspace (more code)?
5. **Naming convention update** for the new AI-policy kinds goes in an full-demo-app PR. OK to open it?
6. Tenant writes (the setup script `--apply`) happen only after the owner says go in the conversation, with the owner at the phone for case 1.

## Verification plan
Server and web tests on the Air (Air unreachable this session: run locally, detached). `node scripts/repo-checks.mjs`, `npm run build`, browser screenshots at 1440 and 390. An independent `/code-review` of the diff before merge, handed the diff and not this summary. Deploy, tenant writes and pin bump only on the owner's go.

## Credentials
None are created by this spec. If the setup script or case 1 needs a new agent key or PF client, the value goes to Bitwarden (rule 14); the item and where it lives are reported, never the value.
