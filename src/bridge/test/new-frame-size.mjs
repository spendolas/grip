// Sizes of a new auto-layout frame: a width or height that was given is kept, a direction without one hugs the content.
// The fake follows real Figma: layoutMode makes the main direction hug and leaves the other one fixed at 100.
import assert from 'node:assert';
import { fakeFigma } from './_fake-figma.mjs';

const f = fakeFigma();
for (const fn of ['createFrame', 'createComponent']) {
  const make = f.figma[fn];
  f.figma[fn] = () => {
    const n = make();
    Object.assign(n, { layoutAlign: 'INHERIT', layoutGrow: 0 });
    let mode = 'NONE';
    Object.defineProperty(n, 'layoutMode', { enumerable: true, get: () => mode, set: (m) => {
      mode = m;
      if (m === 'HORIZONTAL') { n.layoutSizingHorizontal = 'HUG'; n.layoutSizingVertical = 'FIXED'; }
      if (m === 'VERTICAL') { n.layoutSizingVertical = 'HUG'; n.layoutSizingHorizontal = 'FIXED'; }
      if (m === 'GRID') { n.layoutSizingHorizontal = 'FIXED'; n.layoutSizingVertical = 'FIXED'; }
    } });
    const side = (main) => (mode === 'HORIZONTAL') === main ? 'layoutSizingHorizontal' : 'layoutSizingVertical';
    for (const [k, main] of [['primaryAxisSizingMode', true], ['counterAxisSizingMode', false]]) Object.defineProperty(n, k, { set: (v) => { n[side(main)] = v === 'AUTO' ? 'HUG' : 'FIXED'; } });
    // in Figma a resize fixes both directions
    n.resize = (w, h) => { n.width = w; n.height = h; if (mode !== 'NONE') { n.layoutSizingHorizontal = 'FIXED'; n.layoutSizingVertical = 'FIXED'; } };
    return n;
  };
}
const sizing = (id) => { const n = f.node(id); return `${n.layoutSizingHorizontal} ${n.layoutSizingVertical}`; };
const inside = async (child, parentProps = { layoutMode: 'VERTICAL' }) => (await f.call('create_tree', { spec: { type: 'FRAME', props: parentProps, children: [child] } })).children[0].id;
const frame = (props, rest = {}) => ({ type: 'FRAME', ...rest, props });
const H = { layoutMode: 'HORIZONTAL' }, V = { layoutMode: 'VERTICAL' };

for (const [what, spec, want] of [
  ['a toggle keeps 48 x 28', frame(H, { width: 48, height: 28 }), 'FIXED FIXED'],
  ['sizes in props count too', frame({ width: 48, height: 28, ...H }), 'FIXED FIXED'],
  ['only a width: the height hugs', frame(V, { width: 375 }), 'FIXED HUG'],
  ['only a height: the width hugs', frame(V, { height: 200 }), 'HUG FIXED'],
  ['no size: hugs both ways, horizontal', frame(H), 'HUG HUG'],
  ['no size: hugs both ways, vertical', frame(V), 'HUG HUG'],
  ['a button that fills keeps filling, its height hugs', frame({ ...H, layoutSizingHorizontal: 'FILL' }), 'FILL HUG'],
  ['asked to hug: wins over a given size', frame({ ...H, layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG' }, { width: 48, height: 28 }), 'HUG HUG'],
  ['asked to fill: wins over a given size', frame({ ...H, layoutSizingHorizontal: 'FILL' }, { width: 48 }), 'FILL HUG'],
  ['asked to hug ahead of the size in props', frame({ ...V, layoutSizingVertical: 'HUG', width: 375 }), 'FIXED HUG'],
  ['the same with the older name', frame({ ...V, primaryAxisSizingMode: 'AUTO', width: 375 }), 'FIXED HUG'],
  ['asked to be fixed without a size: stays fixed', frame({ ...H, layoutSizingVertical: 'FIXED' }), 'HUG FIXED'],
  ['the older names count: hug', frame({ ...V, primaryAxisSizingMode: 'AUTO', counterAxisSizingMode: 'AUTO' }, { width: 48, height: 28 }), 'HUG HUG'],
  ['the older names count: fixed', frame({ ...V, counterAxisSizingMode: 'FIXED' }), 'FIXED HUG'],
  ['the older names count: stretch', frame({ ...H, layoutAlign: 'STRETCH' }, { width: 48 }), 'HUG HUG'],
  ['the older names count: grow', frame({ ...H, layoutGrow: 1 }, { height: 28 }), 'HUG FIXED'],
  ['layoutAlign INHERIT and layoutGrow 0 ask for nothing', frame({ ...H, layoutAlign: 'INHERIT', layoutGrow: 0 }, { width: 48, height: 28 }), 'FIXED FIXED'],
  ['a component is a frame here', { type: 'COMPONENT', width: 48, props: H }, 'FIXED HUG'],
  // not touched
  ['no auto-layout', frame({}, { width: 48 }), 'FIXED FIXED'],
  ['auto-layout switched off', frame({ layoutMode: 'NONE' }), 'FIXED FIXED'],
  ['grid', frame({ layoutMode: 'GRID' }), 'FIXED FIXED'],
  ['placed absolutely', frame({ ...H, layoutPositioning: 'ABSOLUTE' }, { width: 48, height: 28 }), 'HUG FIXED'],
  ['a rectangle', { type: 'RECTANGLE', width: 48, height: 28 }, 'FIXED FIXED'],
  ['a text', { type: 'TEXT', props: { characters: 'x' } }, 'FIXED FIXED'],
]) assert.strictEqual(sizing(await inside(spec)), want, what);

{ // create_node follows the same rules, and the given numbers are the size
  const r = await f.call('create_node', { type: 'FRAME', width: 48, height: 28, props: H });
  assert.deepStrictEqual([sizing(r.id), f.node(r.id).width, f.node(r.id).height], ['FIXED FIXED', 48, 28]);
  assert.strictEqual(sizing((await f.call('create_node', { type: 'FRAME', props: H })).id), 'HUG HUG');
  // changing a layer that exists stays as it was
  const plain = await f.call('create_node', { type: 'FRAME', width: 48, height: 28 });
  await f.call('set_node_property', { nodeId: plain.id, property: 'layoutMode', value: 'HORIZONTAL' });
  assert.strictEqual(sizing(plain.id), 'HUG FIXED');
}
{ // an instance keeps what its component says
  const c = await f.call('create_node', { type: 'COMPONENT', props: V });
  f.node(c.id).createInstance = () => { const i = f.add(f.page, 'INSTANCE', { layoutMode: 'HORIZONTAL' }); return i; };
  const i = await f.call('create_node', { type: 'INSTANCE', componentId: c.id, width: 48 });
  assert.strictEqual(sizing(i.id), 'FIXED FIXED');
}
console.log('new-frame-size.mjs OK');
