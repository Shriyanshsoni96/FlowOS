import mongoose, { Schema } from 'mongoose';

const opts = { versionKey: false as const, timestamps: false };

const EmployeeSchema = new Schema({
  id: { type: String, required: true, unique: true },
  name: String, email: String, departmentId: String, department: String, role: String,
  managerName: String, location: String, timezone: String,
  permissions: [String],
  preferences: { type: Schema.Types.Mixed, default: {} },
  demo: { type: Boolean, default: true },
}, opts);

const DependencySchema = new Schema({
  type: { type: String, enum: ['erp_request', 'task', 'lms_course', 'support_ticket'] },
  refId: String, description: String,
}, { _id: false });

const CommentSchema = new Schema({ author: String, text: String, at: Date, idempotencyKey: String }, { _id: false });

const TaskSchema = new Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, index: true }, title: String, description: String,
  priority: { type: String, enum: ['critical', 'high', 'medium', 'low'] },
  status: { type: String, enum: ['todo', 'in_progress', 'blocked', 'done'] },
  dueDate: Date, dependencies: [DependencySchema], source: { type: String, default: 'Task Management' },
  project: String, businessImpact: String, comments: [CommentSchema], updatedAt: Date,
  demo: { type: Boolean, default: true },
}, opts);

const FollowUpSchema = new Schema({
  kind: { type: String, enum: ['followup', 'escalation'] }, message: String, at: Date, by: String,
  escalatedTo: String, idempotencyKey: String,
}, { _id: false });

const ErpRequestSchema = new Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, index: true },
  requestType: { type: String, enum: ['software_access', 'procurement', 'expense', 'leave', 'hardware'] },
  title: String, description: String,
  status: { type: String, enum: ['submitted', 'pending_approval', 'approved', 'fulfilled', 'rejected'] },
  approver: String, approverRole: String, escalationContact: String,
  requestedAt: Date, dueDate: Date, followUps: [FollowUpSchema], escalationLevel: { type: Number, default: 0 },
  fulfilment: { _id: false, by: String, byName: String, note: String, at: Date },
  updatedAt: Date, demo: { type: Boolean, default: true },
}, opts);

const ReminderSchema = new Schema({ scheduledAt: Date, channel: String, note: String, idempotencyKey: String, createdAt: Date }, { _id: false });

const LmsCourseSchema = new Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, index: true }, title: String, category: String,
  status: { type: String, enum: ['not_started', 'in_progress', 'completed'] },
  progress: Number, durationMinutes: Number, dueDate: Date, mandatory: Boolean,
  reminders: [ReminderSchema], demo: { type: Boolean, default: true },
}, opts);

const SupportTicketSchema = new Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, index: true }, title: String, description: String,
  priority: { type: String, enum: ['critical', 'high', 'medium', 'low'] },
  status: { type: String, enum: ['open', 'in_progress', 'resolved', 'closed'] },
  category: String, relatedRequestId: String, assignedGroup: String,
  createdAt: Date, updatedAt: Date, followUps: [CommentSchema], idempotencyKey: String,
  createdBy: String, resolution: { _id: false, by: String, byName: String, note: String, at: Date }, demo: { type: Boolean, default: true },
}, opts);

const BlockerSchema = new Schema({
  key: { type: String, required: true, unique: true },
  userId: { type: String, index: true }, affectedTaskIds: [String],
  rootCause: String, rootCauseRef: { type: { type: String }, id: String },
  source: String, severity: { type: String, enum: ['critical', 'high', 'medium', 'low'] },
  status: { type: String, enum: ['active', 'mitigation_in_progress', 'resolved'] },
  detectedAt: Date, updatedAt: Date, resolvedAt: Date, resolutionEvidence: [String],
  evidence: [String], recommendedActions: [String],
  mitigations: [{ _id: false, executionId: String, actionId: String, toolName: String, summary: String, at: Date }],
  demo: { type: Boolean, default: true },
}, opts);

const ActionSchema = new Schema({
  actionId: String, toolName: String, description: String, arguments: Schema.Types.Mixed,
  reason: String, expectedOutcome: String, priority: Number,
  requiresAuthorization: Boolean,
  authorizationStatus: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED', 'NOT_REQUIRED'] },
  executionStatus: { type: String, enum: ['PENDING', 'SKIPPED', 'EXECUTING', 'SUCCEEDED', 'FAILED', 'DUPLICATE_PREVENTED'] },
  verificationStatus: { type: String, enum: ['PENDING', 'VERIFIED', 'FAILED', 'NOT_APPLICABLE'] },
  idempotencyKey: String, previouslyExecutedIn: String, result: Schema.Types.Mixed, verification: Schema.Types.Mixed, error: String,
  startedAt: Date, completedAt: Date,
}, { _id: false });

