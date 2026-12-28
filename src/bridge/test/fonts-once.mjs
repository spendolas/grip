// Each font is loaded once per plugin run. Figma's loadFontAsync waits on a timer that a background tab slows to one
// second, later one minute, so asking again for every text made a build in such a tab run for minutes.
import assert from 'node:assert';
import { fakeFigma } from './_fake-figma.mjs';

function setup() {
  const f = fakeFigma();
  const loads = [], loaded = new Set();
  const name = (x) => `${x.family} ${x.style}`;
  f.figma.loadFontAsync = async (x) => {
    if (x.family === 'Nope') throw new Error('The font "Nope Regular" could not be loaded');
    loads.push(name(x)); loaded.add(name(x));
  };
  // Figma's rule and its words (copied from a real file).
  const guard = (font) => { if (!loaded.has(name(font))) throw new Error(`in set_text: Cannot use unloaded font "${name(font)}". Please call figma.loadFontAsync({ family: "${font.family}", style: "${font.style}" }) and await the returned promise first.`); };
  const make = f.figma.createText;
  f.figma.createText = () => {
    const t = make();
    const v = { characters: '', fontSize: 12, fontName: { family: 'Inter', style: 'Regular' } };
    for (const k of ['characters', 'fontSize']) Object.defineProperty(t, k, { get: () => v[k], set: (x) => { guard(v.fontName); v[k] = x; } });
    Object.defineProperty(t, 'fontName', { get: () => v.fontName, set: (x) => { guard(x); v.fontName = x; } });
    t.getRangeAllFontNames = () => [v.fontName];
    return t;
  };
  return { ...f, loads, loaded };
}
const text = (characters, style) => ({ type: 'TEXT', props: { characters, fontSize: 16, fontName: { family: 'Inter', style } } });

{ // a build with many texts asks for each font once
  const { call, loads, node } = setup();
  const r = await call('create_tree', { spec: { type: 'FRAME', children: [text('a', 'Bold'), text('b', 'Medium'), text('c', 'Bold'), text('d', 'Medium')] } });
  assert.deepStrictEqual([...loads].sort(), ['Inter Bold', 'Inter Medium', 'Inter Regular']);
  const c = node(r.children[2].id);
  assert.deepStrictEqual([c.characters, c.fontSize, c.fontName.style], ['c', 16, 'Bold']);
  // later calls too: another build, a property, a replacement
  loads.length = 0;
  await call('create_tree', { spec: text('e', 'Bold') });
  await call('set_node_property', { nodeId: c.id, property: 'characters', value: 'cat' });
  await call('set_node_property', { nodeId: c.id, property: 'fontWeight', value: 'Medium' });
  assert.deepStrictEqual(loads, [], 'nothing is asked for twice');
  // the load_font tool is an explicit request, so it always asks Figma
  await call('load_font', { family: 'Inter', style: 'Bold' });
  assert.deepStrictEqual(loads, ['Inter Bold']);
}
{ // Figma no longer has a font Grip remembers: load it again and set the text once more
  const { call, loads, loaded, node } = setup();
  const r = await call('create_tree', { spec: text('a', 'Bold') });
  loaded.clear(); loads.length = 0;
  await call('set_node_property', { nodeId: r.id, property: 'characters', value: 'again' });
  assert.strictEqual(node(r.id).characters, 'again');
  assert.deepStrictEqual(loads, ['Inter Bold']);
}
{ // only once, and only for that error
  const { call, figma, loads, loaded, node } = setup();
  const r = await call('create_tree', { spec: text('a', 'Bold') });
  loaded.clear(); loads.length = 0;
  figma.loadFontAsync = async (x) => { loads.push(x.style); };   // says yes, loads nothing
  await assert.rejects(call('set_node_property', { nodeId: r.id, property: 'characters', value: 'x' }), /unloaded font/);
  assert.deepStrictEqual(loads, ['Bold'], 'one retry, then the error');
  Object.defineProperty(node(r.id), 'characters', { set: () => { throw new Error('read-only'); }, get: () => '' });
  loads.length = 0;
  await assert.rejects(call('set_node_property', { nodeId: r.id, property: 'characters', value: 'x' }), /read-only/);
  assert.deepStrictEqual(loads, [], 'another error is not a font problem');
}
{ // a font that failed to load is not remembered as loaded
  const { call } = setup();
  const r = await call('create_tree', { spec: text('a', 'Bold') });
  for (let i = 0; i < 2; i++) await assert.rejects(call('set_node_property', { nodeId: r.id, property: 'fontName', value: { family: 'Nope', style: 'Regular' } }), /could not be loaded/);
}
console.log('fonts-once.mjs OK');
