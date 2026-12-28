// create_tree places each layer in its parent before it sets sizes, so FILL / HUG / ABSOLUTE work at any depth.
import assert from 'node:assert';
import { fakeFigma } from './_fake-figma.mjs';

{
  const { page, call, node } = fakeFigma();
  const out = await call('create_tree', { spec: { type: 'FRAME', name: 'Card', width: 300, height: 200, props: { layoutMode: 'VERTICAL', itemSpacing: 8 }, children: [
    { type: 'FRAME', name: 'Row', props: { layoutMode: 'HORIZONTAL', layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'HUG' }, children: [
      { type: 'TEXT', name: 'Label', props: { characters: 'Name', layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'HUG' } },
      { type: 'RECTANGLE', name: 'Badge', width: 10, height: 10, props: { layoutPositioning: 'ABSOLUTE' }, x: 5, y: 6 },
    ] },
    { type: 'RECTANGLE', name: 'Fill', props: { layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'FILL' } },
  ] } });
  const card = node(out.id), [row, fill] = card.children, [label, badge] = row.children;
  assert.deepStrictEqual(page.children.map((n) => n.name), ['Card'], 'nothing is left on the page');
  assert.deepStrictEqual([row.layoutSizingHorizontal, row.layoutSizingVertical, label.layoutSizingHorizontal, label.layoutSizingVertical, fill.layoutSizingVertical], ['FILL', 'HUG', 'FILL', 'HUG', 'FILL']);
  assert.strictEqual(badge.layoutPositioning, 'ABSOLUTE');
  assert.deepStrictEqual(out.children.map((c) => c.name), ['Row', 'Fill'], 'order kept');
  console.log('ok   fill, hug and absolute work inside nested auto-layout');
}
{ // sizing written before layoutMode in the same props
  const { call, node } = fakeFigma();
  const out = await call('create_tree', { spec: { type: 'FRAME', props: { layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG', layoutMode: 'VERTICAL' } } });
  assert.strictEqual(node(out.id).layoutSizingHorizontal, 'HUG');
  console.log('ok   sizing listed before layoutMode still works');
}
{ // what worked before gives the same result
  const { call, node, page, add } = fakeFigma();
  const home = add(page, 'FRAME', { name: 'Home' });
  add(home, 'RECTANGLE', { name: 'a' }); add(home, 'RECTANGLE', { name: 'b' });
  const out = await call('create_tree', { parentId: home.id, index: 1, spec: { type: 'FRAME', name: 'New', x: 20, y: 30, width: 50, height: 60, props: { opacity: 0.5, itemSpacing: 4, x: 25 }, children: [{ type: 'RECTANGLE', name: 'r', x: 1, y: 2 }] } });
  const n = node(out.id);
  assert.deepStrictEqual(home.children.map((c) => c.name), ['a', 'New', 'b'], 'index kept');
  assert.deepStrictEqual([n.x, n.y, n.width, n.height, n.opacity, n.children[0].x, n.children[0].y], [25, 30, 50, 60, 0.5, 1, 2]);
  await assert.rejects(call('create_tree', { spec: { type: 'RECTANGLE', children: [{ type: 'TEXT' }] } }), /RECTANGLE cannot contain children/);
  const single = await call('create_node', { type: 'RECTANGLE', parentId: home.id, width: 7, height: 8, props: { opacity: 0.2 } });
  assert.deepStrictEqual([node(single.id).parent.name, node(single.id).width, node(single.id).opacity], ['Home', 7, 0.2], 'create_node is unchanged');
  console.log('ok   position, index, size and props as before');
}
console.log('build-tree.mjs OK');
