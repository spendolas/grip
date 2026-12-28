// Hidden and fully transparent layers and fills are marked, never dropped; connectors say what they join.
import assert from 'node:assert';
import { fakeFigma } from './_fake-figma.mjs';

const solid = (extra = {}) => ({ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, ...extra });
const find = (n, name) => { if (n.name === name) return n; for (const c of n.children ?? []) { const r = find(c, name); if (r) return r; } };

{ // own cause, ancestor cause, every read size
  const { page, call, add } = fakeFigma();
  const top = add(page, 'FRAME', { name: 'Top' });
  add(top, 'RECTANGLE', { name: 'Seen', opacity: 0.01 });
  add(top, 'RECTANGLE', { name: 'Off', visible: false });
  const clear = add(top, 'FRAME', { name: 'Clear', opacity: 0 });
  const inner = add(clear, 'FRAME', { name: 'Inner' });
  add(inner, 'TEXT', { name: 'Deep' });
  add(clear, 'TEXT', { name: 'OffToo', visible: false });
  for (const how of [{ detail: 'lean' }, { detail: 'standard' }, {}, { properties: ['name'] }]) {
    const t = await call('get_node', { nodeId: top.id, ...how });
    const label = JSON.stringify(how);
    assert.strictEqual(t.children.length, 3, 'nothing is dropped ' + label);
    for (const n of ['Top', 'Seen']) assert.ok(!('notShown' in find(t, n)), `${n} has no mark ${label}`);
    assert.deepStrictEqual(find(t, 'Off').notShown, { why: 'hidden' }, label);
    assert.deepStrictEqual(find(t, 'Clear').notShown, { why: 'transparent' }, label);
    assert.deepStrictEqual(find(t, 'Inner').notShown, { why: 'transparent', by: clear.id }, label);
    assert.deepStrictEqual(find(t, 'Deep').notShown, { why: 'transparent', by: clear.id }, label);
    assert.deepStrictEqual(find(t, 'OffToo').notShown, { why: 'hidden', alsoBy: clear.id }, 'both causes: ' + label);
  }
  // a read that starts below the cause still knows it, and so do collapsed children
  assert.deepStrictEqual((await call('get_node', { nodeId: inner.id, detail: 'lean' })).notShown, { why: 'transparent', by: clear.id });
  const cut = await call('get_node', { nodeId: top.id, depth: 0, stubs: true });
  assert.deepStrictEqual((cut.children ?? []).map((c) => c.notShown?.why), [undefined, 'hidden', 'transparent'], JSON.stringify(cut.children));
  console.log('ok   hidden and transparent layers, by themselves or by an ancestor');
}
{ // a section that hides its contents is itself still there
  const { page, call, add } = fakeFigma();
  const s = add(page, 'SECTION', { name: 'S', sectionContentsHidden: true });
  const f = add(s, 'FRAME', { name: 'F' });
  assert.deepStrictEqual((await call('get_node', { nodeId: f.id, detail: 'lean' })).notShown, { why: 'hidden', by: s.id });
  const t = await call('get_node', { nodeId: s.id, detail: 'lean' });
  assert.ok(!('notShown' in t));
  assert.deepStrictEqual(t.children[0].notShown, { why: 'hidden', by: s.id });
  console.log('ok   contents of a collapsed section');
}
{ // part of a component's states, or simply hidden
  const { page, call, add } = fakeFigma();
  const set = add(page, 'COMPONENT_SET', { name: 'Button' });
  const hover = add(set, 'COMPONENT', { name: 'State=Hover' });
  add(hover, 'FRAME', { name: 'Focus ring', visible: false });
  const lone = add(page, 'COMPONENT', { name: 'Card' });
  const icon = add(lone, 'FRAME', { name: 'Icon', visible: false, componentPropertyReferences: { visible: 'Show icon#1:2' } });
  add(icon, 'TEXT', { name: 'In icon' });
  add(lone, 'FRAME', { name: 'Old', visible: false });
  add(lone, 'FRAME', { name: 'ByVar', visible: false, boundVariables: { visible: { type: 'VARIABLE_ALIAS', id: 'V:1' } } });
  add(lone, 'FRAME', { name: 'ByOpacity', opacity: 0, boundVariables: { opacity: { type: 'VARIABLE_ALIAS', id: 'V:2' } } });
  const inst = add(page, 'INSTANCE', { name: 'Button', variantProperties: { State: 'Hover' }, overrides: [], getMainComponentAsync: async () => hover });
  add(inst, 'FRAME', { name: 'Ring in instance', visible: false });
  const byHand = add(inst, 'FRAME', { name: 'Hidden by hand', visible: false });
  inst.overrides = [{ id: byHand.id, overriddenFields: ['visible'] }];
  const b = await call('get_node', { nodeId: set.id, detail: 'lean' });
  const c = await call('get_node', { nodeId: lone.id, detail: 'lean' });
  const i = await call('get_node', { nodeId: inst.id, detail: 'lean' });
  assert.deepStrictEqual(find(b, 'Focus ring').notShown, { why: 'hidden', state: 'variant' });
  assert.deepStrictEqual(find(c, 'Icon').notShown, { why: 'hidden', state: 'component property Show icon#1:2' });
  assert.deepStrictEqual(find(c, 'In icon').notShown, { why: 'hidden', by: icon.id, state: 'component property Show icon#1:2' });
  assert.deepStrictEqual(find(c, 'Old').notShown, { why: 'hidden' }, 'simply hidden');
  assert.deepStrictEqual(find(c, 'ByVar').notShown, { why: 'hidden', state: 'variable V:1' });
  assert.deepStrictEqual(find(c, 'ByOpacity').notShown, { why: 'transparent', state: 'variable V:2' });
  assert.deepStrictEqual(find(i, 'Ring in instance').notShown, { why: 'hidden', state: 'variant' });
  assert.deepStrictEqual(find(i, 'Hidden by hand').notShown, { why: 'hidden' }, 'hidden by an override on the instance is simply hidden');
  console.log('ok   component property, variable and variant told apart from simply hidden');
}
{ // fills
  const { page, call, add, node } = fakeFigma();
  const stop = (a) => ({ position: 0, color: { r: 0, g: 0, b: 0, a } });
  const grad = (...a) => ({ type: 'GRADIENT_LINEAR', gradientStops: a.map(stop), gradientTransform: [[1, 0, 0], [0, 1, 0]] });
  const image = { type: 'IMAGE', imageHash: 'h', scaleMode: 'FILL' };
  const r = add(page, 'RECTANGLE', { name: 'R', fills: [solid(), solid({ opacity: 0 }), solid({ visible: false }), grad(0, 0), grad(0, 1), { ...image, opacity: 0 }, image] });
  const out = await call('get_node', { nodeId: r.id, detail: 'standard' });
  assert.deepStrictEqual(out.fills.map((f) => f.notShown), [undefined, 'transparent', 'hidden', 'transparent', undefined, 'transparent', undefined]);
  assert.ok(!('notShown' in out), 'a layer with some empty fills is still shown');
  // what a read returns can be written back, without the mark
  await call('set_node_property', { nodeId: r.id, property: 'fills', value: out.fills });
  assert.strictEqual(node(r.id).fills.length, 7);
  for (const f of node(r.id).fills) assert.ok(!('notShown' in f), 'the mark never reaches Figma: ' + JSON.stringify(f));
  console.log('ok   fills marked, and written back clean');
}
{ // connectors
  const { page, call, add } = fakeFigma({ editorType: 'figjam' });
  const c = add(page, 'CONNECTOR', { name: 'C', connectorStart: { endpointNodeId: '9:1', magnet: 'AUTO' }, connectorEnd: { position: { x: 4, y: 5 } } });
  for (const how of [{ detail: 'lean' }, { detail: 'standard' }, {}, { properties: ['connectorStart', 'connectorEnd'] }]) {
    const n = await call('get_node', { nodeId: c.id, ...how });
    assert.deepStrictEqual([n.connectorStart, n.connectorEnd], [{ endpointNodeId: '9:1', magnet: 'AUTO' }, { position: { x: 4, y: 5 } }], JSON.stringify(how));
  }
  assert.ok(!('connectorStart' in await call('get_node', { nodeId: c.id, properties: ['name'] })));
  console.log('ok   connectors carry both ends');
}
console.log('not-shown.mjs OK');
