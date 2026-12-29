// A small fake `figma` with the rules that matter for building and reading, and the built plugin running in it.
// It cannot show real Figma behaviour; it only fails where Figma's documentation says Figma fails.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const code = readFileSync(new URL('../../../figma-plugin/code.js', import.meta.url), 'utf8');

export function fakeFigma({ editorType = 'figma' } = {}) {
  const byId = new Map();
  let seq = 1;
  const mixed = Symbol('mixed');
  const auto = (n) => !!n && 'layoutMode' in n && n.layoutMode !== 'NONE';
  class Node {
    constructor(type, props = {}) {
      this.id = props.id ?? `1:${seq++}`; this.type = type; this.name = props.name ?? type; this.parent = null; this.removed = false; this._pd = {};
      if (type === 'PAGE') { this.children = []; this.selection = []; }
      else if (type === 'CONNECTOR') Object.assign(this, { visible: true, opacity: 1, strokes: [] });
      else {
        Object.assign(this, { visible: true, locked: false, opacity: 1, x: 0, y: 0, width: 100, height: 100, fills: [], strokes: [], boundVariables: {}, componentPropertyReferences: null });
        if (['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'GROUP', 'SECTION'].includes(type)) this.children = [];
        if (['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE'].includes(type)) Object.assign(this, { layoutMode: 'NONE', itemSpacing: 0 });
        if (type === 'TEXT') Object.assign(this, { characters: '', fontName: { family: 'Inter', style: 'Regular' }, fontSize: 12 });
        for (const axis of ['Horizontal', 'Vertical']) {
          let v = 'FIXED';
          Object.defineProperty(this, `layoutSizing${axis}`, { enumerable: true, get: () => v, set: (x) => {
            if (x === 'FILL' && !auto(this.parent)) throw new Error('in set_layoutSizing: FILL can only be set on children of auto-layout frames');
            if (x === 'HUG' && !auto(this) && !(this.type === 'TEXT' && auto(this.parent))) throw new Error('in set_layoutSizing: HUG can only be set on auto-layout frames or text children of auto-layout frames');
            v = x;
          } });
        }
        let pos = 'AUTO';
        Object.defineProperty(this, 'layoutPositioning', { enumerable: true, get: () => pos, set: (x) => { if (x === 'ABSOLUTE' && !auto(this.parent)) throw new Error('ABSOLUTE needs an auto-layout parent'); pos = x; } });
      }
      Object.assign(this, props);
      byId.set(this.id, this);
    }
    resize(w, h) { this.width = w; this.height = h; }
    appendChild(c) { this.insertChild(this.children.length, c); }
    insertChild(i, c) {
      if (this.type === 'INSTANCE') throw new Error('Cannot move node. New parent is an instance or is inside of an instance');
      if (c.parent) c.parent.children.splice(c.parent.children.indexOf(c), 1);
      this.children.splice(i, 0, c); c.parent = this;
    }
    remove() {
      if (this.parent) { this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
      const gone = (n) => { byId.delete(n.id); (n.children ?? []).forEach(gone); n.removed = true; };
      gone(this);
    }
    getPluginData(k) { return this._pd[k] ?? ''; }
    getPluginDataKeys() { return Object.keys(this._pd); }
    setPluginData(k, v) { this._pd[k] = v; }
    async loadAsync() {}
  }
  const page = new Node('PAGE', { id: '0:1', name: 'Page 1' });
  const page2 = new Node('PAGE', { id: '0:2', name: 'Page 2' });
  const root = new Node('PAGE', { id: '0:0', name: 'Doc' }); root.type = 'DOCUMENT'; root.children = [page, page2]; page.parent = root; page2.parent = root;
  const make = (type) => () => { const n = new Node(type); figma.currentPage.appendChild(n); return n; };   // Figma puts new nodes on the current page
  const figma = {
    root, currentPage: page, mixed, fileKey: 'k', editorType,
    ui: { postMessage() {}, onmessage: null }, showUI() {}, on() {}, loadAllPagesAsync: async () => {}, loadFontAsync: async () => {}, commitUndo() {},
    getNodeByIdAsync: async (id) => byId.get(id) ?? null, getStyleByIdAsync: async () => null,
    createFrame: make('FRAME'), createRectangle: make('RECTANGLE'), createText: make('TEXT'), createEllipse: make('ELLIPSE'), createComponent: make('COMPONENT'), createLine: make('LINE'),
    createNodeFromSvg: (svg) => { if (svg.includes('id="figma-says-no"')) throw new Error('in createNodeFromSvg: failed'); const n = make('FRAME')(); n.width = 24; n.height = 24; n.svg = svg; return n; },
    variables: { getLocalVariableCollectionsAsync: async () => [], getLocalVariablesAsync: async () => [] },
    clientStorage: { getAsync: async () => undefined, setAsync: async () => {} },
  };
  const ctx = vm.createContext({ figma, __html__: '', console: { log() {}, warn() {}, error() {} }, setTimeout, clearTimeout });
  vm.runInContext(code, ctx);
  const call = async (method, params = {}) => JSON.parse(JSON.stringify(await ctx.handle(method, params)));
  // add(parent, type, props) builds a layer directly, without the plugin
  const add = (parent, type, props) => { const n = new Node(type, props); parent.children.push(n); n.parent = parent; return n; };
  return { figma, page, page2, call, add, node: (id) => byId.get(id) };
}
