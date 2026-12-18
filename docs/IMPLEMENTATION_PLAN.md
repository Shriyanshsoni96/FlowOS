# FlowOS — Implementation Plan

## Architecture (as built)
```
frontend/ (React + Vite + TS + Tailwind v4 + TanStack Query + Lucide)
   │  REST (polling for live timeline)
backend/  (Express 5 + TS + Zod + Mongoose)
   ├─ api/routes.ts            REST endpoints
   ├─ engine/orchestrator.ts   Discover→Analyze→Detect→Prioritize→Plan (Gemini)
   ├─ engine/analysis.ts       deterministic blocker/dependency/priority logic
   ├─ engine/validator.ts      plan validation, tool allowlist, ownership, policy
   ├─ engine/executor.ts       Authorize→Execute→Verify→Report→Monitor
   ├─ engine/stateMachine.ts   valid plan state transitions
   ├─ ai/gemini.ts             @google/genai (function calling + structured output)
   ├─ mcp/client.ts            official MCP SDK client (stdio)
   ├─ mcp/server.ts            official MCP SDK server (separate process)
   ├─ mcp/toolPolicy.ts        tool categories + authorization rules
   ├─ adapters/                ERPAdapter, LMSAdapter, HelpdeskAdapter, TaskAdapter (Mongo-backed simulations)
   └─ models.ts                Mongoose schemas
MongoDB Atlas (db: flowos; tests use flowos_test)
```

## Key decisions
- MCP server runs as a **separate child process** over stdio; the backend discovers tools via `tools/list` and invokes via `tools/call`.
- Write tools are double-gated: backend validator + the MCP server re-checks in MongoDB that the action is APPROVED and the plan is EXECUTING.
- Identity (`employeeId`) is injected server-side, never chosen by the LLM.
- LLM proposes; deterministic code decides blockers, eligibility, idempotency, verification and blocker resolution.
- Idempotency key = SHA-256 of tool + canonical business arguments; a unique index in `idempotency_records` blocks duplicates. Adapters also dedupe at the business level (one open ticket per ERP request, one pending reminder per course/day).
- Integration failure simulation (per-adapter outage switch) is explicit and labeled as simulation.
- Node DNS fallback to public resolvers for `mongodb+srv` when the local resolver refuses SRV queries.

## Phases
1. Foundation: env validation, DB, models, idempotent seed/reset ✅ target 25 min
2. Adapters + REST reads — 15 min
3. MCP server/client + Gemini — 25 min
4. Flagship workflow engine — 30 min
5. Frontend — 35 min
6. Tests (unit + integration + scenarios A–E) — 20 min
