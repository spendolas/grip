// Measurements: read, add, edit and delete through the page's own functions, which work in the design editor. The
// fake refuses what Figma refuses, with Figma's words (copied from a real file), and those must reach the agent.
import assert from 'node:assert';
import { fakeFigma } from './_fake-figma.mjs';

const { figma, page, page2, call, add } = fakeFigma();
const a = add(page, 'FRAME', { name: 'A' }), b = add(page, 'FRAME', { name: 'B' }), far = add(page2, 'FRAME', { name: 'Far' }), far2 = add(page2, 'FRAME', { name: 'Far 2' });
const axis = (s) => (s === 'LEFT' || s === 'RIGHT' ? 'x' : 'y');
let n = 0;
for (const p of [page, page2]) {
  const all = [], mine = (x) => p.children.includes(x);
  const find = (id, fn) => { const m = all.find((x) => x.id === id); if (!m) throw new Error(`in ${fn}: Couldn't find measurement on the current page`); return m; };
  p.getMeasurements = () => [...all];
  p.getMeasurementsForNode = (x) => all.filter((m) => m.start.node === x || m.end.node === x);
  p.addMeasurement = (start, end, o = {}) => {
    if (!mine(start.node)) throw new Error('in addMeasurement: Start node is not on the current page');
    if (!mine(end.node)) throw new Error('in addMeasurement: End node is not on the current page');
    if (axis(start.side) !== axis(end.side)) throw new Error(`in addMeasurement: Measurement start side ${start.side} and end side ${end.side} must be on the same axis`);
    const m = { id: `m${++n}`, start, end, offset: o.offset ?? { type: 'INNER', relative: 0 }, freeText: o.freeText ?? '' };
    all.push(m);
    return m;
  };
  p.editMeasurement = (id, v) => { const m = find(id, 'editMeasurement'); for (const k of Object.keys(v)) { assert.notStrictEqual(v[k], undefined, `${k} is left out, not sent as undefined`); m[k] = v[k]; } return m; };
  p.deleteMeasurement = (id) => { all.splice(all.indexOf(find(id, 'deleteMeasurement')), 1); };
}

const want = { id: 'm1', start: { nodeId: a.id, nodeName: 'A', side: 'RIGHT' }, end: { nodeId: b.id, nodeName: 'B', side: 'LEFT' }, offset: { type: 'OUTER', fixed: 24 }, freeText: 'gap' };
assert.deepStrictEqual(await call('add_measurement', { startNodeId: a.id, endNodeId: b.id, startSide: 'RIGHT', endSide: 'LEFT', offset: '{"type":"OUTER","fixed":24}', freeText: 'gap' }), want, 'plain data, no live nodes; an offset sent as text is read');
assert.deepStrictEqual(await call('get_measurements'), [want]);
assert.deepStrictEqual(await call('get_measurements_for_node', { nodeId: a.id }), [want]);

assert.deepStrictEqual(await call('edit_measurement', { measurementId: 'm1', freeText: '' }), { ...want, freeText: '' }, 'an empty text clears it, the offset stays');
const inner = { type: 'INNER', relative: 0.5 };
assert.deepStrictEqual(await call('edit_measurement', { measurementId: 'm1', offset: inner }), { ...want, offset: inner, freeText: '' });

const top = await call('add_measurement', { startNodeId: a.id, endNodeId: b.id });
assert.deepStrictEqual([top.start.side, top.end.side, top.offset, top.freeText], ['TOP', 'TOP', { type: 'INNER', relative: 0 }, ''], 'defaults');
assert.deepStrictEqual(await call('delete_measurement', { measurementId: top.id }), { success: true });
assert.strictEqual((await call('get_measurements')).length, 1);

const other = await call('add_measurement', { startNodeId: far.id, endNodeId: far2.id });
assert.strictEqual((await call('get_measurements_for_node', { nodeId: far.id }))[0].id, other.id, "uses the layers' own page, not the current one");

await assert.rejects(call('add_measurement', { startNodeId: a.id, endNodeId: b.id, startSide: 'LEFT', endSide: 'TOP' }), /must be on the same axis/, "Figma's reason is passed on");
await assert.rejects(call('add_measurement', { startNodeId: a.id, endNodeId: far.id }), /End node is not on the current page/);
await assert.rejects(call('edit_measurement', { measurementId: 'nope', freeText: 'x' }), /Couldn't find measurement/);
await assert.rejects(call('delete_measurement', { measurementId: 'nope' }), /Couldn't find measurement/);

// FigJam: reads give an empty list there, and there is no function to add one.
figma.currentPage = page;
delete page.addMeasurement;
for (const [m, p] of [['get_measurements'], ['add_measurement', { startNodeId: a.id, endNodeId: b.id }], ['edit_measurement', { measurementId: 'm1' }], ['delete_measurement', { measurementId: 'm1' }]]) {
  await assert.rejects(call(m, p), /measurements_unavailable/, m);
}
console.log('measurements.mjs OK');
