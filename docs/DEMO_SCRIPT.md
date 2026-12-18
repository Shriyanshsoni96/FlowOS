# FlowOS — 5-Minute Interview Demo Script

## Before the interview (about 3 min)
```bash
cd backend  && npm start          # wait for "MCP server connected" and "demo data ensured"
cd frontend && npm run dev        # open http://localhost:5173
```
1. Go to **Integrations** and click **Reset demo data**, then **Reset** (deadlines are re-anchored to today).
2. Check that the header shows **All systems connected** and the AI panel shows `gemini-3.5-flash-lite`.
3. Leave the browser on **Overview**. Optional: keep **Execution History** open in a second tab.

---

## 0:00–0:40 · The problem (Overview)
**Say:** "Employees lose time chasing work across ERP, LMS, helpdesk and project tools. FlowOS is an orchestration layer: it doesn't just chat, it acts, with the employee's authorization, and proves what it did."

**Show:** the greeting line, then the **Active blockers** card and **Prioritized actions**.
- "TSK-301, a client deliverable, is due today. It's blocked because software-access request REQ-2041 is overdue, and nobody has opened an IT ticket. Mandatory security training is due tomorrow."
- "These priorities are computed deterministically from live records, not guessed by the model."

## 0:40–1:40 · Intent to plan (AI Workspace)
**Click:** **Analyze My Workload**.

**Say while it runs (about 10–15 s):**
- "The lifecycle rail and timeline are real backend events persisted in MongoDB, not an animation."
- "First, Gemini picks which MCP read tools to call using function calling. Each call goes to a real MCP server running as a separate process."
- "Then deterministic code detects the blocker: REQ-2041 is overdue, has no linked ticket, and blocks TSK-301."

**Show:** the timeline lines **Blocker (critical)** and **Plan generated: N proposed, N validated**.

## 1:40–2:40 · Authorization (the plan)
**Show:** the plan cards (ticket, escalation, follow-up, reminder). Expand **Show tool call details** on one card: arguments, expected outcome, idempotency key.
- "Every write needs my authorization. FlowOS cannot grant me access or approve my own request; that tool simply doesn't exist."
- Expand **Requires a person — not automatable**: "The model also says what it can't do, for example the approval itself."

**Click:** **Reject** on the follow-up for REQ-2038, then **Approve** on the rest. Then **Submit decisions**, **Confirm**, and **Execute authorized actions**.
- "Rejected actions are never executed. The MCP server itself checks the database for my approval before any write."

## 2:40–3:40 · Execute, verify, report
**Show:** timeline entries for **Executing ... via MCP**, then **Verified** with green check chips (ticket record exists, linked to ERP request, ...).
- "Success is never taken from the model's word. After each write, FlowOS re-reads the record."

**Show:** the **result summary**. Status is **Awaiting external resolution**, and the box says *TSK-301 remains blocked*.
- "This is the key honesty point. A ticket and an escalation are mitigations. The deliverable stays blocked until access is actually granted, and FlowOS keeps monitoring it."

## 3:40–4:30 · Reliability (pick one or both)
- **Duplicates:** click the first suggested command again. "No second ticket or escalation. The validator sees they exist, and if a stale plan tried anyway, the idempotency key would mark it *Duplicate prevented*."
- **Failure honesty:** go to Integrations and toggle **Simulate outage** on IT Helpdesk. In Blocker Center click **Generate resolution plan**, then approve and execute. "The ticket action shows *Failed* with the real error and other actions still run; nothing fake is shown." Turn the outage off again.

## 4:30–5:00 · Close the loop (Blocker Center)
**Click:** **Simulation · Approver fulfils REQ-2041** (it simulates the IT approver, an external actor the AI can't impersonate), then **Re-check dependencies**.
- "Now the dependency is satisfied, so the blocker resolves and the waiting execution becomes *Verified*."
- Wrap up: "Wide applicability, narrow scope, deep execution: real AI, a real MCP server, real persistence, enforced authorization, verified outcomes, and an honest audit trail in **Execution History**."

---

## Likely questions (short answers)
- **Why not let the LLM decide everything?** Dates, eligibility, permissions and state transitions must be correct every time. The LLM proposes and code decides; see [ARCHITECTURE.md](ARCHITECTURE.md).
- **Which parts are simulated?** Only the four enterprise systems. They have working APIs and persistent MongoDB data behind replaceable adapters. AI, MCP, the database, authorization and verification are real.
- **What if Gemini is down?** 503s get a short retry, then one logged fallback model. If both fail, the plan is marked *Failed* with the provider error and nothing is fabricated.
- **How do you prevent double execution?** A compare-and-set state machine (a second execute gets 409), plus business-identity idempotency keys behind a unique index, plus adapter-level dedupe.
- **What's next?** Real connectors behind the adapters, SSO, a background monitoring scheduler, SSE streaming, and a policy knowledge base (RAG).

## If something goes wrong live
- **Plan shows Failed (AI provider error):** "This is the honest-failure path." Click the suggested command again; retries are safe.
- **Need a clean slate:** Integrations, then **Reset demo data**.
