import dns from 'node:dns';
import mongoose from 'mongoose';
import { env, sanitize } from './config.js';

let connecting: Promise<typeof mongoose> | null = null;
export const dbHealth = { connected: false, lastError: null as string | null, dnsFallbackUsed: false };

export async function connectDb(dbName = env.MONGODB_DB): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) return mongoose;
  if (connecting) return connecting;
  if (!env.MONGODB_URI) throw new Error('MONGODB_URI is not configured');
  const once = () => mongoose.connect(env.MONGODB_URI!, { dbName, serverSelectionTimeoutMS: 15000 });
  // Retry transient TLS/network rejections (e.g. rotating egress IPs vs. Atlas IP access list).
  const attempt = async () => {
    let last: unknown;
    for (let i = 0; i < 4; i++) {
      try { return await once(); } catch (e) {
        last = e; await mongoose.disconnect().catch(() => {});
        if (/querySrv/i.test(String((e as Error).message))) throw e;
        await new Promise((r) => setTimeout(r, 800 * (i + 1)));
      }
    }
    throw last;
  };
  connecting = (async () => {
    try {
      return await attempt();
    } catch (e) {
      const msg = String((e as Error).message);
      // Some local resolvers refuse SRV queries (querySrv ECONNREFUSED). Retry with public resolvers.
      if (/querySrv|ENOTFOUND|ECONNREFUSED|ETIMEOUT/i.test(msg) && env.MONGODB_URI!.startsWith('mongodb+srv')) {
        dns.setServers(env.MONGODB_DNS_SERVERS.split(',').map((s) => s.trim()).filter(Boolean));
        dbHealth.dnsFallbackUsed = true;
        return await attempt();
      }
      throw e;
    }
  })();
  try {
    const m = await connecting;
    dbHealth.connected = true; dbHealth.lastError = null;
    return m;
  } catch (e) {
    dbHealth.connected = false; dbHealth.lastError = sanitize(e);
    connecting = null;
    throw new Error(`MongoDB connection failed: ${sanitize(e)}`);
  }
}

export async function disconnectDb() { connecting = null; await mongoose.disconnect(); dbHealth.connected = false; }
