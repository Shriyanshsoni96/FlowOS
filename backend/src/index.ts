import { createApp } from './app.js';
import { connectDb } from './db.js';
import { getMcpClient } from './mcp/client.js';
import { env, sanitize } from './config.js';
import { seedDemo } from './seed.js';

const app = createApp();
app.listen(env.PORT, () => console.log(`[flowos] API listening on http://localhost:${env.PORT}`));

// Connectivity is checked at startup and reported honestly via /api/health and /api/integrations.
connectDb().then(async () => { console.log('[flowos] MongoDB connected'); await seedDemo(); console.log('[flowos] demo data ensured (idempotent)'); })
  .catch((e) => console.error('[flowos] MongoDB unavailable:', sanitize(e)));
getMcpClient().then(() => console.log('[flowos] MCP server connected')).catch((e) => console.error('[flowos] MCP unavailable:', sanitize(e)));
