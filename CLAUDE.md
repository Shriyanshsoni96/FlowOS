# CLAUDE.md — FlowOS working context

Source of truth, in priority order (see AGENTS.md):
1. [AGENTS.md](AGENTS.md): engineering rules, prohibited actions, testing discipline.
2. [docs/Problemstatement.md](docs/Problemstatement.md): product requirements and acceptance criteria. AGENTS.md calls it `docs/PROBLEM_STATEMENT.md`; this is the actual file name.
3. [SYSTEM.md](SYSTEM.md): architecture, tools, data model, security.
4. [DESIGN.md](DESIGN.md): UI/UX specification.

Progress and status: [docs/PROGRESS.md](docs/PROGRESS.md). Plan: [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md).

## Layout
- `backend/`: Express 5, TypeScript (run with tsx; no build step), Mongoose, Zod, `@google/genai`, `@modelcontextprotocol/sdk`.
  - `src/mcp/server.ts`: MCP server, spawned by `src/mcp/client.ts` over stdio. **Never write to stdout in the server**; use `console.error`.
  - `src/mcp/toolPolicy.ts`: write-tool Zod schemas, permissions and idempotency keys, shared by the validator and the server.
  - `src/engine/`: analysis (pure), validator (pure), stateMachine, orchestrator, executor, verification, events.
  - `src/adapters/`: ERP, LMS, Helpdesk and Task adapters (simulated, Mongo-backed, replaceable).
- `frontend/`: React 19, Vite 8, Tailwind v4 (`@theme` tokens in `src/index.css`), TanStack Query, Lucide.

## Commands
- Backend: `npm start`, `npm test`, `npm run typecheck`, `npm run seed`, `npm run demo:reset`, `npm run check:connectivity`, `npm run flagship`.
- Frontend: `npm run dev`, `npm run build`, `npm run e2e:smoke`, `npm run e2e:ui`, `npm run e2e:flagship` (uses the system Chrome).
- Docs: docs/ARCHITECTURE.md, docs/DEMO_SCRIPT.md, docs/BENCHMARK.md.

## Gotchas
- The local DNS (127.0.0.1) refuses SRV queries. `db.ts` falls back to `MONGODB_DNS_SERVERS` automatically.
- The network has two rotating egress IPs; both must be on the Atlas access list. Without that, TLS alert 80 appears intermittently.
- The primary model is `gemini-3.5-flash-lite` (docs/BENCHMARK.md). `gemini-3.5-flash` is about 70× slower and its quota is exhausted on this key (429). `ai/gemini.ts` retries 503 "high demand" twice with backoff (2 s, 6 s), then uses the optional `GEMINI_FALLBACK_MODEL`; every retry and fallback is logged to the timeline. Planning runs asynchronously (202 status, then polling).
- Git: the repo was initialized 2026-12-18 on `main`; checkpoint `23d9f26` is the pre-stabilization baseline. `.env` and `node_modules` are ignored.
- When editing files with Python on this machine, always pass `encoding='utf-8'` to `open()`. The cp1252 default once failed mid-write and truncated `executor.ts` to 0 bytes.
- Vitest 5.x fails in this environment ("reading 'config'"), so the project pins vitest 3.
- Tests set `MONGODB_DB=flowos_test` and `FLOWOS_REPORT_AI=off` (vitest.config.ts). The report then falls back to a summary labeled as system-generated.
- Mongoose strips unknown fields: add new plan or action fields to `models.ts`.

## Rules carried from the user
- External service issues: at most two meaningfully different troubleshooting attempts, then report and continue unrelated work.
- Never present mocked connectivity or fabricated AI or execution results as real.
