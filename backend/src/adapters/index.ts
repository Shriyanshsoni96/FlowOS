import { mongoErpAdapter } from './erp.js';
import { mongoLmsAdapter } from './lms.js';
import { mongoHelpdeskAdapter } from './helpdesk.js';
import { mongoTaskAdapter } from './tasks.js';
// Replaceable: swap these implementations for real enterprise connectors without touching the engine.
export const adapters = { erp: mongoErpAdapter, lms: mongoLmsAdapter, helpdesk: mongoHelpdeskAdapter, tasks: mongoTaskAdapter };
export * from './common.js';
