# FlowOS — System Architecture and Technical Specification

## Architecture Objective

Build a modular full-stack application capable of real AI
reasoning, enterprise tool execution, persistent operations
and execution verification.

Avoid unnecessary microservices and overengineering.

## Preferred Technology Stack

### Frontend
- React
- Vite
- TypeScript
- Tailwind CSS
- shadcn/ui where suitable
- Lucide React
- TanStack Query where useful

### Backend
- Node.js
- Express
- TypeScript
- Zod

### Database
- MongoDB Atlas
- Mongoose

### AI
- Gemini API
- Official supported Google AI SDK
- Structured AI outputs
- Function calling

### MCP
- Official Model Context Protocol SDK
- MCP client
- MCP server
- Validated tool contracts

### Testing
- Vitest or equivalent
- Supertest or equivalent
- Browser-based end-to-end testing where available

Choose stable, mutually compatible dependencies.

## System Architecture

Employee Dashboard
        |
REST API Backend
        |
AI Orchestration Engine
        |
Planning and Validation
        |
Authorization and Execution Engine
        |
MCP Client
        |
MCP Server
        |
Enterprise Integration Adapters
        |
ERP / LMS / Helpdesk / Task Management
        |
MongoDB
        |
Verification and Audit Logging

## Proposed Project Structure

FlowOS/
├── frontend/
├── backend/
├── mcp-server/
├── shared/
├── docs/
├── DESIGN.md
├── SYSTEM.md
├── AGENTS.md
├── CLAUDE.md
├── README.md
├── .env
├── .env.example
└── .gitignore

Adjust the folder structure if a simpler implementation
provides better reliability.

## Enterprise Integration Architecture

Use independent, replaceable service adapters.

Suggested interfaces:

- ERPAdapter
- LMSAdapter
- HelpdeskAdapter
- TaskManagementAdapter

Simulated adapters must execute actual database operations.

Future enterprise connectors should be implementable without
rewriting the core orchestration engine.

## Database Collections

### employees
- id
- name
- email
- departmentId
- role
- preferences

### tasks
- id
- userId
- title
- description
- priority
- status
- dueDate
- dependencies
- source

### erp_requests
- id
- userId
- requestType
- description
- status
- requestedAt
- dueDate
- followUps

### lms_courses
- id
- userId
- title
- status
- dueDate
- mandatory
- reminders

### support_tickets
- id
- userId
- title
- description
- priority
- status
- relatedRequestId
- createdAt

### blockers
- id
- userId
- affectedTaskIds
- rootCause
- source
- severity
- status
- detectedAt

### execution_plans
- id
- userId
- instruction
- actions
- status
- createdAt
- authorizedAt

### execution_logs
- id
- executionId
- actionId
- toolName
- status
- timestamp
- result
- verification
- error

### notifications
- id
- userId
- type
- message
- status
- scheduledAt

### policies — P1
- id
- title
- category
- content

Adjust schemas to match implementation requirements.

## AI Orchestration Engine

Implement the following stages:

1. Understand employee intent.
2. Retrieve employee context.
3. Retrieve relevant enterprise records.
4. Detect blockers and dependencies.
5. Prioritize relevant problems.
6. Generate structured action plans.
7. Validate the proposed actions.
8. Determine authorization requirements.
9. Execute authorized MCP tools.
10. Verify execution outcomes.
11. Persist audit records.
12. Return structured results.

Use deterministic logic where appropriate for dates,
permissions, dependencies and state transitions.

Use the LLM for natural-language understanding, contextual
reasoning, explanation and plan generation.

Do not rely on the LLM to enforce security.

## MCP Server

Implement genuine MCP tool discovery and invocation.

Suggested tools:

### Read tools

- get_employee_context
- get_pending_tasks
- get_erp_requests
- get_lms_courses
- get_support_tickets
- get_task_dependencies
- search_company_policy (P1)

### Write tools

- create_support_ticket
- send_followup
- schedule_reminder
- escalate_request
- add_task_comment
- update_task_status

### Verification tools

- verify_action
- get_request_status
- get_ticket_status

Every tool must have:

- A descriptive name
- A clear purpose
- Validated inputs
- Defined outputs
- Authorization rules
- Error handling

