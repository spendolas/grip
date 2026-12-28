// A create_tree that fails removes the layers it made, and only those.
import assert from 'node:assert';
import { fakeFigma } from './_fake-figma.mjs';

const BAD = { type: 'TEXT', name: 'Bad', props: { characters: 'x', fontName: { family: 'Inter', style: 'SemiBold' } } };
const setup = () => {
  const f = fakeFigma();
  f.figma.loadFontAsync = async (x) => { if (x.style === 'SemiBold') throw new Error('The font "Inter SemiBold" could not be loaded'); await f.onFont?.(); };
  return f;
};
const names = (n) => n.children.map((c) => c.name);
const rect = (name) => ({ type: 'RECTANGLE', name });
const fails = async (f, params) => { try { await f.call('create_tree', params); } catch (e) { return e.message; } assert.fail('should have failed'); };

{ // near the end, on the page
  const f = setup();
  const old = f.add(f.page, 'FRAME', { name: 'Old' });
  f.page.selection = [old];
  const msg = await fails(f, { spec: { type: 'FRAME', selectAfter: true, children: [rect('a'), { type: 'FRAME', children: [rect('b'), rect('c')] }, BAD] } });
  assert.match(msg, /^The font "Inter SemiBold" could not be loaded/, "Figma's reason comes first");
  assert.match(msg, /Nothing was left behind.*6 layers/);
  assert.deepStrictEqual(names(f.page), ['Old']);
  assert.deepStrictEqual([f.page.selection.map((n) => n.name), f.figma.currentPage === f.page], [['Old'], true], 'selection and page as before');
}
{ // at the first layer: before it exists, and after
  const f = setup();
  assert.match(await fails(f, { spec: { type: 'NOPE' } }), /^Unsupported create type: NOPE.*Nothing was left behind/);
  assert.match(await fails(f, { spec: BAD }), /Nothing was left behind: the 1 layer this call had made was removed\.$/);
  assert.match(await fails(f, { spec: { type: 'RECTANGLE', children: [rect('a')] } }), /^RECTANGLE cannot contain children/);
  assert.deepStrictEqual(names(f.page), []);
}
{ // in a frame that was there before
  const f = setup();
  const home = f.add(f.page, 'FRAME', { name: 'Home' });
  f.add(home, 'RECTANGLE', { name: 'one' }); f.add(home, 'RECTANGLE', { name: 'two' });
  await fails(f, { parentId: home.id, index: 1, spec: { type: 'FRAME', children: [rect('a'), BAD] } });
  assert.deepStrictEqual([names(f.page), names(home)], [['Home'], ['one', 'two']]);
}
{ // an empty frame that hugs shrinks to a new layer and stays that small in Figma when it goes: put its size back
  const f = setup();
  const home = f.add(f.page, 'FRAME', { name: 'Home', width: 240, height: 160 });
  home.layoutMode = 'VERTICAL'; home.layoutSizingVertical = 'HUG';
  const insert = home.insertChild.bind(home);
  home.insertChild = (i, c) => { insert(i, c); home.height = 20; };
  home.resize = (w, h) => { home.width = w; home.height = h; home.layoutSizingHorizontal = 'FIXED'; home.layoutSizingVertical = 'FIXED'; };
  await fails(f, { parentId: home.id, spec: { type: 'FRAME', children: [BAD] } });
  assert.deepStrictEqual([home.children.length, home.width, home.height, home.layoutSizingHorizontal, home.layoutSizingVertical], [0, 240, 160, 'FIXED', 'HUG']);
}
{ // someone else put a layer into the new tree meanwhile: it stays, with the frames that hold it
  const f = setup();
  let added;
  f.onFont = () => { if (!added) { const inner = f.page.children[0].children[0]; added = f.add(inner, 'RECTANGLE', { name: 'Theirs' }); } };
  const msg = await fails(f, { spec: { type: 'FRAME', name: 'Root', children: [{ type: 'FRAME', name: 'Inner', children: [rect('mine')] }, { type: 'TEXT', name: 't' }, rect('later'), BAD] } });
  const root = f.page.children[0], inner = root.children[0];
  assert.deepStrictEqual([names(f.page), names(root), names(inner)], [['Root'], ['Inner'], ['Theirs']]);
  assert.ok(msg.includes(root.id) && msg.includes(inner.id) && !/Nothing was left behind/.test(msg), msg);
  assert.match(msg, /someone else/);
  assert.ok(!added.removed);
}
{ // the insides of an instance are not someone else's layers
  const f = setup();
  const comp = f.add(f.page, 'COMPONENT', { name: 'C' });
  comp.createInstance = () => { const i = f.add(f.page, 'INSTANCE', { name: 'I' }); f.add(i, 'RECTANGLE', { name: 'inside' }); return i; };
  await fails(f, { spec: { type: 'FRAME', children: [{ type: 'INSTANCE', componentId: comp.id }, BAD] } });
  assert.deepStrictEqual(names(f.page), ['C']);
}
{ // removing fails: say which layers remain
  const f = setup();
  const make = f.figma.createRectangle;
  f.figma.createRectangle = () => { const r = make(); r.remove = () => { throw new Error('no'); }; return r; };
  const make2 = f.figma.createFrame;
  f.figma.createFrame = () => { const r = make2(); r.remove = () => { throw new Error('no'); }; return r; };
  const msg = await fails(f, { spec: { type: 'FRAME', name: 'Root', children: [rect('a'), BAD] } });
  const root = f.page.children[0];
  assert.ok(msg.includes(root.id) && msg.includes(root.children[0].id) && !/Nothing was left behind/.test(msg), msg);
  assert.match(msg, /could not be removed/);
}
{ // a layer removed by someone else meanwhile is no problem
  const f = setup();
  let n = 0;
  f.onFont = () => { if (!n++) f.page.children[0].children[0].remove(); };
  assert.match(await fails(f, { spec: { type: 'FRAME', children: [rect('a'), { type: 'TEXT', name: 't' }, BAD] } }), /Nothing was left behind/);
  assert.deepStrictEqual(names(f.page), []);
}
{ // over the limit counts as a failure too; a good build keeps its selection; create_node alone stays as it was
  const f = setup();
  assert.match(await fails(f, { spec: { type: 'FRAME', children: Array.from({ length: 2000 }, () => rect('r')) } }), /exceeded 2000 nodes.*Nothing was left behind/);
  assert.deepStrictEqual(names(f.page), []);
  const r = await f.call('create_tree', { spec: { type: 'FRAME', name: 'Good', children: [{ ...rect('pick'), selectAfter: true }] } });
  assert.deepStrictEqual([[...f.page.selection].map((x) => x.name), names(f.page), r.name], [['pick'], ['Good'], 'Good']);
  await assert.rejects(f.call('create_node', BAD), (e) => !/left behind/.test(e.message));
  assert.deepStrictEqual(names(f.page), ['Good', 'Bad']);
}
console.log('build-cleanup.mjs OK');
