# FlowOS — AI Enterprise Workload Orchestration

**From employee intent to completed action.**

FlowOS is a single-employee workspace in which an AI agent works across connected enterprise systems (ERP, LMS, IT helpdesk and task management). It retrieves the employee's records, detects operational blockers, builds a validated plan and asks the employee to authorize it. It then executes the authorized actions through a real MCP server, verifies the results against the database and keeps monitoring any dependency that is still unresolved.

> **What is real and what is simulated**
> - **Real:** Gemini (function calling and structured output), the MCP server and client (official SDK, separate process), MongoDB Atlas persistence, authorization, idempotency, verification and audit logging.
> - **Simulated:** ERP, LMS, Helpdesk and Task Management are lightweight systems with working APIs and persistent MongoDB records, placed behind replaceable adapter interfaces. The Integrations page labels them as simulated.

## Quick start

Prerequisites: Node 20+ (tested on 22.23), a MongoDB Atlas cluster whose Network Access list includes your egress IP(s), and a Gemini API key.

```bash
cp .env.example .env            # then fill in MONGODB_URI, GEMINI_API_KEY, GEMINI_MODEL
cd backend  && npm install
npm run check:connectivity      # ping MongoDB, read a demo record, test Gemini function calling
npm run seed                    # idempotent; npm run demo:reset wipes and reseeds demo data only
npm start                       # API on http://localhost:5000; spawns the MCP server automatically
cd ../frontend && npm install
npm run dev                     # UI on http://localhost:5173 (proxies /api to :5000)
```

### Environment variables

| Variable | Purpose |
|---|---|
| `MONGODB_URI` | Atlas connection string (server-side only) |
| `MONGODB_DB` | Database name, default `flowos`. Tests always use `flowos_test` |
| `MONGODB_DNS_SERVERS` | Public DNS servers used when the local resolver refuses `mongodb+srv` SRV lookups |
| `GEMINI_API_KEY` | Gemini key (server-side only, never sent to the browser) |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` (benchmarked primary; see [docs/BENCHMARK.md](docs/BENCHMARK.md)) |
| `GEMINI_FALLBACK_MODEL` | Optional, empty by default. Used once and logged if the primary times out or returns 503/504 after retries |
| `ENABLE_SIMULATION_CONTROLS` | Demo controls (reset, outage, simulated approver). On by default, off when `NODE_ENV=production` unless set to `true` |
| `GEMINI_TIMEOUT_MS` | Per-call timeout for the primary model (default 60000) |
| `PORT`, `FRONTEND_URL` | API port and CORS origin |

## Architecture

```
React UI ──REST──▶ Express API ──▶ Orchestrator (Discover/Analyze/Detect/Prioritize/Plan)
                                     │  Gemini function calling ──▶ MCP read tools
                                     │  Deterministic analysis (dates, dependencies, eligibility)
                                     │  Gemini structured plan ──▶ Policy validator
                                   Executor (Authorize/Execute/Verify/Report/Monitor)
                                     │  MCP client ──stdio──▶ MCP server (separate process)
                                     │                          └▶ Adapters ─▶ MongoDB
                                     └▶ verify_action (re-reads DB) ─▶ audit log ─▶ UI timeline
```

The design follows one rule: **the LLM proposes and deterministic code decides.**
- **Detection is deterministic.** Blockers, deadlines, escalation eligibility and dependency satisfaction are computed in code ([analysis.ts](backend/src/engine/analysis.ts)).
- **Every AI proposal is validated** ([validator.ts](backend/src/engine/validator.ts)): tool allowlist, MCP discovery, employee permission, Zod argument schemas, record ownership, business eligibility and in-plan duplicates. There is no approve or grant tool, so the employee cannot approve their own requests.
- **Write tools are gated twice.** The MCP server ([server.ts](backend/src/mcp/server.ts)) runs a write only if MongoDB holds an `APPROVED` action for an `EXECUTING` plan owned by the employee, with identical arguments. The backend injects the employee identity; the model never chooses it.
- **Idempotency keys come from business identity** (for example "ticket for REQ-2041"), not LLM wording. A unique index blocks repeats, and adapters also dedupe at the business level.
- **Verification re-reads the affected records.** The LLM's claims are never trusted ([verification.ts](backend/src/engine/verification.ts)).
- **Plan states are enforced** by a state machine with compare-and-set transitions ([stateMachine.ts](backend/src/engine/stateMachine.ts)).
- **A mitigation does not resolve a blocker.** A blocker closes only when its dependency is actually satisfied (for example the ERP request becomes `fulfilled`).

## Demo script

The 5-minute interview version with talking points is in [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md), and the architecture explanation is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Short version:


1. **Integrations:** show DB, MCP and AI as *Real*, the enterprise systems as *Simulated*, and the 15 MCP tools. Click **Reset demo data**.
2. **Overview:** TSK-301 (client deliverable, due today) is blocked by REQ-2041 (software access, overdue, no IT ticket). Mandatory LMS-501 is due tomorrow. Optionally click **Generate** for the AI briefing.
3. Click **Analyze My Workload**. The AI Workspace opens, and the lifecycle rail and timeline fill from real backend events: Gemini picks MCP read tools, then blockers are detected and prioritized. Planning takes about 10–15 seconds; any AI retries are shown in the timeline.
4. **Review the plan:** ticket, escalation, task comment and LMS reminder, each with its reason, arguments and an *authorization required* label. Expand "AI proposals blocked by the policy validator" and "Requires a person".
5. **Approve all**, then **Submit decisions** and **Confirm**, then **Execute authorized actions**. Watch MCP execution and the per-action database verification checks.
6. **Result:** status *Awaiting external resolution*. The summary states that TSK-301 is still blocked, and the Blocker Center shows the mitigations applied while the blocker stays active.
7. **Duplicates:** run the same command again. No second ticket or escalation is created (the validator rejects them, or they show as *Duplicate prevented*).
8. **Failure:** in Integrations, toggle **Simulate outage** on IT Helpdesk and run a ticket-related command. The ticket action shows *Failed* with the real error, and other approved actions still complete.
9. **Monitoring:** in the Blocker Center, click **Simulation · Approver fulfils REQ-2041** (this simulates an external actor and is not available to the AI), then **Re-check dependencies**. The blocker resolves and the waiting execution becomes *Verified*.

## Testing

```bash
cd backend
npm test                   # 20 unit + 24 integration tests (real MongoDB flowos_test + real MCP process)
npm run flagship           # Scenario A through the REST API with real Gemini (about 20 s)
npx tsx scripts/benchmark.ts <label> 3 --duplicate-run   # live benchmark with independent DB checks
cd ../frontend
npm run e2e:smoke          # visits every page in system Chrome, reports console errors
npm run e2e:ui             # 37 checks: navigation, controls, loading and error states, dashboard vs API
npm run e2e:flagship       # full flagship workflow by clicking through the UI with real Gemini
```

See [docs/PROGRESS.md](docs/PROGRESS.md) for recorded results and known limitations.
