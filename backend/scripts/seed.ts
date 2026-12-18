import { connectDb, disconnectDb } from '../src/db.js';
import { seedDemo, resetDemo } from '../src/seed.js';
const reset = process.argv.includes('--reset');
await connectDb();
console.log(reset ? 'Resetting FlowOS demo data (demo:true documents only)...' : 'Seeding FlowOS demo data (idempotent)...');
console.log(await (reset ? resetDemo() : seedDemo()));
await disconnectDb();
