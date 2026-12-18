import { GoogleGenAI, Type } from '@google/genai';
import { env, sanitize } from '../src/config.js';
const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY!, httpOptions: { timeout: 90000 } });
for (const model of ['gemini-3.5-flash-lite', 'gemini-3.5-flash']) {
  const t = Date.now();
  try {
    const r = await ai.models.generateContent({ model, contents: 'Retrieve tasks and ERP requests for the employee.', config: { tools: [{ functionDeclarations: [{ name: 'get_pending_tasks', description: 'List tasks', parameters: { type: Type.OBJECT, properties: {} } }, { name: 'get_erp_requests', description: 'List ERP requests', parameters: { type: Type.OBJECT, properties: {} } }] }] } });
    console.log(model, `${Date.now() - t}ms`, JSON.stringify(r.functionCalls?.map((f) => f.name)));
  } catch (e) { console.log(model, 'FAIL', `${Date.now() - t}ms`, sanitize(e).slice(0, 200)); }
}
process.exit(0);
