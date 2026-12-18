import mongoose from 'mongoose';
import { GoogleGenAI, Type } from '@google/genai';
import { env, sanitize, geminiModelSource } from '../src/config.js';
import { connectDb, disconnectDb, dbHealth } from '../src/db.js';
try {
  await connectDb();
  const ping = await mongoose.connection.db!.admin().command({ ping: 1 });
  const emp = await mongoose.connection.db!.collection('employees').findOne({ id: 'EMP-1001' }, { projection: { id: 1, name: 1, role: 1 } });
  console.log('MongoDB: ping', JSON.stringify(ping), '| demo record:', emp ? `${emp.id} ${emp.name} (${emp.role})` : 'NOT FOUND', '| dnsFallback:', dbHealth.dnsFallbackUsed);
} catch (e) { console.log('MongoDB: FAIL', sanitize(e)); }
await disconnectDb().catch(() => {});
try {
  const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY!, httpOptions: { timeout: 60000 } });
  const t = Date.now();
  const r = await ai.models.generateContent({ model: env.GEMINI_MODEL, contents: 'Look up the tasks for employee EMP-1001.', config: { tools: [{ functionDeclarations: [{ name: 'get_pending_tasks', description: 'List tasks', parameters: { type: Type.OBJECT, properties: { employeeId: { type: Type.STRING } }, required: ['employeeId'] } }] }] } });
  console.log(`Gemini: model=${env.GEMINI_MODEL} (source: ${geminiModelSource}) auth OK, function call ->`, JSON.stringify(r.functionCalls?.map((f) => ({ name: f.name, args: f.args }))), `${Date.now() - t}ms`);
} catch (e) { console.log('Gemini: FAIL', sanitize(e)); }
process.exit(0);
