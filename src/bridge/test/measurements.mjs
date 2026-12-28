// Measurements: reading uses the page's own functions and works in the design editor. Figma lets a plugin add, edit
// or delete them only in Dev Mode, where Grip does not run, so those say so instead of failing obscurely.
import assert from 'node:assert';
import { fakeFigma } from './_fake-figma.mjs';

const { figma, page, page2, call, add } = fakeFigma();
const a = add(page, 'FRAME', { name: 'A' }), b = add(page, 'FRAME', { name: 'B' }), far = add(page2, 'FRAME', { name: 'Far' });
const mk = (id, s, e) => ({ id, start: { node: s, side: 'RIGHT' }, end: { node: e, side: 'LEFT' }, offset: { type: 'INNER', relative: 0 }, freeText: '' });
page.getMeasurements = () => [mk('m1', a, b)];
page.getMeasurementsForNode = (n) => (n === a || n === b ? [mk('m1', a, b)] : []);
page2.getMeasurements = () => [];
page2.getMeasurementsForNode = () => [mk('m2', far, far)];

const want = { id: 'm1', start: { nodeId: a.id, nodeName: 'A', side: 'RIGHT' }, end: { nodeId: b.id, nodeName: 'B', side: 'LEFT' }, offset: { type: 'INNER', relative: 0 }, freeText: '' };
assert.deepStrictEqual(await call('get_measurements'), [want], 'plain data, no live nodes');
assert.deepStrictEqual(await call('get_measurements_for_node', { nodeId: a.id }), [want]);
assert.strictEqual((await call('get_measurements_for_node', { nodeId: far.id }))[0].id, 'm2', "asks the node's own page");
for (const [m, p] of [['add_measurement', { startNodeId: a.id, endNodeId: b.id }], ['edit_measurement', { measurementId: 'm1' }], ['delete_measurement', { measurementId: 'm1' }]]) {
  await assert.rejects(call(m, p), /measurement_needs_dev_mode: .*Dev Mode.*limit is Figma's/s, m);
}
delete page.getMeasurements;
figma.currentPage = page;
await assert.rejects(call('get_measurements'), /measurements_unavailable/, 'an editor without measurements (FigJam) is told so');
console.log('measurements.mjs OK');