Prioritize tools required by the flagship workflow.

Never provide arbitrary database or shell access to the AI.

## Execution Plan Contract

Each action should contain:

- actionId
- toolName
- description
- arguments
- reason
- expectedOutcome
- requiresAuthorization
- authorizationStatus
- executionStatus
- verificationStatus
- idempotencyKey

The backend must validate every plan before execution.

## REST API Requirements

Suggested endpoints:

GET /api/health
GET /api/employee
GET /api/dashboard
GET /api/tasks
GET /api/erp/requests
GET /api/lms/courses
GET /api/helpdesk/tickets
GET /api/blockers
GET /api/integrations

POST /api/ai/briefing
POST /api/ai/command
POST /api/plans/:id/authorize
POST /api/plans/:id/execute

GET /api/executions
GET /api/executions/:id
GET /api/executions/:id/events

GET /api/policies (P1)

Use appropriate HTTP methods and status codes.

Provide consistent request and response contracts.

## Execution States

Support:

- DRAFT
- AWAITING_AUTHORIZATION
- AUTHORIZED
- REJECTED
- EXECUTING
- COMPLETED
- PARTIALLY_COMPLETED
- FAILED
- VERIFIED
- AWAITING_EXTERNAL_RESOLUTION

Maintain valid state transitions on the backend.

## Execution Verification

After a write operation:

1. Retrieve the affected record.
2. Validate that the expected change occurred.
3. Persist the verification result.
4. Return the verified outcome.

Never consider an operation successful solely because the LLM
claims it succeeded.

Never mark a business blocker as resolved unless its actual
dependency has been satisfied.

## Reliability

Implement:

- Input validation
- API timeouts
- Meaningful error responses
- Safe retries where appropriate
- Duplicate operation prevention
- Idempotency keys
- Partial failure handling
- Persistent execution history

Avoid retrying non-idempotent operations blindly.

## Environment Variables

Generate a .env.example containing required configuration.

Initial expected variables:

PORT=5000
NODE_ENV=development
MONGODB_URI=
GEMINI_API_KEY=
GEMINI_MODEL=
FRONTEND_URL=http://localhost:5173

Add further variables only when required.

Load secrets exclusively on the server.

Never expose actual credentials through:
- Frontend bundles
- Console output
- Logs
- API responses
- Git commits
- Documentation

## Credential Verification

At the beginning of development:

1. Check whether required environment variables exist.
2. Validate MongoDB connectivity.
3. Validate Gemini API authentication.
4. Verify that the configured model is available and supports
   required capabilities.
5. Report integration health accurately.

If credentials are missing, expired, invalid or rate-limited,
report the exact affected service, sanitized error and required
user action.

Continue building unrelated components while waiting.

Do not fabricate successful connectivity.

## Security Requirements

- Server-side authorization
- Tool allowlisting
- Zod validation
- Secret protection
- Restricted execution permissions
- Safe CORS configuration
- Appropriate rate limiting
- Prompt injection awareness
- Treat enterprise content as untrusted data
- Audit logging

Single-user scope does not eliminate the need for backend
authorization and action ownership checks.

The employee cannot approve their own restricted ERP requests
or grant themselves protected software access.

## Demo Dataset

Create a realistic, interconnected dataset for one employee.

Include:
- Multiple assigned tasks
- ERP requests with mixed statuses
- LMS courses with different deadlines
- Existing support tickets
- At least one genuine blocked deliverable

Use relative deadlines so the demo remains relevant when seeded.

Provide a safe, explicit demo reset command that operates only
on FlowOS demo data.

Repeated seeding must not create duplicate records.

## Testing Requirements

Verify:

- Database connectivity
- API functionality
- MCP tool discovery
- MCP tool invocation
- Gemini integration
- Structured output validation
- Dependency analysis
- Authorization enforcement
- Persistent write operations
- Execution verification
- Duplicate prevention
- Failure scenarios
- Frontend/backend integration
- Complete flagship workflow

## Definition of Done

A feature is complete only when:

- It is implemented.
- It is integrated.
- It has been tested.
- It handles relevant failures.
- Its results are accurately represented in the UI.

No hardcoded AI results or fabricated successful operations
are permitted.