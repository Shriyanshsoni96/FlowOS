import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env, sanitize } from '../config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverEntry = path.resolve(here, 'server.ts');

let client: Client | null = null;
let connecting: Promise<Client> | null = null;
export const mcpHealth = { connected: false, toolCount: 0, lastError: null as string | null, lastCallAt: null as string | null };

export async function getMcpClient(): Promise<Client> {
  if (client) return client;
  if (connecting) return connecting;
  connecting = (async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', serverEntry],
      env: { ...(process.env as Record<string, string>), MONGODB_DB: env.MONGODB_DB },
      stderr: 'inherit',
    });
    const c = new Client({ name: 'flowos-backend', version: '1.0.0' });
    transport.onclose = () => { client = null; mcpHealth.connected = false; };
    await c.connect(transport);
    const tools = await c.listTools();
    mcpHealth.connected = true; mcpHealth.toolCount = tools.tools.length; mcpHealth.lastError = null;
    client = c;
    return c;
  })();
  try { return await connecting; } catch (e) { mcpHealth.lastError = sanitize(e); throw e; } finally { connecting = null; }
}

export async function listMcpTools() {
  const c = await getMcpClient();
  return (await c.listTools()).tools;
}

export interface ToolCallOutcome { ok: boolean; data?: any; error?: { code: string; message: string } }

/** Invoke an MCP tool and normalise the result. Errors from the server are surfaced verbatim (sanitized). */
export async function callMcpTool(name: string, args: Record<string, unknown>, timeoutMs = 30000): Promise<ToolCallOutcome> {
  const c = await getMcpClient();
  mcpHealth.lastCallAt = new Date().toISOString();
  try {
    const res: any = await c.callTool({ name, arguments: args }, undefined, { timeout: timeoutMs });
    const text = res.content?.find((x: any) => x.type === 'text')?.text ?? '{}';
    let parsed: any; try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
    if (res.isError) return { ok: false, error: parsed.error ?? { code: 'TOOL_ERROR', message: sanitize(text) } };
    return { ok: true, data: res.structuredContent?.data ?? parsed };
  } catch (e) {
    return { ok: false, error: { code: 'MCP_TRANSPORT', message: sanitize(e) } };
  }
}

export async function closeMcp() { try { await client?.close(); } catch { /* ignore */ } client = null; }
