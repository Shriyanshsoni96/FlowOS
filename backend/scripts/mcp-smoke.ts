import { listMcpTools, callMcpTool, closeMcp } from '../src/mcp/client.js';
const tools = await listMcpTools();
console.log('discovered', tools.length, 'tools:', tools.map((t) => t.name).join(', '));
const r = await callMcpTool('get_task_dependencies', { employeeId: 'EMP-1001' });
console.log('get_task_dependencies ->', JSON.stringify(r).slice(0, 400));
const w = await callMcpTool('send_followup', { employeeId: 'EMP-1001', executionId: 'EXE-fake', actionId: 'A1', args: { requestId: 'REQ-2041', message: 'unauthorized attempt test' } });
console.log('unauthorized write ->', JSON.stringify(w));
await closeMcp(); process.exit(0);