const ExecutionPlanSchema = new Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, index: true }, instruction: String,
  status: { type: String },
  intent: String, aiSummary: String, aiModel: String, aiFallbacks: [Schema.Types.Mixed], aiRetries: [Schema.Types.Mixed],
  analysis: Schema.Types.Mixed, retrieval: Schema.Types.Mixed,
  actions: [ActionSchema], rejectedProposals: [Schema.Types.Mixed],
  statusHistory: [{ _id: false, from: String, to: String, at: Date, reason: String }],
  report: Schema.Types.Mixed, unresolvedDependencies: [Schema.Types.Mixed],
  createdAt: Date, authorizedAt: Date, startedAt: Date, completedAt: Date, error: String,
  demo: { type: Boolean, default: true },
}, opts);

const ExecutionLogSchema = new Schema({
  executionId: { type: String, index: true }, seq: Number,
  stage: String, eventType: String, actionId: String, toolName: String,
  status: { type: String, enum: ['info', 'running', 'success', 'warning', 'error'] },
  message: String, result: Schema.Types.Mixed, verification: Schema.Types.Mixed, error: String,
  timestamp: Date, demo: { type: Boolean, default: true },
}, opts);

const NotificationSchema = new Schema({
  id: { type: String, required: true, unique: true },
  userId: { type: String, index: true }, type: String, message: String,
  status: { type: String, enum: ['scheduled', 'sent', 'read', 'cancelled'] },
  scheduledAt: Date, relatedRef: { type: { type: String }, id: String }, idempotencyKey: String,
  createdAt: Date, demo: { type: Boolean, default: true },
}, opts);

const IdempotencySchema = new Schema({
  key: { type: String, required: true, unique: true },
  executionId: String, actionId: String, toolName: String,
  status: { type: String, enum: ['in_progress', 'succeeded', 'failed'] },
  result: Schema.Types.Mixed, createdAt: Date, updatedAt: Date, demo: { type: Boolean, default: true },
}, opts);

const IntegrationStateSchema = new Schema({
  system: { type: String, required: true, unique: true },
  simulateOutage: { type: Boolean, default: false },
  lastSuccessAt: Date, lastErrorAt: Date, lastError: String, requestCount: { type: Number, default: 0 },
  demo: { type: Boolean, default: true },
}, opts);

/** Audit trail for human actions taken outside the AI workflow (e.g. IT Support fulfilling access). */
const AuditEventSchema = new Schema({
  id: { type: String, required: true, unique: true },
  actorId: { type: String, index: true }, actorName: String, persona: String,
  action: String, targetType: String, targetId: { type: String, index: true },
  subjectUserId: { type: String, index: true }, before: Schema.Types.Mixed, after: Schema.Types.Mixed, note: String,
  at: Date, demo: { type: Boolean, default: true },
}, opts);

const BriefingSchema = new Schema({
  userId: { type: String, index: true }, content: Schema.Types.Mixed, model: String, generatedAt: Date,
  demo: { type: Boolean, default: true },
}, opts);

export const Employee = mongoose.model('Employee', EmployeeSchema, 'employees');
export const Task = mongoose.model('Task', TaskSchema, 'tasks');
export const ErpRequest = mongoose.model('ErpRequest', ErpRequestSchema, 'erp_requests');
export const LmsCourse = mongoose.model('LmsCourse', LmsCourseSchema, 'lms_courses');
export const SupportTicket = mongoose.model('SupportTicket', SupportTicketSchema, 'support_tickets');
export const Blocker = mongoose.model('Blocker', BlockerSchema, 'blockers');
export const ExecutionPlan = mongoose.model('ExecutionPlan', ExecutionPlanSchema, 'execution_plans');
export const ExecutionLog = mongoose.model('ExecutionLog', ExecutionLogSchema, 'execution_logs');
export const Notification = mongoose.model('Notification', NotificationSchema, 'notifications');
export const IdempotencyRecord = mongoose.model('IdempotencyRecord', IdempotencySchema, 'idempotency_records');
export const IntegrationState = mongoose.model('IntegrationState', IntegrationStateSchema, 'integration_states');
export const Briefing = mongoose.model('Briefing', BriefingSchema, 'briefings');
export const AuditEvent = mongoose.model('AuditEvent', AuditEventSchema, 'audit_events');

export const ALL_MODELS = [Employee, Task, ErpRequest, LmsCourse, SupportTicket, Blocker, ExecutionPlan, ExecutionLog, Notification, IdempotencyRecord, IntegrationState, Briefing, AuditEvent];
