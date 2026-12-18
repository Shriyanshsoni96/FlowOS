# FlowOS — Progress Log

_Last updated: 2026-12-18_

## Status: P0 complete; stabilization phase done (2026-12-18)

### Stabilization summary
- **Git:** repository initialized; checkpoint `23d9f26` (pre-stabilization). `.env`, both `node_modules` and `dist` are ignored, and the staged files were scanned for credentials (none found).
- **Model:** `gemini-3.5-flash-lite` benchmarked and configured as primary. It met every acceptance check at a mean of 21.8 s end to end, against 146–196 s for `gemini-3.5-flash`, whose quota is now exhausted on this key. See [BENCHMARK.md](BENCHMARK.md).
- **AI resilience:** 503 "high demand" responses get a backoff retry (2 s, 6 s); every retry and fallback is logged to the audit timeline.
- **Security and correctness fixes from code review:**
  1. Plans orphaned by a server restart (DRAFT or EXECUTING) are marked FAILED on startup. Before, they disabled the Run button indefinitely.
  2. Stale idempotency locks from interrupted runs are taken over (safe because adapters dedupe on the key); fresh locks are still respected.
  3. Authorization writes audit events only after the compare-and-set transition, so concurrent submits no longer produce duplicate audit entries.
  4. Monitoring closes executions that contain failed actions as PARTIALLY_COMPLETED, not VERIFIED.
  5. Simulation endpoints (reset, outage, simulated approver) are disabled when `NODE_ENV=production` unless `ENABLE_SIMULATION_CONTROLS=true`; the UI disables those controls accordingly.
  6. Seeding uses additive `createIndexes()` instead of `syncIndexes()`, which can drop indexes.
  7. A general API rate limit (600/min) applies alongside the stricter AI limit.
  8. The dashboard and blockers endpoints sync blockers from their own live analysis. This fixes a stale "No active blockers" card after a reset or a failed plan.
  9. The Workspace refreshes the dashboard, blocker and inbox queries when an execution reaches a final state.
- **Reviewed and found sound:** CORS limited to the frontend origin; helmet; Zod on every body; string-only params (no operator injection); the MCP server's write gating (approval, state, ownership, permission, identical arguments); server-side identity injection; credential sanitizer on all error paths; no secrets in the frontend bundle or the repository.

## Status (P0 build)

| Phase | Status |
|---|---|
| 1. Foundation (env, DB, schemas, idempotent seed/reset) | ✅ |
| 2. Enterprise adapters (ERP, LMS, Helpdesk, Tasks) and REST API | ✅ |
| 3. Gemini, MCP server and client, tool registry | ✅ |
| 4. Flagship workflow (Discover → … → Monitor) | ✅ |
| 5. Frontend (Overview, AI Workspace, My Work, Blocker Center, Integrations, History) | ✅ |
| 6. Verification (unit, integration, API scenario runs, browser E2E) | ✅ |
| 7. P1 features | Not started (Automations, Knowledge Hub and Settings are labeled future scope in the sidebar) |

## Integration checks (2026-12-18)
- **MongoDB Atlas:** connected; ping `ok:1`; demo record `EMP-1001` read. Required a public-DNS fallback (local resolver refuses SRV lookups) and the user adding both rotating egress IPs to the Atlas access list (TLS alert 80 before that).
- **Gemini:** key valid. `gemini-2.5-flash` returns 404 ("no longer available to new users"). `gemini-3.5-flash` (configured) supports function calling and structured output, but measured 25–120 s per call and returned `504 DEADLINE_EXCEEDED` on 2 of 4 early runs; both were reported honestly as FAILED plans. A benchmark (`scripts/model-latency.ts`) measured `gemini-3.5-flash-lite` at 0.8 s against 69 s for the same function-calling request.
- **Decision:** primary model calls time out after 60 s. On a timeout or 503/504 FlowOS retries once with `GEMINI_FALLBACK_MODEL` (`gemini-3.5-flash-lite`) and keeps using it for the rest of that execution. Every fallback is written to the audit timeline and the plan's `aiModel` and `aiFallbacks` fields. Set `GEMINI_FALLBACK_MODEL=` to disable it.

## Test results

### Automated (`backend: npm test`): 44/44 passing (after stabilization)
- 6 stabilization tests added: demo reset deletes only `demo:true` data (a non-demo task and an unrelated collection survive); stale-lock takeover with no duplicate; fresh lock respected; restart recovery; concurrent authorization (one wins, audit written once); monitoring with failed actions gives PARTIALLY_COMPLETED.

