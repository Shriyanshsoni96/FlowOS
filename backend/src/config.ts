import { config as loadEnv } from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const here = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.resolve(here, '..', '..', '.env'), quiet: true });

const schema = z.object({
  PORT: z.coerce.number().default(5000),
  NODE_ENV: z.string().default('development'),
  MONGODB_URI: z.string().optional(),
  MONGODB_DB: z.string().default('flowos'),
  MONGODB_DNS_SERVERS: z.string().default('8.8.8.8,1.1.1.1'),
  GEMINI_API_KEY: z.string().optional(),
  // Benchmarked 2026-12-18: flash-lite met all acceptance checks at ~20 s per workflow; see docs/BENCHMARK.md.
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  // Optional: used once, transparently, when the primary model times out or is overloaded. Empty (default) disables.
  GEMINI_FALLBACK_MODEL: z.string().default(''),
  GEMINI_TIMEOUT_MS: z.coerce.number().default(60000),
  FRONTEND_URL: z.string().default('http://localhost:5173'),
  // Demo-only controls (reset, outage injection, simulated approver). Off in production unless explicitly enabled.
  ENABLE_SIMULATION_CONTROLS: z.enum(['true', 'false']).optional(),
});

export const env = schema.parse(process.env);
export const simulationControlsEnabled = env.ENABLE_SIMULATION_CONTROLS ? env.ENABLE_SIMULATION_CONTROLS === 'true' : env.NODE_ENV !== 'production';
export const geminiModelSource = process.env.GEMINI_MODEL ? 'env' : 'default';

/** Remove anything that looks like a credential from error text before logging/returning it. */
export function sanitize(input: unknown): string {
  let s = input instanceof Error ? input.message : String(input);
  s = s.replace(/mongodb(\+srv)?:\/\/[^@\s]+@/gi, 'mongodb$1://<redacted>@');
  s = s.replace(/AIza[0-9A-Za-z_-]{20,}/g, '<redacted-key>');
  s = s.replace(/([?&]key=)[^&\s]+/gi, '$1<redacted>');
  if (env.GEMINI_API_KEY) s = s.split(env.GEMINI_API_KEY).join('<redacted-key>');
  return s.slice(0, 600);
}
