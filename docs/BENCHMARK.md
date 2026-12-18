# FlowOS — Live Model Benchmark (2026-12-18)

Every run executed the complete flagship workflow on real Gemini, the real MCP server and MongoDB Atlas, through the REST API (`backend/scripts/benchmark.ts`): reset demo → instruction → plan → approve all → execute → verify → monitor → report.
Correctness is checked **independently** from persistent records read back over the API, not from the plan's own claims. Raw data: [benchmark-results.json](benchmark-results.json) (harness runs) and the execution IDs below.

## Acceptance checks per run
1. The REQ-2041 → TSK-301 blocker is detected.
2. Tool selection includes: an IT ticket linked to REQ-2041, an escalation or follow-up on REQ-2041, and a reminder for LMS-501. It never tries to unblock TSK-301.
3. Every executed action is SUCCEEDED and VERIFIED, with 0 failures.
4. A second `/execute` call returns 409.
5. DB state: exactly 1 ticket and 1 escalation, a reminder exists, REQ-2041 is still `pending_approval` (no self-approval), and TSK-301 is still `blocked`.
6. Final status is `AWAITING_EXTERNAL_RESOLUTION`.
7. The dashboard counts and latest execution are updated.
8. Repeat run (no reset): no new ticket, escalation or reminder.

## Results — `gemini-3.5-flash-lite` (now the primary model)

| Run | Execution | Plan | Total | Actions (validated/proposed) | Verified | Checks |
|---|---|---|---|---|---|---|
| 1 (no retry yet) | EXE-261218-SE4X0 | 10 s | 18 s | 5/5 | 5/5 | ✅ all |
| 2 (no retry yet) | EXE-261218-5W4Q1 | — | 8 s | — | — | ❌ provider `503 UNAVAILABLE` (high demand); reported honestly |
| 3 (no retry yet) | EXE-261218-35ND4 | — | 10 s | — | — | ❌ provider `503 UNAVAILABLE`; reported honestly |
| 4 (with 503 retry) | EXE-261218-3GPAN | 11 s | 19 s | 4/4 | 4/4 | ✅ all |
| 5 (with 503 retry) | EXE-261218-B5D8L | 15 s | 25 s | 4/4 | 4/4 | ✅ all |
| 6 (with 503 retry) | EXE-261218-ARURK | 12 s | 21 s | 5/5 | 5/5 | ✅ all |
| 7 repeat, no reset | EXE-261218-LBLQJ | 15 s | 19 s | 2/2 | 2/2 | ✅ no new ticket or escalation proposed; both follow-ups `DUPLICATE_PREVENTED` |
| UI run (browser) | EXE-261218-E32J5 | 15 s | 32 s* | 5/5 | 5/5 | ✅ all; report visible in the UI |

*Includes browser automation and dialog steps.

- **Mean with retry, fresh runs:** plan **12.5 s**, end to end **21.8 s**. 0 validator rejections; tool selection correct in 100% of runs; verification 100%.
- After the 503 backoff retry was added, **4 of 4 harness runs passed every check.**

## Comparison — `gemini-3.5-flash` (previous primary)

| Execution | Outcome | Plan | Total |
|---|---|---|---|
| EXE-261218-LTF8T | ✅ all checks (4 actions verified) | 146 s | 196 s |
| EXE-261218-I3OJL | ✅ repeat run, duplicate prevented | 114 s | 146 s |
| EXE-261218-G77K7 | ❌ `504 DEADLINE_EXCEEDED` | — | ~360 s |
| EXE-261218-YPGQQ | ❌ `504 DEADLINE_EXCEEDED` (UI run) | — | ~120 s |
| EXE-261218-E3GVE, -EJKYO | ❌ `429 RESOURCE_EXHAUSTED` (per-model quota on this key) | — | — |

- **Single-request latency** (`scripts/model-latency.ts`, same function-calling prompt): flash-lite **0.8–1.0 s** vs flash **69 s**.

## Comparison summary

| Criterion | gemini-3.5-flash | gemini-3.5-flash-lite |
|---|---|---|
| End-to-end duration (success) | 146–196 s | **18–25 s** (about 8× faster) |
| Provider reliability observed | 2 of 4 attempts succeeded (504s), then quota exhausted | 503 spikes, absorbed by backoff retry: 4/4 with retry |
| Plan correctness / blocker detection | correct | correct |
| Tool selection | ticket, escalation, comment, reminder | ticket, escalation, follow-ups, reminder |
| Validator rejections | 0 | 0 |
| Verification accuracy | 100% | 100% |
| Duplicate handling on repeat | correct | correct |

**Decision:** `gemini-3.5-flash-lite` is configured as the primary model (`.env` `GEMINI_MODEL`, and the code default). It met every acceptance check, and correctness does not depend on model quality alone: blocker detection, eligibility, authorization, idempotency and verification are all deterministic code. The fallback model is disabled by default, because `gemini-3.5-flash` is quota-limited on this key and roughly 70× slower per call. It can be re-enabled with `GEMINI_FALLBACK_MODEL`.