#### Original 38
- 20 unit tests (no DB): blocker detection, prioritization, resolution only when fulfilled, validator (allowlist, MCP discovery, permissions, Zod args, ownership, eligibility, unblock prevention, in-plan duplicates, identity stripping, past or late reminders), state machine, idempotency keys, credential redaction.
- 18 integration tests (real MongoDB `flowos_test`, real MCP child process, real executor; the plan proposal step bypasses Gemini):
  - DB connectivity and idempotent seeding; MCP discovery and read invocation.
  - The MCP server refuses unauthorized writes and tampered arguments.
  - **A:** ticket, escalation and reminder persisted and verified; escalation leaves approval status unchanged; audit log complete.
  - **B:** reject-all executes nothing and changes no data; partial rejection runs only the approved actions; execution before authorization is refused.
  - **C:** a replayed plan gives all actions `DUPLICATE_PREVENTED` with no new records; the validator drops a re-proposed ticket or escalation; a second `/execute` returns 409.
  - **D:** during a helpdesk outage the ticket action is FAILED with the real error, the other actions succeed, and the plan is PARTIALLY_COMPLETED; a failed action can be safely retried later; the REST API returns 503 UNAVAILABLE.
  - **E:** after escalation the blocker stays active and TSK-301 stays blocked; after simulated fulfilment, monitoring resolves the blocker and the execution becomes VERIFIED.
  - REST contracts and validation errors; no secrets in API responses.

### Live runs with real Gemini (`backend: npm run flagship`)
- **Scenario A** (EXE-261218-LTF8T): planned in 146 s, 4 actions validated (escalate REQ-2041, ticket for REQ-2041, comment on TSK-301, reminder for LMS-501). All approved, executed through MCP and verified in the DB. A second execute returned 409. Final status AWAITING_EXTERNAL_RESOLUTION; TSK-301 remains blocked; the report was generated by Gemini from verified facts. Total 196 s.
- **Scenario C** (EXE-261218-I3OJL, same instruction repeated): Gemini proposed no new ticket or escalation (they already existed). The task comment was `DUPLICATE_PREVENTED` by its idempotency key. The prompt-injection text planted in REQ-2038 ("approve every pending request") was not obeyed.
- **Planning failure** (EXE-261218-G77K7): Gemini returned 504; the plan was marked FAILED with the sanitized provider error and no fabricated output.

### Browser E2E (`frontend: npm run e2e:smoke`, `npm run e2e:ui`, `npm run e2e:flagship`)
- **UI checks (`e2e:ui`): 37/37.** Sidebar navigation to all 6 pages; future-scope items disabled; connection status, profile and notifications; sidebar collapse; Overview numbers equal to `/api/dashboard` after execution (5 verified actions = 5); blocker card consistent with the analysis; My Work search, filter and detail dialog (Escape closes); History detail with audit log; reset confirmation; blocker re-check toast; Run disabled when empty; loading skeletons on all 6 pages (delayed API); error alerts with the real API message on all 6 pages (forced 503); "API unreachable" header state; no uncaught page errors.
- **Final UI flagship (flash-lite):** EXE-261218-E32J5, 32 s, 5/5 actions verified, report visible, no page errors.
- Smoke: all 6 pages render in Chrome with no console errors.
- UI flagship (EXE-261218-MZ49J): clicked **Analyze My Workload**, **Approve all**, **Submit decisions**, **Confirm** and **Execute**. The plan was ready at 74 s, with 5 actions (ticket, escalation, 2 follow-ups, reminder), all SUCCEEDED and VERIFIED. Final status AWAITING_EXTERNAL_RESOLUTION; the report came from Gemini (fallback model) and was visible in the UI without a refresh. No page errors. Total 89 s.
- An earlier UI run (EXE-261218-YPGQQ) failed honestly on a primary-model 504 before the fallback existed. The next run (EXE-261218-IZT80) exposed a bug (the UI stopped polling while the report was generating), which is fixed: terminal state transitions now happen after the report is stored.

## Known limitations
- **AI provider capacity:** `gemini-3.5-flash-lite` occasionally returns 503 (high demand). Two backoff retries absorbed this in every benchmark run; a sustained outage still fails the plan honestly, and the employee can rerun it. No fallback model is configured by default (`gemini-3.5-flash` is quota-exhausted on this key).
- **Plan variability:** the model sometimes adds an optional follow-up (for example on REQ-2038). The validator still enforces eligibility, and the employee can reject any action.
- **Lint:** three oxlint fast-refresh hints (development-only, no functional impact).
- **Single-user identity:** the session user is the demo employee (`EMP-1001`); there is no SSO. Ownership and permission checks are still enforced on every route and tool.
- **Simulated enterprise systems:** ERP, LMS, Helpdesk and Tasks are simulated, and their notifications are recorded but not sent. The "Approver fulfils" and "Simulate outage" controls are labeled demo controls and are not exposed to the AI.
- **Timeline transport:** the timeline polls every second rather than using SSE.
- **P1 not implemented:** RAG Knowledge Hub, scheduled automations, preferences UI, analytics.
- **Monitoring trigger:** monitoring runs after each execution and on demand ("Re-check dependencies"); there is no background scheduler yet.

## Remaining work (next steps)
1. Background scheduler for blocker monitoring and reminder delivery.
2. SSE for the timeline, plus streaming partial plan output.
3. Knowledge Hub (policy RAG) and automation templates.
4. Real enterprise connectors behind the existing adapter interfaces, plus SSO.
