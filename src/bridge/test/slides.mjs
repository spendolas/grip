// Grip in a Figma Slides file: what Figma lacks there is said clearly, and slides move. The fake follows what a real
// Slides file did on 2026-12-29 (no components, no pages, moveNodesToCoord takes ids and numbers).
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fakeFigma } from './_fake-figma.mjs';

const manifest = JSON.parse(readFileSync(new URL('../../../figma-plugin/manifest.json', import.meta.url), 'utf8'));
assert.deepEqual(manifest.editorType, ['figma', 'figjam', 'slides']);

const f = fakeFigma({ editorType: 'slides' });
for (const k of ['createComponent', 'createComponentFromNode', 'combineAsVariants', 'createPage']) delete f.figma[k];
f.figma.base64Encode = (b) => Buffer.from(b).toString('base64');
const moves = [];
f.figma.moveNodesToCoord = (ids, row, column) => {
  assert.ok(Array.isArray(ids) && ids.every((i) => typeof i === 'string'), 'ids, not nodes');
  for (const v of [row, column]) assert.ok(v === undefined || typeof v === 'number', 'Expected number, received ' + typeof v);
  moves.push([[...ids], row, column]);
};
const a = f.add(f.page, 'FRAME', { name: 'A' }), b = f.add(f.page, 'FRAME', { name: 'B' });
a.type = b.type = 'SLIDE';

// ---- 1. moving
await f.call('slides_move_nodes_to_coord', { nodeIds: [b.id], row: 0, column: 0 });
await f.call('slides_move_nodes_to_coord', { nodeIds: [a.id, b.id], row: '1' });
assert.deepEqual(moves, [[[b.id], 0, 0], [[a.id, b.id], 1, undefined]]);
await assert.rejects(f.call('slides_move_nodes_to_coord', { nodeIds: [a.id], row: -1 }), /row must be a whole number/);
await assert.rejects(f.call('slides_move_nodes_to_coord', { nodeIds: [a.id], row: 0, column: 'x' }), /column must be/);
await assert.rejects(f.call('slides_move_nodes_to_coord', { nodeIds: [], row: 0 }), /nodeIds required/);
await assert.rejects(f.call('slides_move_nodes_to_coord', { nodeIds: [a.id, '9:9'], row: 0 }), /9:9/);
assert.equal(moves.length, 2, 'nothing moves after a refusal');
await assert.rejects(fakeFigma().call('slides_move_nodes_to_coord', { nodeIds: ['0:1'], row: 0 }), /not_in_this_editor/, 'a design file no longer answers with success');
console.log('ok   moving slides');

// ---- 2. what Slides does not have
const before = f.page.children.length;
for (const [method, params, what] of [
  ['create_page', { name: 'P' }, 'pages'], ['create_component_from_node', { nodeId: a.id }, 'components'], ['combine_as_variants', { nodeIds: [a.id, b.id] }, 'variants'],
  ['create_component_set', { axes: { State: ['on', 'off'] }, template: a.id }, 'components'], ['create_node', { type: 'COMPONENT' }, 'components'],
  ['import_tree', { specs: [{ type: 'FRAME', children: [{ type: 'COMPONENT' }] }] }, 'components'],
]) await assert.rejects(f.call(method, params), new RegExp(`not_in_this_editor: .*${what} in Figma Slides files`), method);
assert.equal(f.page.children.length, before, 'nothing is left behind');
const d = fakeFigma(); assert.ok((await d.call('create_node', { type: 'COMPONENT' })).id, 'design files as before');
console.log('ok   clear messages for what Slides lacks');

// ---- 3. a skipped slide as PDF
a.isSkippedSlide = true;
a.exportAsync = async (s) => { if (s.format === 'PDF' && a.isSkippedSlide) throw new Error('Failed to export node. This node may not have any visible layers.'); return new Uint8Array([1]); };
await assert.rejects(f.call('export_node', { nodeId: a.id, format: 'PDF' }), /skipped slide as PDF.*isSkippedSlide/);
assert.ok((await f.call('export_node', { nodeId: a.id, format: 'PNG' })).data);
a.isSkippedSlide = false; assert.ok((await f.call('export_node', { nodeId: a.id, format: 'PDF' })).data);
a.exportAsync = async () => { throw new Error('other'); };
await assert.rejects(f.call('export_node', { nodeId: a.id, format: 'PDF' }), /^Error: other/);
console.log('ok   a skipped slide'); console.log('slides.mjs OK');
