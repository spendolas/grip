// load_brushes: Figma wants the kind of brush each time (a call without one always failed until 0.19.0).
import assert from 'node:assert';
import { TOOLS } from '../dist/tools.js';
import { fakeFigma } from './_fake-figma.mjs';

const f = fakeFigma(); let asked = [];
f.figma.loadBrushesAsync = async (t) => { if (t !== 'STRETCH' && t !== 'SCATTER') throw new Error('Invalid option: expected one of "STRETCH"|"SCATTER"'); asked.push(t); };
assert.deepEqual(await f.call('load_brushes'), { loaded: ['STRETCH', 'SCATTER'] }); assert.deepEqual(asked, ['STRETCH', 'SCATTER']);
for (const type of ['STRETCH', 'SCATTER']) { asked = []; assert.deepEqual(await f.call('load_brushes', { type }), { loaded: [type] }); assert.deepEqual(asked, [type]); }
f.figma.loadBrushesAsync = async () => { throw new Error('offline'); };
await assert.rejects(f.call('load_brushes'), /offline/, 'a failure is not reported as loaded');
delete f.figma.loadBrushesAsync;
await assert.rejects(f.call('load_brushes'), /not_in_this_editor/);
const { schema } = TOOLS.find((t) => t.name === 'load_brushes');
assert.ok(schema.safeParse({}).success && schema.safeParse({ type: 'SCATTER' }).success && !schema.safeParse({ type: 'OTHER' }).success);
console.log('brushes.mjs OK');
