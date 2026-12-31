// Grip plugin main thread.
//
// All Figma Plugin API access happens here. The UI iframe owns the
// WebSocket; we communicate with it via figma.ui.postMessage and
// figma.ui.onmessage. Inbound messages from the UI are either tool
// requests (with id+method+params) which we answer, or control
// messages (e.g. status updates the UI wants us to ack).

figma.showUI(__html__, { width: 120, height: 32 });

type ToolMethod =
  | 'get_document'
  | 'get_page_context'
  | 'get_page'
  | 'get_node'
  | 'get_nodes'
  | 'get_selection'
  | 'get_styles'
  | 'get_variables'
  | 'get_components'
  | 'search_nodes'
  | 'export_node'
  | 'set_node_property'
  | 'create_node'
  | 'delete_node'
  | 'set_variable_value'
  | 'set_style'
  | 'set_selection'
  | 'scroll_to'
  | 'clone_node'
  | 'move_node'
  | 'group_nodes'
  | 'ungroup_node'
  | 'create_page'
  | 'set_current_page'
  | 'delete_page'
  | 'get_plugin_data'
  | 'set_plugin_data'
  | 'detach_instance'
  | 'swap_instance'
  | 'create_component_from_node'
  | 'apply_style'
  | 'bind_property_to_variable'
  | 'upload_image'
  | 'set_text_range_property'
  | 'create_variable_collection'
  | 'delete_variable_collection'
  | 'create_variable'
  | 'delete_variable'
  | 'add_variable_mode'
  | 'remove_variable_mode'
  | 'rename_variable_mode'
  | 'set_variable_meta'
  | 'combine_as_variants'
  | 'create_component_set'
  | 'bind_paint_to_variable'
  // tier 1
  | 'flatten_nodes'
  | 'boolean_operation'
  | 'create_node_from_svg'
  | 'create_svg_layers'
  | 'notify'
  | 'toast'
  | 'toast_cancel'
  | 'list_fonts'
  | 'load_font'
  | 'set_reactions'
  | 'get_styled_text_segments'
  // tier 2
  | 'create_section'
  | 'add_dev_resource'
  | 'delete_dev_resource'
  | 'get_dev_resources'
  | 'import_component_by_key'
  | 'import_style_by_key'
  | 'import_variable_by_key'
  | 'create_image_from_url'
  | 'set_viewport'
  | 'commit_undo'
  | 'save_version'
  | 'set_annotation'
  | 'get_annotations'
  // tier 3
  | 'create_sticky'
  | 'create_connector'
  | 'create_shape_with_text'
  | 'create_table'
  | 'set_vector_network'
  | 'set_shared_plugin_data'
  | 'get_shared_plugin_data'
  | 'get_selection_colors'
  | 'set_file_thumbnail'
  | 'get_deep_link'
  // tier 4 (proposed)
  | 'add_component_property'
  | 'edit_component_property'
  | 'delete_component_property'
  | 'reset_instance_overrides'
  | 'find_with_criteria'
  | 'get_style_consumers'
  | 'trigger_undo'
  | 'open_external_url'
  | 'client_storage_get'
  | 'client_storage_set'
  | 'client_storage_delete'
  | 'client_storage_keys'
  // tier 5 (previously skipped)
  | 'create_slice'
  | 'create_text_path'
  | 'create_gif'
  | 'create_video'
  | 'create_link_preview'
  | 'create_page_divider'
  | 'create_slide'
  | 'create_slide_row'
  | 'create_code_block'
  | 'timer_start'
  | 'timer_stop'
  | 'timer_pause'
  | 'timer_resume'
  | 'get_active_users'
  | 'get_current_user'
  // tier 6
  | 'bind_effect_to_variable'
  | 'bind_layout_grid_to_variable'
  | 'set_explicit_variable_mode'
  | 'clear_explicit_variable_mode'
  | 'get_instances'
  | 'import_component_set_by_key'
  | 'outline_stroke'
  | 'rescale'
  | 'lock_aspect_ratio'
  | 'unlock_aspect_ratio'
  | 'edit_dev_resource'
  | 'add_measurement'
  | 'edit_measurement'
  | 'delete_measurement'
  | 'get_measurements'
  | 'get_measurements_for_node'
  | 'add_annotation_category'
  | 'get_annotation_categories'
  | 'get_annotation_category'
  | 'table_insert_row'
  | 'table_insert_column'
  | 'table_remove_row'
  | 'table_remove_column'
  | 'table_move_row'
  | 'table_move_column'
  | 'table_cell_at'
  | 'slides_get_canvas_grid'
  | 'slides_set_canvas_grid'
  | 'slides_create_canvas_row'
  | 'slides_move_nodes_to_coord'
  | 'set_slide_transition'
  | 'get_slide_transition'
  | 'ui_show'
  | 'ui_hide'
  | 'ui_resize'
  | 'ui_reposition'
  | 'set_relaunch_data'
  | 'get_relaunch_data'
  | 'get_top_level_frame'
  | 'get_text_content'
  | 'get_image_by_hash'
  | 'export_tree'
  | 'import_tree'
  | 'copy_check'
  | 'get_stamp_author'
  | 'get_overrides'
  | 'get_publish_status'
  | 'set_text_range_bound_variable'
  | 'get_text_range_bound_variable'
  | 'insert_characters'
  | 'delete_characters'
  | 'get_attached_connectors'
  | 'set_skip_invisible_instance_children'
  | 'get_file_thumbnail_node'
  | 'load_brushes'
  // tier 7
  | 'extend_library_collection_by_key'
  | 'extend_variable_collection'
  | 'remove_variable_overrides'
  | 'remove_variable_override_for_mode'
  | 'list_library_variables'
  | 'request_variable_to_be_enabled'
  | 'request_variable_to_be_disabled'
  | 'table_resize_row'
  | 'table_resize_column'
  | 'create_slot'
  | 'set_grid_child_position'
  | 'reorder_grid_tracks'
  | 'list_shaders'
  | 'import_shader'
  | 'list_animation_styles'
  | 'get_animations'
  | 'apply_animation_style'
  | 'remove_animation_style'
  | 'create_custom_animation_style'
  | 'list_custom_animation_styles'
  | 'update_custom_animation_style'
  | 'move_custom_animation_style'
  | 'move_custom_animation_folder'
  | 'add_animation_entry'
  | 'remove_animation_entry'
  | 'apply_manual_keyframe_track'
  | 'remove_manual_keyframe_track'
  | 'set_timeline_duration'
  | 'spring_to_normalized'
  | 'transform_group'
  | 'get_library_usage'
  | 'map_nodes'
  | 'run_script'
  | 'set_buzz_asset_type'
  | 'get_buzz_asset_type'
  | 'move_local_style'
  | 'slides_focus_slide'
  | 'delete_style'
  | 'edit_annotation_category'
  | 'delete_annotation_category'
  | 'get_audit'
  | 'list_pages'
  | 'create_tree'
  | 'replace_text';

interface ToolRequest {
  kind: 'request';
  id: string;
  method: ToolMethod;
  params: any;
}

// ---------- color + paint helpers ----------

function rgbToHex(r: number, g: number, b: number): string {
  const to = (v: number) =>
    Math.round(Math.max(0, Math.min(1, v)) * 255)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${to(r)}${to(g)}${to(b)}`;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const m = hex.replace('#', '');
  const full =
    m.length === 3
      ? m
          .split('')
          .map((c) => c + c)
          .join('')
      : m;
  if (full.length !== 6) throw new Error(`Invalid hex color: ${hex}`);
  const n = parseInt(full, 16);
  return {
    r: ((n >> 16) & 0xff) / 255,
    g: ((n >> 8) & 0xff) / 255,
    b: (n & 0xff) / 255,
  };
}

// ---- shared color input/output helpers (color spaces, Figma update 141) ----
// ONE entry point for "a color the agent gave us": hex (unchanged fast path),
// any CSS color string (via figma.util.rgba), {hex, opacity}, {r,g,b,a?},
// a ColorWithColorSpace ({space:'OKLCH',l,c,h} …), each optionally carrying a
// `sourceColor` (the authoring color space) that reads emit and writes accept.
interface ParsedColor { r: number; g: number; b: number; a: number; sourceColor?: any }

const PLAIN_HEX_RE = /^#?(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function utilRgba(input: any): any {
  const u: any = (figma as any).util;
  if (!u || typeof u.rgba !== 'function') {
    throw new Error('color spaces / CSS color strings need figma.util.rgba (Figma update 141+) — use a #hex or {r,g,b} instead');
  }
  try {
    return u.rgba(input);
  } catch (e: any) {
    throw new Error(`Invalid color ${typeof input === 'string' ? JSON.stringify(input) : JSON.stringify(input)}: ${e && e.message ? e.message : e}`);
  }
}

// A JSON-plain copy of a sourceColor (ColorWithColorSpace), or undefined.
function plainSource(sc: any): any {
  if (!sc || typeof sc !== 'object' || typeof sc.space !== 'string') return undefined;
  const o: any = {};
  for (const k of Object.keys(sc)) if (typeof sc[k] === 'string' || typeof sc[k] === 'number') o[k] = sc[k];
  return o;
}

function fromUtilRgba(d: any): ParsedColor {
  const out: ParsedColor = { r: d.r, g: d.g, b: d.b, a: typeof d.a === 'number' ? d.a : 1 };
  const sc = plainSource(d.sourceColor);
  if (sc) out.sourceColor = sc;
  return out;
}

function cssToParsed(s: string): ParsedColor {
  const str = s.trim();
  // Plain #hex / hex stays on the exact legacy path (byte-for-byte unchanged).
  if (PLAIN_HEX_RE.test(str)) return { ...hexToRgb(str), a: 1 };
  return fromUtilRgba(utilRgba(str));
}

// Attach an explicit sourceColor to a base color. The sourceColor wins (full
// precision) only if it still matches the base color to 8 bits; if the agent
// edited hex/rgb on a read-back color the stale sourceColor is dropped.
function reconcileSource(base: ParsedColor, src: any): ParsedColor {
  const sc = plainSource(src);
  if (!sc) return base;
  let d: any;
  try {
    d = utilRgba(sc);
  } catch {
    return base;
  }
  if (rgbToHex(d.r, d.g, d.b) !== rgbToHex(base.r, base.g, base.b)) return base;
  return { r: d.r, g: d.g, b: d.b, a: base.a, sourceColor: sc };
}

function resolveColor(v: any): ParsedColor {
  if (typeof v === 'string') return cssToParsed(v);
  if (v && typeof v === 'object') {
    if (typeof v.hex === 'string') {
      const base = cssToParsed(v.hex);
      if (typeof v.opacity === 'number') base.a = v.opacity;
      return v.sourceColor !== undefined ? reconcileSource(base, v.sourceColor) : base;
    }
    if (typeof v.space === 'string' && !('sourceColor' in v)) return fromUtilRgba(utilRgba(v));
    if (typeof v.r === 'number' && typeof v.g === 'number' && typeof v.b === 'number') {
      const base: ParsedColor = { r: v.r, g: v.g, b: v.b, a: v.a ?? v.opacity ?? 1 };
      return v.sourceColor !== undefined ? reconcileSource(base, v.sourceColor) : base;
    }
    if (v.sourceColor !== undefined) {
      const d = fromUtilRgba(utilRgba(plainSource(v.sourceColor) ?? v.sourceColor));
      if (typeof v.opacity === 'number') d.a = v.opacity;
      else if (typeof v.a === 'number') d.a = v.a;
      return d;
    }
  }
  throw new Error('color expects a #hex or CSS color string, {hex, opacity}, {r,g,b,a?}, {space,...} or {sourceColor}');
}

// Merge a separate sourceColor field into a color input (string | object).
function withSource(colorIn: any, sourceColor: any): any {
  if (sourceColor === undefined) return colorIn;
  if (typeof colorIn === 'string') return { hex: colorIn, sourceColor };
  if (colorIn && typeof colorIn === 'object' && colorIn.sourceColor === undefined) return { ...colorIn, sourceColor };
  return colorIn;
}

// RGB(A) color object (what Figma wants for paint/stop/effect colors).
function colorObj(c: ParsedColor, withAlpha: boolean): any {
  const o: any = withAlpha ? { r: c.r, g: c.g, b: c.b, a: c.a } : { r: c.r, g: c.g, b: c.b };
  if (c.sourceColor) o.sourceColor = c.sourceColor;
  return o;
}

// A fill or stroke that draws nothing: switched off, 0% opaque, or a gradient whose stops are all clear.
function paintNotShown(paint: Paint): 'hidden' | 'transparent' | undefined {
  if (paint.visible === false) return 'hidden';
  if (paint.opacity === 0) return 'transparent';
  const stops = (paint as any).gradientStops;
  if (Array.isArray(stops) && stops.length && stops.every((s: any) => s.color?.a === 0)) return 'transparent';
  return undefined;
}

function serializePaint(paint: Paint): any {
  const base: any = {
    type: paint.type,
    visible: paint.visible !== false,
    opacity: paint.opacity ?? 1,
    blendMode: (paint as any).blendMode,
  };
  if (paint.type === 'SOLID') {
    base.hex = rgbToHex(paint.color.r, paint.color.g, paint.color.b);
    const psc = plainSource((paint.color as any).sourceColor);
    if (psc) base.sourceColor = psc;
    if ((paint as SolidPaint).boundVariables?.color) {
      base.boundVariable = (paint as any).boundVariables.color;
    }
  } else if (paint.type.startsWith('GRADIENT_')) {
    const g = paint as GradientPaint;
    base.stops = g.gradientStops.map((s) => {
      const stop: any = {
        position: s.position,
        hex: rgbToHex(s.color.r, s.color.g, s.color.b),
        opacity: s.color.a ?? 1,
      };
      const ssc = plainSource((s.color as any).sourceColor);
      if (ssc) stop.sourceColor = ssc;
      return stop;
    });
    base.transform = g.gradientTransform;
  } else if (paint.type === 'IMAGE') {
    const ip = paint as ImagePaint;
    base.imageHash = ip.imageHash;
    base.scaleMode = ip.scaleMode;
    if (ip.imageTransform) base.imageTransform = ip.imageTransform;
    if (ip.scalingFactor !== undefined) base.scalingFactor = ip.scalingFactor;
    if (ip.rotation !== undefined) base.rotation = ip.rotation;
    if (ip.filters) base.filters = ip.filters;
  } else {
    // Newer paint variants (SHADER, VIDEO, …) — copy remaining keys generically
    // so reads aren't lossy, reusing the effect value-walker (handles color →
    // {hex,opacity}, vectors, variable aliases, nested arrays/objects).
    for (const key of Object.keys(paint)) {
      if (key in base) continue;
      base[key] = serializeEffectValue((paint as any)[key]);
    }
  }
  const off = paintNotShown(paint);
  if (off) base.notShown = off;
  return base;
}

function serializeEffect(effect: Effect): any {
  // Generic walker — covers every Effect variant Figma has today and
  // future ones without code churn:
  //   DropShadowEffect, InnerShadowEffect,
  //   BlurEffect (NORMAL | PROGRESSIVE — startRadius/startOffset/endOffset),
  //   NoiseEffect (Monotone/Duotone/Multitone),
  //   TextureEffect, GlassEffect, ShaderEffect.
  // Color objects → {hex, opacity}; Vector → {x, y}; nested arrays/objects
  // serialized recursively. boundVariables kept as ids.
  const out: any = {};
  for (const key of Object.keys(effect)) {
    const v = (effect as any)[key];
    out[key] = serializeEffectValue(v);
  }
  // Always carry these even if effect omitted (older variants without
  // explicit visible/blurType still get sane defaults out).
  if (!('visible' in out)) out.visible = true;
  return out;
}

function serializeEffectValue(v: any): any {
  if (v == null) return v;
  if (typeof v !== 'object') return v;
  // RGBA color → hex + opacity
  if (typeof v.r === 'number' && typeof v.g === 'number' && typeof v.b === 'number') {
    const col: any = { hex: rgbToHex(v.r, v.g, v.b), opacity: typeof v.a === 'number' ? v.a : 1 };
    const csc = plainSource(v.sourceColor);
    if (csc) col.sourceColor = csc;
    return col;
  }
  // Vector
  if (typeof v.x === 'number' && typeof v.y === 'number' && Object.keys(v).length === 2) {
    return { x: v.x, y: v.y };
  }
  // Variable alias
  if (v.type === 'VARIABLE_ALIAS' && typeof v.id === 'string') {
    return { variableId: v.id, type: 'VARIABLE_ALIAS' };
  }
  // Array
  if (Array.isArray(v)) return v.map(serializeEffectValue);
  // Generic object (boundVariables, gradient stops, shader uniforms, etc.)
  const out: any = {};
  for (const k of Object.keys(v)) out[k] = serializeEffectValue(v[k]);
  return out;
}

// Project an arbitrary host object (e.g. a Shader) to plain JSON-safe data,
// dropping functions so the postMessage structured-clone can't throw.
function plainData(v: any): any {
  if (v == null || typeof v === 'function') return undefined;
  if (typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(plainData).filter((x) => x !== undefined);
  const o: any = {};
  for (const k of Object.keys(v)) {
    const pv = plainData(v[k]);
    if (pv !== undefined) o[k] = pv;
  }
  return o;
}

// Custom animation styles (Motion): BaseStyleMixin fields + animationEntries.
function serializeCustomAnimationStyle(s: any): any {
  return {
    id: s.id,
    key: s.key,
    name: s.name,
    description: s.description,
    type: s.type,
    remote: !!s.remote,
    animationEntries: plainData(s.animationEntries) ?? [],
  };
}
async function getCustomAnimationStyle(id: any): Promise<any> {
  if (typeof id !== 'string' || !id) throw new Error("'styleId' (a custom animation style id) is required");
  const s: any = await figma.getStyleByIdAsync(id);
  if (!s) throw new Error(`Style not found: ${id}`);
  if (s.type !== 'CUSTOM_ANIMATION') throw new Error(`Style ${id} is ${s.type}, not a CUSTOM_ANIMATION style`);
  return s;
}

// Paginated library-usage scans. A scan walks the tree ONCE (cached here as
// node refs), then each get_library_usage call resolves the next batch of
// instances → components, advancing a cursor until every node is covered — so
// the union across pages is COMPLETE (never a silently-capped partial). Keyed
// by an opaque cursor id; pruned when finished or when too many pile up.
interface LibScan { roots: BaseNode[]; page: number; node: number; nodes: BaseNode[]; i: number; scope: string; styleSeen: Set<string>; startedAt: number; }
const _libScans = new Map<string, LibScan>();
let _libScanSeq = 0;

// Inverse of serializeEffectValue — accept the shapes our reads emit so a
// read → edit → write round-trip works. Converts {hex,opacity} back to an
// RGBA color and {variableId,type:'VARIABLE_ALIAS'} back to Figma's alias
// shape; passes everything else (incl. {x,y} vectors) through, recursing
// arrays/objects. Assigned shapes like set_node_property effects flow through
// this so agents can write back exactly what get_node returned.
function rehydrateValue(v: any): any {
  if (v == null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(rehydrateValue);
  // {hex, opacity} → RGBA (only when it isn't already an {r,g,b} color).
  // hex may also be any CSS color string; an optional sourceColor rides along.
  if (typeof v.hex === 'string' && !('r' in v)) {
    return colorObj(resolveColor(v), true);
  }
  // {sourceColor, opacity?} with no hex → derive RGBA from the color space.
  if (v.sourceColor !== undefined && typeof v.hex !== 'string' && !('r' in v)) {
    return colorObj(resolveColor(v), true);
  }
  // Our serialized alias shape → Figma's alias shape.
  if (v.type === 'VARIABLE_ALIAS' && typeof v.variableId === 'string' && !('id' in v)) {
    return { type: 'VARIABLE_ALIAS', id: v.variableId };
  }
  const out: any = {};
  for (const k of Object.keys(v)) {
    const x = v[k];
    // A color given as a CSS string / {space,...} under a color key (effect
    // color, duotone secondaryColor, …) → RGBA (+ sourceColor).
    if (
      (k === 'color' || k === 'secondaryColor') &&
      x &&
      (typeof x === 'string' || (typeof x === 'object' && typeof x.space === 'string'))
    ) {
      try {
        out[k] = colorObj(resolveColor(x), true);
        continue;
      } catch (e) {
        if (typeof x === 'object') throw e;
      }
    }
    out[k] = rehydrateValue(x);
  }
  return out;
}

function hasFills(node: BaseNode): node is BaseNode & MinimalFillsMixin {
  return 'fills' in node;
}
function hasStrokes(node: BaseNode): node is BaseNode & MinimalStrokesMixin {
  return 'strokes' in node;
}
function hasChildren(node: BaseNode): node is BaseNode & ChildrenMixin {
  return 'children' in node;
}

interface SerializeOpts {
  depth: number;
  maxDepth: number;
  includeChildren?: boolean;
  includePluginData?: boolean;
  pluginDataKeys?: string[];   // when set, only emit these keys
  includeBoundVariables?: boolean;
  properties?: Set<string>;    // when set, only emit these top-level fields
  includeParent?: boolean;     // emit parent stub
  // At the depth limit, omit the next layer so depth N is exactly N levels;
  // the cut node carries childCount + truncated instead. true → list that
  // layer as {id,name,type,childCount} stubs. (A spent node budget always
  // collapses to stubs.)
  stubs?: boolean;
  // Shared mutable node budget. Bounds total nodes walked so a huge
  // selection can't produce a multi-minute / multi-MB serialize that
  // blows the caller's stall watchdog. When exhausted, deeper children
  // collapse to stubs and the node carries `truncated: true`.
  // `bytes` / `stubBytes` (only on reads the bridge sent a cap for): the serialized size this
  // call may still spend on full nodes, and on collapsed stubs once that is gone.
  budget?: { remaining: number; bytes?: number; stubBytes?: number; cutBySize?: boolean };
  // What keeps this node's whole branch from showing, handed down the walk. undefined = not looked up yet.
  above?: NotShown | null;
}

// Why a layer cannot be seen. `by`: the ancestor that causes it (absent: the layer itself). `alsoBy`: an
// ancestor hides it too. `state`: what decides it, so it is part of a component's states and may show
// elsewhere; absent means simply hidden.
interface NotShown { why: 'hidden' | 'transparent'; by?: string; alsoBy?: string; state?: string }

function notShownState(node: any, field: 'visible' | 'opacity'): string | undefined {
  try {
    const prop = field === 'visible' ? node.componentPropertyReferences?.visible : undefined;
    if (prop) return `component property ${prop}`;
  } catch { /* not part of a component */ }
  try {
    const v = node.boundVariables?.[field];
    if (v) return `variable ${v.id}`;
  } catch { /* no variables here */ }
  try {
    // Inside a variant (or an instance of one) another variant may show it, unless it was hidden by hand on
    // an instance.
    let variant = false;
    for (let p = node.parent; p && p.type !== 'PAGE'; p = p.parent) {
      if (p.type === 'INSTANCE') {
        if ((p.overrides ?? []).some((o: any) => o.id === node.id && o.overriddenFields.includes(field))) return undefined;
        if (p.variantProperties) variant = true;
      } else if (p.type === 'COMPONENT' && p.parent?.type === 'COMPONENT_SET') variant = true;
    }
    if (variant) return 'variant';
  } catch { /* unreadable: say only that it is hidden */ }
  return undefined;
}

function ownNotShown(node: any): NotShown | undefined {
  const field = node.visible === false ? 'visible' : node.opacity === 0 ? 'opacity' : undefined;
  if (!field) return undefined;
  const state = notShownState(node, field);
  return { why: field === 'visible' ? 'hidden' : 'transparent', ...(state ? { state } : {}) };
}

// What `node` passes on to its children: the outermost cause wins, it is the one to change first.
function notShownBelow(node: any, above: NotShown | null): NotShown | null {
  if (above) return above;
  const own = ownNotShown(node);
  if (own) return { ...own, by: node.id };
  if (node.type === 'SECTION' && node.sectionContentsHidden === true) return { why: 'hidden', by: node.id };
  return null;
}

function notShownAbove(node: BaseNode): NotShown | null {
  const chain: BaseNode[] = [];
  for (let p = node.parent; p && p.type !== 'PAGE' && p.type !== 'DOCUMENT'; p = p.parent) chain.push(p);
  let above: NotShown | null = null;
  for (const p of chain.reverse()) above = notShownBelow(p, above);
  return above;
}

function notShownMark(node: BaseNode, above: NotShown | null): NotShown | undefined {
  const own = ownNotShown(node);
  if (own && above) return { ...own, alsoBy: above.by };
  return own ?? above ?? undefined;
}

// Default ceilings for node-level reads when the caller doesn't override.
// Generous enough for real components, bounded enough to return fast.
const DEFAULT_READ_DEPTH = 12;
const DEFAULT_READ_NODE_BUDGET = 3000;

// `detail` presets for node reads: named `properties` whitelists. 'full' (the default) is no
// whitelist. A read costs one Figma property read per field per node (10 to 100 us each), so a
// lean read is about 10x faster and 17x smaller than a full one (standard: 1.5x, half the size; measured on a 380-node frame). An explicit `properties` list wins.
const DETAIL_LEAN = ['visible', 'locked', 'connectorStart', 'connectorEnd'];
const DETAIL_STANDARD = [
  ...DETAIL_LEAN,
  'x', 'y', 'width', 'height', 'rotation', 'opacity', 'blendMode', 'clipsContent', 'isMask',
  'fills', 'strokes', 'strokeWeight', 'strokeAlign', 'cornerRadius', 'topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius',
  'layoutMode', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'itemSpacing', 'counterAxisSpacing', 'primaryAxisSizingMode', 'counterAxisSizingMode',
  'primaryAxisAlignItems', 'counterAxisAlignItems', 'layoutWrap', 'layoutAlign', 'layoutGrow', 'layoutPositioning', 'layoutSizingHorizontal', 'layoutSizingVertical',
  'minWidth', 'maxWidth', 'minHeight', 'maxHeight',
  'characters', 'fontSize', 'fontName', 'textAlignHorizontal', 'textAlignVertical', 'textAutoResize', 'textCase', 'textDecoration', 'lineHeight', 'letterSpacing',
  'fillStyleId', 'strokeStyleId', 'effectStyleId', 'textStyleId',
  'componentId', 'componentName', 'variantProperties',
];

// Not every kind of Figma file has every function: Slides has no components and no pages, for example. Figma itself
// only says "not a function".
function needs(fn: string, what: string): void {
  if (typeof (figma as any)[fn] === 'function') return;
  const where = ({ slides: 'Figma Slides', figjam: 'FigJam', figma: 'design', dev: 'Dev Mode' } as Record<string, string>)[figma.editorType] ?? figma.editorType;
  throw new Error(`not_in_this_editor: Figma does not let plugins create ${what} in ${where} files. Nothing was changed.`);
}

function focusedSlideCtx(): Record<string, unknown> {
  try {
    const f = (figma.currentPage as any).focusedSlide;
    return f ? { focusedSlideId: f.id } : {};
  } catch { return {}; }
}

function maybe(out: any, opts: SerializeOpts, key: string, val: () => any) {
  if (opts.properties && !opts.properties.has(key)) return;
  const v = val();
  if (v !== undefined) out[key] = v;
}

function serializeBoundVariables(node: any): Record<string, unknown> | undefined {
  const bv = node.boundVariables;
  if (!bv || typeof bv !== 'object') return undefined;
  const out: Record<string, unknown> = {};
  for (const [prop, alias] of Object.entries(bv)) {
    if (!alias) continue;
    if (Array.isArray(alias)) {
      out[prop] = alias.map((a: any) => ({ variableId: a?.id, type: a?.type }));
    } else {
      out[prop] = { variableId: (alias as any).id, type: (alias as any).type };
    }
  }
  return Object.keys(out).length ? out : undefined;
}

function serializePluginData(node: BaseNode, keys?: string[]): Record<string, string> | undefined {
  const pluginKeys = keys && keys.length ? keys : node.getPluginDataKeys?.() ?? [];
  if (!pluginKeys.length) return undefined;
  const out: Record<string, string> = {};
  for (const k of pluginKeys) {
    const v = node.getPluginData(k);
    if (v) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

// {collectionId: modeId} -> {collectionId: {collection, mode}} with readable names. Collection
// lookups are cached for ~2s so a tree read doesn't re-fetch the same collection per node.
let modeNameCache: { t: number; byId: Map<string, { name: string; modes: Map<string, string> } | null> } = { t: 0, byId: new Map() };
async function resolveModeNames(resolved: Record<string, string>): Promise<Record<string, { collection?: string; mode?: string }>> {
  const now = Date.now();
  if (now - modeNameCache.t > 2000) modeNameCache = { t: now, byId: new Map() };
  const out: Record<string, { collection?: string; mode?: string }> = {};
  for (const [collId, modeId] of Object.entries(resolved)) {
    let info = modeNameCache.byId.get(collId);
    if (info === undefined) {
      try {
        const c = await figma.variables.getVariableCollectionByIdAsync(collId);
        info = c ? { name: c.name, modes: new Map(c.modes.map((m: any) => [m.modeId, m.name] as [string, string])) } : null;
      } catch { info = null; }
      modeNameCache.byId.set(collId, info);
    }
    out[collId] = { collection: info?.name, mode: info?.modes.get(modeId) };
  }
  return out;
}

async function serializeNode(
  node: BaseNode,
  optsOrDepth: SerializeOpts | number,
  maxDepth?: number,
  includeChildren?: boolean,
): Promise<any> {
  // Back-compat with the old positional signature.
  const opts: SerializeOpts =
    typeof optsOrDepth === 'number'
      ? { depth: optsOrDepth, maxDepth: maxDepth ?? Number.POSITIVE_INFINITY, includeChildren: includeChildren !== false }
      : optsOrDepth;
  const wantAll = !opts.properties;
  const want = (k: string) => wantAll || opts.properties!.has(k);

  const out: any = {
    id: node.id,
    name: node.name,
    type: node.type,
  };
  const sn = node as any;
  // Never filtered out: a lean read that lists a layer nobody can see must say so.
  const above = opts.above === undefined ? notShownAbove(node) : opts.above;
  const mark = notShownMark(node, above);
  if (mark) out.notShown = mark;

  // Identity / parent
  if (opts.includeParent && node.parent) {
    out.parent = { id: node.parent.id, name: node.parent.name, type: node.parent.type };
  }

  // Geometry
  if (want('visible') && 'visible' in node) out.visible = sn.visible;
  if (want('locked') && 'locked' in node) out.locked = sn.locked;
  if (want('x') && 'x' in node) out.x = sn.x;
  if (want('y') && 'y' in node) out.y = sn.y;
  if (want('width') && 'width' in node) out.width = sn.width;
  if (want('height') && 'height' in node) out.height = sn.height;
  if (want('rotation') && 'rotation' in node) out.rotation = sn.rotation;
  // 3D transforms (beta, Plugin API update 142). A full read leaves them out at
  // their defaults so ordinary payloads do not grow; named in `properties`, they
  // are always returned.
  if (want('transform3d') && 'transform3d' in node) {
    try { const t = sn.transform3d; if (!wantAll || !is3dDefault('transform3d', t)) out.transform3d = t; } catch { /* beta */ }
  }
  if (want('transformOrigin') && 'transformOrigin' in node) {
    try { const t = sn.transformOrigin; if (!wantAll || !is3dDefault('transformOrigin', t)) out.transformOrigin = t; } catch { /* beta */ }
  }
  if (want('scene3d') && 'scene3d' in node) {
    try { const t = sn.scene3d; if (!wantAll || !is3dDefault('scene3d', t)) out.scene3d = t; } catch { /* beta */ }
  }
  if (want('opacity') && 'opacity' in node) out.opacity = sn.opacity;
  if (want('blendMode') && 'blendMode' in node) out.blendMode = sn.blendMode;
  if (want('isMask') && 'isMask' in node) out.isMask = sn.isMask;
  if (want('clipsContent') && 'clipsContent' in node) out.clipsContent = sn.clipsContent;
  if (want('constraints') && 'constraints' in node) out.constraints = sn.constraints;
  if (want('relativeTransform') && 'relativeTransform' in node) out.relativeTransform = sn.relativeTransform;
  if (want('absoluteBoundingBox') && 'absoluteBoundingBox' in node) out.absoluteBoundingBox = sn.absoluteBoundingBox;
  if (want('targetAspectRatio') && 'targetAspectRatio' in node && sn.targetAspectRatio) out.targetAspectRatio = sn.targetAspectRatio;
  // Opt-in only (must be named in `properties`): redundant with relativeTransform
  // / absoluteBoundingBox for most callers, so they stay out of the default payload.
  const explicit = (k: string) => !!opts.properties && opts.properties.has(k);
  if (explicit('absoluteTransform') && 'absoluteTransform' in node) out.absoluteTransform = sn.absoluteTransform;
  if (explicit('absoluteRenderBounds') && 'absoluteRenderBounds' in node) out.absoluteRenderBounds = sn.absoluteRenderBounds;

  // Fills / strokes / effects
  if (want('fills')) {
    if (hasFills(node)) {
      const fills = node.fills;
      out.fills = fills === figma.mixed ? 'mixed' : fills.map(serializePaint);
    } else {
      out.fills = [];
    }
  }
  if (want('strokes') && hasStrokes(node)) {
    out.strokes = node.strokes.map(serializePaint);
  } else if (want('strokes')) {
    out.strokes = [];
  }
  if (want('strokeWeight') && 'strokeWeight' in node && sn.strokeWeight !== figma.mixed) {
    out.strokeWeight = sn.strokeWeight;
  }
  for (const k of ['strokeAlign', 'strokeJoin', 'strokeCap', 'strokeMiterLimit', 'dashPattern', 'strokeTopWeight', 'strokeRightWeight', 'strokeBottomWeight', 'strokeLeftWeight', 'complexStrokeProperties', 'variableWidthStrokeProperties']) {
    if (want(k) && k in node) {
      const v = sn[k];
      if (v !== undefined && v !== figma.mixed) out[k] = v;
    }
  }
  if (want('effects') && 'effects' in node) {
    out.effects = sn.effects.map(serializeEffect);
  }

  // Corner radii
  if (want('cornerRadius') && 'cornerRadius' in node) {
    const cr = sn.cornerRadius;
    if (cr !== figma.mixed) out.cornerRadius = cr;
  }
  for (const k of ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius', 'cornerSmoothing']) {
    if (want(k) && k in node) out[k] = sn[k];
  }

  // Auto-layout / sizing
  if ('layoutMode' in node) {
    const f = sn as FrameNode;
    if (want('layoutMode')) out.layoutMode = f.layoutMode;
    for (const k of ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'itemSpacing', 'counterAxisSpacing', 'primaryAxisSizingMode', 'counterAxisSizingMode', 'primaryAxisAlignItems', 'counterAxisAlignItems', 'layoutWrap', 'itemReverseZIndex', 'strokesIncludedInLayout']) {
      if (want(k) && k in f) out[k] = (f as any)[k];
    }
    // Wrap track alignment ('AUTO' | 'SPACE_BETWEEN'): only meaningful when layoutWrap is
    // 'WRAP', so omitted otherwise to keep default payloads lean (name it in `properties` to force).
    if (want('counterAxisAlignContent') && 'counterAxisAlignContent' in f && (explicit('counterAxisAlignContent') || (f as any).layoutWrap === 'WRAP')) {
      try { out.counterAxisAlignContent = (f as any).counterAxisAlignContent; } catch { /* unsupported on this node */ }
    }
    // CSS-grid auto-layout container props (layoutMode 'GRID').
    for (const k of ['gridRowCount', 'gridColumnCount', 'gridRowGap', 'gridColumnGap', 'gridColumnSizes', 'gridRowSizes', 'gridAutoTracks', 'gridItemsPositioning']) {
      if (want(k) && k in f) out[k] = (f as any)[k];
    }
  }
  for (const k of ['layoutAlign', 'layoutGrow', 'layoutPositioning', 'layoutSizingHorizontal', 'layoutSizingVertical', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight']) {
    if (want(k) && k in node) out[k] = sn[k];
  }
  // Grid-child placement props (present on children of a GRID frame).
  for (const k of ['gridRowSpan', 'gridColumnSpan', 'gridRowAnchorIndex', 'gridColumnAnchorIndex', 'gridChildHorizontalAlign', 'gridChildVerticalAlign']) {
    if (want(k) && k in node) out[k] = sn[k];
  }
  if (want('layoutGrids') && 'layoutGrids' in node) out.layoutGrids = sn.layoutGrids;

  // TEXT
  if (node.type === 'TEXT') {
    const t = node as TextNode;
    if (want('characters')) out.characters = t.characters;
    if (want('fontSize') && t.fontSize !== figma.mixed) out.fontSize = t.fontSize;
    if (want('fontName') && t.fontName !== figma.mixed) {
      out.fontFamily = (t.fontName as FontName).family;
      out.fontWeight = (t.fontName as FontName).style;
      out.fontName = t.fontName;
    }
    if (want('textAlignHorizontal') && t.textAlignHorizontal) out.textAlignHorizontal = t.textAlignHorizontal;
    if (want('textAlignVertical') && t.textAlignVertical) out.textAlignVertical = t.textAlignVertical;
    if (want('textAutoResize')) out.textAutoResize = t.textAutoResize;
    if (want('textCase') && t.textCase !== figma.mixed) out.textCase = t.textCase;
    // Figma update 134. Omitted when mixed across ranges (read per-range with
    // get_styled_text_segments fields:['textWrapStyle']) or on older clients.
    if (want('textWrapStyle') && (t as any).textWrapStyle !== undefined && (t as any).textWrapStyle !== figma.mixed) out.textWrapStyle = (t as any).textWrapStyle;
    if (want('textDecoration') && t.textDecoration !== figma.mixed) out.textDecoration = t.textDecoration;
    if (want('lineHeight') && t.lineHeight !== figma.mixed) out.lineHeight = t.lineHeight;
    if (want('letterSpacing') && t.letterSpacing !== figma.mixed) out.letterSpacing = t.letterSpacing;
    if (want('paragraphSpacing')) out.paragraphSpacing = t.paragraphSpacing;
    if (want('paragraphIndent')) out.paragraphIndent = t.paragraphIndent;
    if (want('hyperlink') && t.hyperlink !== figma.mixed) out.hyperlink = t.hyperlink;
    if (want('listOptions') && (t as any).listOptions !== figma.mixed) out.listOptions = (t as any).listOptions;
    // Text details (Figma 1.142 typings). Mixed values and null decoration
    // extras (text not decorated) are omitted; read per-range with
    // get_styled_text_segments. Guarded so older clients just omit them.
    serializeTextDetails(t as any, want, out);
  }

  // INSTANCE / COMPONENT / COMPONENT_SET
  if (node.type === 'INSTANCE') {
    const inst = node as InstanceNode;
    // getMainComponentAsync is expensive per node — only resolve it when the
    // caller actually wants componentId/componentName (so a lean `properties`
    // whitelist skips the cost entirely across a big instance tree).
    if (want('componentId') || want('componentName')) {
      const main = await inst.getMainComponentAsync();
      if (want('componentId')) out.componentId = main?.id;
      if (want('componentName')) out.componentName = main?.name;
    }
    // The resolved variant selection (e.g. {Type:'Multi select', Selected:'Off'}).
    // Previously not serialized at all — agents had to hand-roll it in run_script.
    if (want('variantProperties')) out.variantProperties = inst.variantProperties ?? null;
    if (want('componentProperties')) out.componentProperties = inst.componentProperties;
    if (want('overrides')) out.overrides = inst.overrides;
    if (want('exposedInstances')) out.exposedInstances = inst.exposedInstances?.map((x) => ({ id: x.id, name: x.name }));
    if (want('isExposedInstance')) out.isExposedInstance = inst.isExposedInstance;
  }
  // A SLOT's current contents vs the limits set on its SLOT property's slotSettings.
  if (node.type === 'SLOT') {
    maybe(out, opts, 'limitViolations', () => {
      try { return Array.from((node as any).limitViolations ?? []); } catch { return undefined; }
    });
  }
  // Page dividers are PAGE nodes whose name is all '*' / '–' / '—' / spaces.
  if (node.type === 'PAGE') {
    maybe(out, opts, 'isPageDivider', () => (node as PageNode).isPageDivider === true);
  }
  // Dev Mode status — only emitted when set (null = no status, omitted to keep reads lean).
  // Present on frames/components/instances/sections (DevStatusMixin).
  maybe(out, opts, 'devStatus', () => {
    try {
      if (!('devStatus' in (node as any))) return undefined;
      const ds = (node as any).devStatus;
      return ds ? { type: ds.type, ...(ds.description ? { description: ds.description } : {}) } : undefined;
    } catch { return undefined; }
  });
  // Page setup: guides, canvas backgrounds, prototype flow starting points / start node.
  if (node.type === 'PAGE') {
    const pg = node as PageNode;
    maybe(out, opts, 'guides', () => { try { return pg.guides.map((g) => ({ axis: g.axis, offset: g.offset })); } catch { return undefined; } });
    maybe(out, opts, 'backgrounds', () => { try { return pg.backgrounds.map(serializePaint); } catch { return undefined; } });
    maybe(out, opts, 'flowStartingPoints', () => { try { return pg.flowStartingPoints.map((f) => ({ nodeId: f.nodeId, name: f.name })); } catch { return undefined; } });
    maybe(out, opts, 'prototypeStartNodeId', () => { try { return pg.prototypeStartNode ? pg.prototypeStartNode.id : null; } catch { return undefined; } });
  }
  // Component extras: rich-text description, default variant, legacy variant-group view.
  if (node.type === 'COMPONENT' || node.type === 'COMPONENT_SET') {
    const cx = node as ComponentNode | ComponentSetNode;
    maybe(out, opts, 'descriptionMarkdown', () => { try { return cx.descriptionMarkdown || undefined; } catch { return undefined; } });
  }
  if (node.type === 'COMPONENT_SET') {
    const cs = node as ComponentSetNode;
    maybe(out, opts, 'defaultVariant', () => { try { const v = cs.defaultVariant; return v ? { id: v.id, name: v.name } : undefined; } catch { return undefined; } });
    maybe(out, opts, 'variantGroupProperties', () => { try { return cs.variantGroupProperties; } catch { return undefined; } });
  }
  if (node.type === 'INSTANCE') {
    // Normally 1; only differs when the instance was resized with the scale tool (K).
    maybe(out, opts, 'scaleFactor', () => { try { return (node as InstanceNode).scaleFactor; } catch { return undefined; } });
  }
  // Slides: whether the slide is skipped in presentation mode.
  if (node.type === 'SLIDE') {
    maybe(out, opts, 'isSkippedSlide', () => { try { return (node as any).isSkippedSlide; } catch { return undefined; } });
  }
  // FigJam: sticky author/width flags, connector caps + label background, table-cell position.
  if (node.type === 'STICKY') {
    for (const k of ['authorVisible', 'isWideWidth', 'authorName']) {
      maybe(out, opts, k, () => { try { return sn[k]; } catch { return undefined; } });
    }
  }
  if (node.type === 'CONNECTOR') {
    // connectorStart / connectorEnd: {endpointNodeId, magnet} on a layer, {position} on the empty canvas.
    for (const k of ['connectorStart', 'connectorEnd', 'connectorStartStrokeCap', 'connectorEndStrokeCap']) {
      maybe(out, opts, k, () => { try { return sn[k]; } catch { return undefined; } });
    }
    maybe(out, opts, 'textBackground', () => {
      try {
        const f = sn.textBackground?.fills;
        if (f === undefined) return undefined;
        return { fills: f === figma.mixed ? 'mixed' : (f as Paint[]).map(serializePaint) };
      } catch { return undefined; }
    });
  }
  if ((node.type as string) === 'TABLE_CELL') {
    for (const k of ['rowIndex', 'columnIndex']) {
      maybe(out, opts, k, () => { try { return sn[k]; } catch { return undefined; } });
    }
  }
  if (node.type === 'COMPONENT' || node.type === 'COMPONENT_SET') {
    const c = node as ComponentNode | ComponentSetNode;
    if (want('key')) out.key = c.key;
    if (want('description')) out.description = c.description;
    if (want('documentationLinks')) out.documentationLinks = c.documentationLinks;
    if (want('componentPropertyDefinitions')) {
      try { out.componentPropertyDefinitions = (c as any).componentPropertyDefinitions; } catch {}
    }
  }

  // Style binding ids
  for (const k of ['fillStyleId', 'strokeStyleId', 'effectStyleId', 'gridStyleId']) {
    if (want(k) && k in node) {
      const v = sn[k];
      if (v && v !== figma.mixed) out[k] = v;
    }
  }
  if (want('textStyleId') && node.type === 'TEXT') {
    const tsid = (node as TextNode).textStyleId;
    if (tsid && tsid !== figma.mixed) out.textStyleId = tsid;
  }

  // Mask type: only meaningful on masks (a non-mask's maskType is just the 'ALPHA' default).
  if (want('maskType') && 'maskType' in node && (explicit('maskType') || sn.isMask === true)) out.maskType = sn.maskType;
  // Scrolling-frame fixed children count (omitted when 0 unless requested) + overlay settings
  // (read-only in the Plugin API; opt-in via `properties` so plain frames stay lean).
  if (want('numberOfFixedChildren') && 'numberOfFixedChildren' in node && (explicit('numberOfFixedChildren') || sn.numberOfFixedChildren > 0)) {
    out.numberOfFixedChildren = sn.numberOfFixedChildren;
  }
  for (const k of ['overlayPositionType', 'overlayBackground', 'overlayBackgroundInteraction']) {
    if (explicit(k) && k in node) {
      try { out[k] = serializeEffectValue(sn[k]); } catch { /* not a frame overlay target */ }
    }
  }
  // Vector handle mirroring (NONE | ANGLE | ANGLE_AND_LENGTH | 'mixed'): opt-in.
  if (explicit('handleMirroring') && 'handleMirroring' in node) {
    try { out.handleMirroring = sn.handleMirroring === figma.mixed ? 'mixed' : sn.handleMirroring; } catch { /* ignore */ }
  }
  // Raw vector outlines ({windingRule, data}[]): can be huge, so opt-in only. get_node/get_nodes/
  // get_selection stay under the read_too_large cap; search_nodes/export_node JSON do not.
  for (const k of ['fillGeometry', 'strokeGeometry']) {
    if (explicit(k) && k in node) {
      try { out[k] = sn[k]; } catch { /* geometry unavailable (e.g. group) */ }
    }
  }

  // Bound variables
  if (opts.includeBoundVariables) {
    const bv = serializeBoundVariables(node);
    if (bv) out.boundVariables = bv;
  }

  // Read-only variable-resolution fields. Expensive/noisy, so opt-in ONLY via the
  // `properties` whitelist (never part of the default output).
  if (opts.properties) {
    if (opts.properties.has('resolvedVariableModes')) {
      try {
        const r = sn.resolvedVariableModes;
        if (r && typeof r === 'object' && Object.keys(r).length) out.resolvedVariableModes = { ...r };
      } catch {}
    }
    if (opts.properties.has('resolvedVariableModeNames')) {
      try {
        const r = sn.resolvedVariableModes;
        if (r && typeof r === 'object' && Object.keys(r).length) out.resolvedVariableModeNames = await resolveModeNames(r);
      } catch {}
    }
    if (opts.properties.has('inferredVariables')) {
      try {
        const inf = sn.inferredVariables;
        if (inf && typeof inf === 'object') {
          const o: Record<string, unknown> = {};
          for (const [field, val] of Object.entries(inf)) {
            if (!Array.isArray(val) || !val.length) continue;
            // fills/strokes are VariableAlias[][] (index matches node.fills/strokes); other fields VariableAlias[].
            const ids = val.map((a: any) => (Array.isArray(a) ? a.map((x: any) => x?.id) : a?.id));
            const nonEmpty = ids.some((x: any) => (Array.isArray(x) ? x.length > 0 : !!x));
            if (nonEmpty) o[field] = ids;
          }
          if (Object.keys(o).length) out.inferredVariables = o;
        }
      } catch {}
    }
  }

  // Export settings
  if (want('exportSettings') && 'exportSettings' in node) {
    out.exportSettings = sn.exportSettings;
  }

  // Plugin data
  if (opts.includePluginData) {
    const pd = serializePluginData(node, opts.pluginDataKeys);
    if (pd) out.pluginData = pd;
  }

  // Spend the byte budget on this node's own fields (children are not in `out` yet).
  const bud = opts.budget;
  if (bud && bud.bytes !== undefined) {
    try { bud.bytes -= JSON.stringify(out).length + 1; } catch { /* unserialisable: counted as free */ }
  }
  const spent = (): boolean => !!bud && (bud.remaining <= 0 || (bud.bytes !== undefined && bud.bytes <= 0));

  // Children
  if (hasChildren(node) && (opts.includeChildren !== false)) {
    const kids = node.children;
    const below = notShownBelow(node, above);
    const stub = (c: BaseNode) => {
      const off = notShownMark(c, below);
      return { id: c.id, name: c.name, type: c.type, ...(off ? { notShown: off } : {}), childCount: hasChildren(c) ? c.children.length : 0 };
    };
    // Stubs draw on their own small pool once the byte budget is gone, so a frame with
    // thousands of children cannot overflow the cap with stubs alone; the rest are counted.
    const pushStub = (list: any[], c: BaseNode) => {
      if (bud && bud.stubBytes !== undefined) {
        bud.stubBytes -= 90;
        if (bud.stubBytes < 0) { out.omittedChildren = (out.omittedChildren || 0) + 1; return; }
      }
      const s: any = stub(c);
      if (s.notShown && bud && bud.stubBytes !== undefined) bud.stubBytes -= 70;
      list.push(s);
    };
    // Collapse to stubs at max depth OR when the node/byte budget is spent.
    const budgetSpent = spent();
    if (opts.depth >= opts.maxDepth || budgetSpent) {
      if (opts.stubs !== true && !budgetSpent) out.childCount = kids.length;
      else { const list: any[] = []; for (const c of kids) pushStub(list, c); out.children = list; }
      if (kids.length) out.truncated = true;
      if (budgetSpent && bud && bud.bytes !== undefined && bud.bytes <= 0 && kids.length) { out.truncatedReason = 'size'; bud.cutBySize = true; }
    } else {
      const childOpts: SerializeOpts = { ...opts, depth: opts.depth + 1, includeParent: false, above: below };
      const out2: any[] = [];
      for (const c of kids) {
        if (opts.budget) {
          if (spent()) {
            pushStub(out2, c);
            out.truncated = true;
            if (opts.budget.bytes !== undefined && opts.budget.bytes <= 0) { out.truncatedReason = 'size'; opts.budget.cutBySize = true; }
            continue;
          }
          opts.budget.remaining -= 1;
        }
        out2.push(await serializeNode(c, childOpts));
      }
      out.children = out2;
    }
  }

  return out;
}

// ---------- tool handlers ----------

// Figma's getNodeByIdAsync HANGS (never resolves) on a removed/invalid id
// instead of returning null — a single bad id would otherwise eat the whole
// request budget. Race a bounded timeout so it fast-fails with a typed,
// actionable node_not_found. Every handler resolves ids through here, so all
// of them (get_node, get_nodes, delete_node, set_node_property, …) get it.
const GETNODE_TIMEOUT_MS = 8000;
async function getNode(id: string): Promise<BaseNode> {
  let timer: ReturnType<typeof setTimeout>;
  const raced = await Promise.race([
    figma.getNodeByIdAsync(id).then((n) => ({ n }) as { n: BaseNode | null }),
    new Promise<{ timedOut: true }>((r) => { timer = setTimeout(() => r({ timedOut: true }), GETNODE_TIMEOUT_MS); }),
  ]);
  clearTimeout(timer!);
  if ('timedOut' in raced) {
    throw new Error(
      `node_not_found: '${id}' did not resolve in ${GETNODE_TIMEOUT_MS / 1000}s — almost certainly removed or invalid ` +
        `(Figma's getNodeByIdAsync hangs on removed ids instead of returning null). If the node IS valid, its page may be ` +
        `unloaded/heavy — make that page current with set_current_page first, then retry.`,
    );
  }
  if (!raced.n) throw new Error(`Node not found: ${id}`);
  return raced.n;
}

// Figma's import*ByKeyAsync never settles for a key it can't resolve (unknown key, or a
// library that isn't enabled in this file) — no resolve, no reject. Left alone that eats the
// bridge's whole 10s budget and surfaces as a vague request_timeout, so race a shorter
// timeout and throw a typed, actionable error instead.
const IMPORT_TIMEOUT_MS = 6000;
async function importByKey<T>(what: string, key: string, run: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const raced = await Promise.race([
    run().then((v) => ({ v }) as { v: T }),
    new Promise<{ timedOut: true }>((r) => { timer = setTimeout(() => r({ timedOut: true }), IMPORT_TIMEOUT_MS); }),
  ]);
  clearTimeout(timer!);
  if ('timedOut' in raced) {
    throw new Error(
      `library_key_unresolved: ${what} '${key}' did not resolve in ${IMPORT_TIMEOUT_MS / 1000}s — Figma found no such item. ` +
        `Either the key is wrong, or the library that publishes it is not enabled for this file (Assets → Libraries). ` +
        `Keys of internal/unpublished items (often underscore-named) never resolve either.`,
    );
  }
  return raced.v;
}

// ---------- gentle bulk-iteration helpers ----------
// The plugin is single-threaded; a synchronous loop over a big node set freezes
// Figma until the tab reloads. These helpers own the loop so the caller (a
// run_script body, or the map_nodes tool) can't write the freezer: they resolve
// a node set via the FAST typed findAllWithCriteria and iterate in chunks that
// yield the thread between batches. Injected into run_script and reused server-
// side.

// Let the single thread breathe (process the event loop) between chunks.
//
// SELF-PACING: a real macrotask yield (setTimeout) is the only way to return to
// Figma's event loop, but in a BACKGROUNDED plugin (the agent case — Figma not
// focused) the browser throttles setTimeout to ~1s. So a per-iteration
// `await yieldNow()` — the pattern the docs recommend — turned a 200ms walk into
// a >10s timeout (one ~1s yield per iteration). Fix: only pay the real yield
// when enough REAL work has elapsed since the last one (default ~500ms); every
// other call is a near-free microtask. Bounded work finishes with zero real
// yields; long work breathes ~twice a second.
//
// PER-INVOCATION CLOCK: the "last real yield" timestamp lives in a closure made
// by createYieldClock(), one per run_script and one per forEachNode run, so two
// concurrent scripts (or a script and a map_nodes) never reset or consume each
// other's pacing. The clock starts "just yielded", so the first stretch of work
// is never charged a (throttled) real yield. There is deliberately no shared
// module-level clock.
// ---- grip:yield-clock begin (self-contained: src/bridge/test/plugin-mutex.mjs evaluates this block from code.js) ----
const YIELD_MIN_INTERVAL_MS = 500;
function createYieldClock(minIntervalMs: number = YIELD_MIN_INTERVAL_MS): () => Promise<void> {
  let lastRealYieldAt = Date.now();
  return function yieldNow(): Promise<void> {
    const now = Date.now();
    if (now - lastRealYieldAt < minIntervalMs) return Promise.resolve();
    lastRealYieldAt = now;
    return new Promise((r) => setTimeout(() => { lastRealYieldAt = Date.now(); r(); }, 0));
  };
} // ---- grip:yield-clock end ----

interface NodeQuery {
  types?: string | string[];
  name?: string;
  nameFlags?: string;
  scope?: string;   // nodeId to search within (bounded subtree)
  page?: string;    // pageId to search (defaults to current page)
}

// Resolve a query to a node array WITHOUT an unbounded page walk. Requires
// `types` (→ findAllWithCriteria, fast + typed) or a `scope` node (bounded
// subtree); refuses a bare page-wide findAll — that's the freeze we're avoiding.
async function findNodes(q: NodeQuery): Promise<SceneNode[]> {
  let root: BaseNode;
  if (q.scope) root = await getNode(q.scope);
  else if (q.page) root = await getNode(q.page);
  else root = figma.currentPage;
  refuseDocument(root);
  const types = q.types ? (Array.isArray(q.types) ? q.types : [q.types]) : undefined;
  let nodes: SceneNode[];
  if (types) {
    nodes = (root as any).findAllWithCriteria({ types }) as SceneNode[];
  } else if (q.scope) {
    nodes = (root as any).findAll(() => true) as SceneNode[];  // bounded to the given subtree
  } else {
    throw new Error(
      "findNodes needs `types` (uses fast findAllWithCriteria) or a `scope` nodeId — a bare page-wide walk would block Figma's single thread. Add types:['FRAME',...] or scope:<nodeId>.",
    );
  }
  if (q.name) {
    const re = new RegExp(q.name, q.nameFlags ?? 'i');
    nodes = nodes.filter((n) => re.test(n.name));
  }
  return nodes;
}

// Iterate a node array (or query) in yielding chunks. fn may be async. Bounded
// by opts.budget; yields every opts.chunk items so the thread never freezes.
async function forEachNode(
  itemsOrQuery: SceneNode[] | NodeQuery,
  fn: (n: SceneNode, i: number) => unknown | Promise<unknown>,
  opts: { chunk?: number; budget?: number } = {},
  // Internal (not exposed to scripts): the pacing clock. A run_script passes its
  // own so the script's yieldNow and its forEachNode share one clock; any other
  // caller gets a fresh clock for this run.
  yieldNow: () => Promise<void> = createYieldClock(),
): Promise<number> {
  const arr = Array.isArray(itemsOrQuery) ? itemsOrQuery : await findNodes(itemsOrQuery);
  const chunk = opts.chunk && opts.chunk > 0 ? opts.chunk : 200;
  const budget = opts.budget && opts.budget > 0 ? opts.budget : Infinity;
  let count = 0;
  for (let i = 0; i < arr.length && count < budget; i++) {
    await fn(arr[i], i);
    count++;
    if (count % chunk === 0) await yieldNow();
  }
  return count;
}

// forEachNode that collects (bounded) results.
async function mapNodes<T>(
  itemsOrQuery: SceneNode[] | NodeQuery,
  fn: (n: SceneNode, i: number) => T | Promise<T>,
  opts: { chunk?: number; budget?: number } = {},
  yieldNow: () => Promise<void> = createYieldClock(),
): Promise<T[]> {
  const out: T[] = [];
  await forEachNode(itemsOrQuery, async (n, i) => { out.push(await fn(n, i)); }, opts, yieldNow);
  return out;
}

// Inspect a run_script body BEFORE eval and push back on patterns that freeze
// Figma's single main thread (which the bridge cannot preempt once running).
// Returns a teaching rejection message, or null to allow. The message names the
// problem AND the better tool — the point is the agent learns, not just blocks.
function inspectScript(code: string): string | null {
  if (/\bwhile\s*\(\s*(?:true|1)\s*\)/.test(code) || /\bfor\s*\(\s*;\s*;\s*\)/.test(code)) {
    return (
      "an unbounded loop (while(true)/for(;;)) runs synchronously on Figma's single main thread and freezes the whole window until the tab is reloaded — the bridge cannot interrupt it. " +
      'Give the loop a hard bound and `await yieldNow()` each iteration, or (better) do bulk node work with the injected `await forEachNode(findNodes({types:[...]}), n => {...})`, which walks in yielding chunks.'
    );
  }
  if (/figma\.(?:currentPage|root)\.findAll\s*\(/.test(code)) {
    return (
      'figma.currentPage/root.findAll(...) walks EVERY node in one synchronous, unbounded pass — on a large file that blocks the main thread and wedges Figma. ' +
      "Use the injected `findNodes({types:[...], scope, name})` (backed by findAllWithCriteria — typed and far faster), or `await forEachNode({types:[...]}, fn)` to iterate in yielding chunks. Pass a `scope` nodeId to bound the search to a subtree."
    );
  }
  // Whole-file walks in the spellings scripts use. Text matching: a nudge, not a boundary.
  if (/\bloadAllPagesAsync\s*\(/.test(code) || /figma\.root\.(?:findAll|findAllWithCriteria|findOne)\s*\(/.test(code) ||
      (/\bfigma\.root\.children\b/.test(code) && /\.(?:findAll|findOne)\s*\(/.test(code))) {
    return (
      'this script walks the whole file (loadAllPagesAsync, figma.root.find*, or findAll on every page), which can freeze a big file for minutes. ' +
      'Search in pieces instead: the search_nodes tool with pageIds:[...] (list_pages shows them) or allPages:true (returns a cursor), or in a script ' +
      "`findNodes({page:<pageId>, types:[...]})` for one page at a time."
    );
  }
  // The pairing secret (see PAIR_STORAGE_KEY) is not for scripts. A nudge like the others, not a
  // boundary: a script can still build the key name at runtime.
  if (/grip\.pairing/.test(code)) {
    return "the plugin's pairing secret in clientStorage is reserved for the plugin itself and is not readable from scripts.";
  }
  return null;
}

async function handle(method: ToolMethod, params: any, reqId?: string): Promise<any> {
  switch (method) {
    case 'get_document': {
      await figma.loadAllPagesAsync();
      return {
        name: figma.root.name,
        id: figma.root.id,
        currentPageId: figma.currentPage.id,
        // 'LEGACY' | 'SRGB' | 'DISPLAY_P3' (read-only in the Plugin API).
        documentColorProfile: (figma.root as any).documentColorProfile ?? null,
        pages: figma.root.children.map((p) => ({
          id: p.id,
          name: p.name,
          isPageDivider: p.isPageDivider === true,
          nodeCount: countNodes(p),
        })),
      };
    }
    case 'get_page_context': {
      // Cheap ground-truth probe: which file/page is this plugin session on,
      // and how much is selected. Lets an agent distinguish "empty here" from
      // "wrong page" before trusting an empty get_selection/search result.
      return {
        file: { key: figma.fileKey ?? figma.root.id, name: figma.root.name },
        page: { id: figma.currentPage.id, name: figma.currentPage.name },
        selectionCount: figma.currentPage.selection.length,
        // Slides editor only: the slide in single-slide view (omitted elsewhere).
        ...focusedSlideCtx(),
      };
    }
    case 'get_page': {
      const depth = clampDepth(params.depth);
      let page: PageNode = figma.currentPage;
      if (params.pageId) {
        const n = await getNode(params.pageId);
        if (n.type !== 'PAGE') throw new Error(`Not a page: ${params.pageId}`);
        page = n as PageNode;
      }
      await page.loadAsync();
      const opts = serializeOptsFrom(params, depth);
      const tree = await serializeNode(page, opts);
      return noteIfCut(opts, applyTreeFilters(tree, params));
    }
    case 'get_node': {
      const n = await getNode(params.nodeId);
      const include = params.includeChildren !== false;
      const depth = params.depth !== undefined
        ? clampDepth(params.depth)
        : (include ? DEFAULT_READ_DEPTH : 0);
      const opts = serializeOptsFrom(params, depth, { includeChildren: include, includeParent: true });
      return noteIfCut(opts, await serializeNode(n, opts));
    }
    case 'get_nodes': {
      const ids: string[] = asIds(params.nodeIds);
      if (!ids.length) throw new Error('get_nodes: nodeIds required');
      const include = params.includeChildren !== false;
      const depth = params.depth !== undefined
        ? clampDepth(params.depth)
        : (include ? DEFAULT_READ_DEPTH : 0);
      const opts = serializeOptsFrom(params, depth, { includeChildren: include });
      const out: any[] = [];
      for (const id of ids) {
        try {
          const n = await getNode(id);
          out.push(await serializeNode(n, opts));
        } catch (err) {
          out.push({ id, error: (err as Error).message });
        }
      }
      return noteIfCut(opts, out);
    }
    case 'get_selection': {
      const include = params.includeChildren !== false;
      const depth = params.depth !== undefined
        ? clampDepth(params.depth)
        : (include ? DEFAULT_READ_DEPTH : 0);
      // One shared opts (and one shared node budget) across the whole
      // selection, walked sequentially. Bounds total work so a single
      // huge selected frame can't run for minutes and trip the caller's
      // stall watchdog. Caller can pass depth:-1 / maxNodes:0 to opt out.
      const opts = serializeOptsFrom(params, depth, { includeChildren: include });
      // pageId: read THAT page's selection (selection is per page in Figma)
      // without switching the file's current page.
      const selPage: PageNode = params.pageId ? await loadedPage(params.pageId) : figma.currentPage;
      const out: any[] = [];
      for (const n of selPage.selection) {
        out.push(await serializeNode(n, opts));
      }
      return noteIfCut(opts, out);
    }
    case 'get_styles': {
      const [paints, texts, effects, grids] = await Promise.all([
        figma.getLocalPaintStylesAsync(),
        figma.getLocalTextStylesAsync(),
        figma.getLocalEffectStylesAsync(),
        figma.getLocalGridStylesAsync(),
      ]);
      return {
        paint: paints.map((s) => ({
          id: s.id,
          name: s.name,
          description: s.description,
          type: 'PAINT',
          value: s.paints.map(serializePaint),
        })),
        text: texts.map((s) => ({
          id: s.id,
          name: s.name,
          description: s.description,
          type: 'TEXT',
          value: {
            fontName: s.fontName,
            fontSize: s.fontSize,
            lineHeight: s.lineHeight,
            letterSpacing: s.letterSpacing,
            textCase: s.textCase,
            textDecoration: s.textDecoration,
            textWrapStyle: (s as any).textWrapStyle,
            leadingTrim: (s as any).leadingTrim,
            listSpacing: (s as any).listSpacing,
            hangingPunctuation: (s as any).hangingPunctuation,
            hangingList: (s as any).hangingList,
          },
        })),
        effect: effects.map((s) => ({
          id: s.id,
          name: s.name,
          description: s.description,
          type: 'EFFECT',
          value: s.effects.map(serializeEffect),
        })),
        grid: grids.map((s) => ({
          id: s.id,
          name: s.name,
          description: s.description,
          type: 'GRID',
          value: s.layoutGrids,
        })),
      };
    }
    case 'get_variables': {
      const collections = await figma.variables.getLocalVariableCollectionsAsync();
      const allVars = await figma.variables.getLocalVariablesAsync();
      // Optional additive params (no params = unchanged output):
      //  variableIds / collectionId: narrow the variables returned.
      //  resolveFor: nodeId. Per variable add `resolved: {value, resolvedType}` for that node
      //    (Variable.resolveForConsumer: follows aliases + the node's explicit/inherited modes).
      //  forCollection: extendedCollectionId. Per variable add `valuesByModeForCollection`
      //    (Variable.valuesByModeForCollectionAsync: overridden-or-inherited values per extended mode).
      const idFilter = params.variableIds !== undefined ? new Set(asIds(params.variableIds)) : null;
      const collFilter = typeof params.collectionId === 'string' && params.collectionId ? params.collectionId : null;
      let consumer: SceneNode | null = null;
      if (params.resolveFor) {
        const n = await getNode(String(params.resolveFor));
        if (!('parent' in n) || n.type === 'DOCUMENT' || n.type === 'PAGE') throw new Error(`resolveFor must be a scene node id (got ${n.type})`);
        consumer = n as SceneNode;
      }
      let extColl: any = null;
      if (params.forCollection) {
        extColl = await figma.variables.getVariableCollectionByIdAsync(String(params.forCollection));
        if (!extColl) throw new Error(`Collection not found: ${params.forCollection}`);
        if (!extColl.isExtension) throw new Error(`forCollection must be an extended collection: ${params.forCollection}`);
      }
      if (idFilter || collFilter || consumer || extColl) {
        const extra = async (v: Variable): Promise<Record<string, any>> => {
          const o: Record<string, any> = {};
          if (consumer) {
            try {
              const r = v.resolveForConsumer(consumer);
              o.resolved = { value: serializeOneVarValue(r.value), resolvedType: r.resolvedType };
            } catch (e: any) { o.resolved = { error: String(e?.message ?? e) }; }
          }
          if (extColl) {
            try {
              const vals = await (v as any).valuesByModeForCollectionAsync(extColl);
              const m: Record<string, any> = {};
              for (const [modeId, raw] of Object.entries(vals ?? {})) m[modeId] = serializeOneVarValue(raw);
              o.valuesByModeForCollection = m;
            } catch (e: any) { o.valuesByModeForCollection = { error: String(e?.message ?? e) }; }
          }
          return o;
        };
        const brief = async (v: Variable) => ({
          id: v.id, name: v.name, key: v.key, resolvedType: v.resolvedType, remote: v.remote,
          valuesByMode: serializeVarValues(v), ...(await extra(v)),
        });
        // Targeted read: only collections that still have a matching variable are returned.
        const out: any[] = [];
        for (const c of collections) {
          if (collFilter && c.id !== collFilter) continue;
          const vars: any[] = [];
          for (const v of allVars) {
            if (v.variableCollectionId !== c.id) continue;
            if (idFilter && !idFilter.has(v.id)) continue;
            vars.push(await brief(v));
          }
          if (vars.length) out.push({ id: c.id, name: c.name, key: c.key, ...serializeCollectionExtension(c), variables: vars });
        }
        // forCollection: inherited variables live in the parent/root collections, which may be
        // remote and absent from the local list; fetch any ids the extension lists that we haven't covered.
        if (extColl && !idFilter && !collFilter) {
          const seen = new Set<string>();
          for (const c of out) for (const v of c.variables) seen.add(v.id);
          const missing: any[] = [];
          for (const id of (extColl.variableIds ?? []) as string[]) {
            if (seen.has(id)) continue;
            const v = await figma.variables.getVariableByIdAsync(id);
            if (v) missing.push(await brief(v));
          }
          if (missing.length) out.push({ id: null, name: '(variables from non-local collections)', variables: missing });
        }
        return out;
      }
      return collections.map((c) => ({
        id: c.id,
        name: c.name,
        key: c.key,
        hiddenFromPublishing: c.hiddenFromPublishing,
        defaultModeId: c.defaultModeId,
        remote: c.remote,
        modes: c.modes.map((m: any) => ({ modeId: m.modeId, name: m.name, ...(m.parentModeId ? { parentModeId: m.parentModeId } : {}) })),
        ...serializeCollectionExtension(c),
        variables: allVars
          .filter((v) => v.variableCollectionId === c.id)
          .map((v) => ({
            id: v.id,
            name: v.name,
            key: v.key,
            description: v.description,
            scopes: v.scopes,
            resolvedType: v.resolvedType,
            hiddenFromPublishing: v.hiddenFromPublishing,
            codeSyntax: v.codeSyntax,
            remote: v.remote,
            valuesByMode: serializeVarValues(v),
          })),
      }));
    }
    case 'get_components': {
      const roots = await scanRootsFor(params);
      const scoped = Boolean(params.scope || params.pages || params.pageIds || params.pageId);
      const wantDefs = params.includePropertyDefinitions ?? scoped;
      const max = typeof params.maxResults === 'number' && params.maxResults > 0 ? params.maxResults : 500;
      const components: any[] = [];
      const sets: any[] = [];
      const add = (n: any) => {
        if (n.type !== 'COMPONENT' && n.type !== 'COMPONENT_SET') return;
        const out: any = { id: n.id, name: n.name, description: n.description, key: n.key, remote: n.remote, documentationLinks: n.documentationLinks };
        if (wantDefs) { try { out.componentPropertyDefinitions = n.componentPropertyDefinitions; } catch {} }
        (n.type === 'COMPONENT' ? components : sets).push(out);
      };
      // A scope that is itself a component counts.
      if (params.scope) add(roots[0]);
      const r = await scanRoots(roots, (n) => { add(n); if (components.length + sets.length >= max) return 'stop'; }, {
        types: ['COMPONENT', 'COMPONENT_SET'], limit: createScanLimit(), yieldNow: createYieldClock(), page: params.pageCursor, node: params.nodeCursor,
      });
      const currentOnly = !scoped && !params.allPages;
      return {
        components, sets,
        ...scanReport(roots as any, r),
        ...(currentOnly ? { searched: { id: figma.currentPage.id, name: figma.currentPage.name }, note: 'Current page only. For more, pass pages:[names or ids] (otherPages lists some) or allPages:true, which returns in pieces.', otherPages: figma.root.children.filter((p) => p.id !== figma.currentPage.id).slice(0, 50).map((p) => p.name) } : {}),
      };
    }
    case 'search_nodes': {
      const max = params.maxResults ?? 50;
      const offset = Math.max(0, params.offset ?? 0);
      const types: string[] | null = params.type
        ? Array.isArray(params.type) ? params.type : [params.type]
        : null;
      const nameRx: RegExp | null = params.nameRegex
        ? new RegExp(params.nameRegex, params.nameFlags ?? 'i')
        : null;
      const needle = !nameRx && params.name ? String(params.name).toLowerCase() : null;
      const fillHex = params.fillHex ? String(params.fillHex).toUpperCase() : null;
      const fillType = params.fillType ? String(params.fillType).toUpperCase() : null;
      const wantStyle = params.hasStyle === true;
      const wantBoundVar = params.hasBoundVariable === true;
      const textContains = params.textContains ? String(params.textContains).toLowerCase() : null;

      const roots = await scanRootsFor(params);
      const matches: SceneNode[] = [];
      const tryMatch = (n: BaseNode): boolean => {
        if (types && !types.includes(n.type)) return false;
        if (nameRx && !nameRx.test(n.name)) return false;
        if (needle && !n.name.toLowerCase().includes(needle)) return false;
        if (textContains && n.type === 'TEXT') {
          if (!(n as TextNode).characters.toLowerCase().includes(textContains)) return false;
        } else if (textContains) {
          return false;
        }
        if (fillHex && hasFills(n)) {
          const f = (n as any).fills;
          if (f === figma.mixed) return false;
          const has = (f as Paint[]).some(
            (p) => p.type === 'SOLID' && rgbToHex(p.color.r, p.color.g, p.color.b) === fillHex,
          );
          if (!has) return false;
        } else if (fillHex) {
          return false;
        }
        if (fillType) {
          if (!hasFills(n)) return false;
          const f = (n as any).fills;
          if (f === figma.mixed) return false;
          const match = (f as Paint[]).some((p) =>
            fillType === 'GRADIENT' ? p.type.indexOf('GRADIENT_') === 0 : p.type === fillType,
          );
          if (!match) return false;
        }
        if (wantStyle) {
          const styleKeys = ['fillStyleId', 'strokeStyleId', 'textStyleId', 'effectStyleId', 'gridStyleId'];
          const anyStyle = styleKeys.some((k) => {
            const v = (n as any)[k];
            return typeof v === 'string' && v.length > 0;
          });
          if (!anyStyle) return false;
        }
        if (wantBoundVar) {
          const bv = (n as any).boundVariables;
          if (!bv || Object.keys(bv).length === 0) return false;
        }
        return true;
      };
      const maxPages = params.allPages && typeof params.maxPages === 'number' && params.maxPages > 0 ? params.maxPages : 0;
      const startPage = Math.max(0, params.pageCursor ?? 0);
      // maxPages bounds how many pages this call may cover; the rest is reported like a budget stop.
      const covered = maxPages ? roots.slice(0, startPage + maxPages) : roots;
      // Never more than the default: a call that returns early with a cursor beats one that holds Figma's thread.
      const budget = Math.min(SCAN_BUDGET_MS, Math.max(1000, typeof params.timeBudgetMs === 'number' ? params.timeBudgetMs : SCAN_BUDGET_MS));
      let r = await scanRoots(covered, (n) => { if (tryMatch(n)) matches.push(n as SceneNode); }, {
        types, limit: createScanLimit(budget), yieldNow: createYieldClock(), page: startPage, node: params.nodeCursor,
      });
      if (r.done && covered.length < roots.length) r = { ...r, done: false, page: covered.length };
      const report: any = scanReport(roots as any, r);
      if (params.allPages && r.done) report.pages = { total: roots.length, searchedThrough: roots.length, complete: true, remaining: [], remainingCount: 0 };
      const slice = matches.slice(offset, offset + max);
      const wantProps = Array.isArray(params.properties) && params.properties.length;
      const propsSet = wantProps ? new Set<string>(params.properties) : undefined;
      const results: any[] = [];
      for (const n of slice) {
        if (propsSet) {
          const proj = await serializeNode(n, { depth: 0, maxDepth: 0, includeChildren: false, properties: propsSet });
          results.push({ ...proj, parentId: n.parent?.id ?? '' });
        } else {
          results.push({ id: n.id, name: n.name, type: n.type, parentId: n.parent?.id ?? '' });
        }
      }
      return {
        total: matches.length,
        offset,
        ...report,
        results,
      };
    }
    case 'get_audit': {
      const cap = typeof params.maxNodes === 'number' && params.maxNodes > 0 ? params.maxNodes : 50000;
      const roots = await scanRootsFor(params);
      const auditLimit = createScanLimit(Math.min(55000, Math.max(1000, typeof params.timeBudgetMs === 'number' ? params.timeBudgetMs : SCAN_BUDGET_MS)));
      const s: any = {
        scanned: 0,
        truncated: false,
        byType: {},
        fills: { solid: 0, gradient: 0, image: 0, video: 0, other: 0, none: 0 },
        hardcodedColor: 0,
        styledNodes: 0,
        boundVarNodes: 0,
        instances: 0,
        components: 0,
        textNodes: 0,
      };
      const fonts: Record<string, number> = {};
      const styleKeys = ['fillStyleId', 'strokeStyleId', 'textStyleId', 'effectStyleId', 'gridStyleId'];
      // Every Figma property read crosses the plugin sandbox (~20-100us, `fills` and
      // `boundVariables` the dearest), so each is read ONCE per node and the walk is
      // iterative and yields to Figma between slices: the old recursive version read
      // boundVariables and the style ids twice per node and never let go of the main
      // thread (50k nodes ran past the 10s budget with the UI frozen).
      const auditYield = createYieldClock();
      const rootSet = new Set<BaseNode>(roots);
      const stack: BaseNode[] = [];
      // Pages load one at a time, when the walk reaches them.
      let rootIndex = 0;
      scan: while (stack.length || rootIndex < roots.length) {
        if (!stack.length) {
          const next = roots[rootIndex] as any;
          if (next.type === 'PAGE') await next.loadAsync();
          stack.push(next);
          rootIndex++;
        }
        if (s.scanned > 0 && (s.scanned & (SCAN_CHECK_EVERY - 1)) === 0 && auditLimit.over()) {
          const left = roots.slice(Math.max(0, rootIndex - 1));
          s.truncated = true;
          s.unfinished = left.slice(0, 25).map((p: any) => ({ id: p.id, name: p.name }));
          s.hint = 'Time budget reached: the counts are partial. Audit the unfinished pages one at a time (pageId), a frame (scope), or raise timeBudgetMs (max 55000).';
          break;
        }
        const n = stack.pop()!;
        if (!rootSet.has(n)) {
          if (s.scanned >= cap) { s.truncated = true; break scan; }
          s.scanned++;
          const type = n.type;
          s.byType[type] = (s.byType[type] || 0) + 1;
          if (type === 'INSTANCE') s.instances++;
          if (type === 'COMPONENT' || type === 'COMPONENT_SET') s.components++;
          const a = n as any;
          const bv = a.boundVariables;
          let fillStyle: unknown;
          if ('fills' in a) {
            const f = a.fills;
            if (f === figma.mixed) s.fills.other++;
            else if (!f || f.length === 0) s.fills.none++;
            else {
              const kinds = (f as Paint[]).map((p) => p.type);
              if (kinds.some((k) => k === 'IMAGE')) s.fills.image++;
              else if (kinds.some((k) => k === 'VIDEO')) s.fills.video++;
              else if (kinds.some((k) => k.indexOf('GRADIENT_') === 0)) s.fills.gradient++;
              else if (kinds.some((k) => k === 'SOLID')) s.fills.solid++;
              else s.fills.other++;
              if (kinds.some((k) => k === 'SOLID')) {
                fillStyle = a.fillStyleId;
                if (!(typeof fillStyle === 'string' && fillStyle) && !(bv && bv.fills)) s.hardcodedColor++;
              }
            }
          }
          let styled = false;
          for (const k of styleKeys) {
            if (k === 'fillStyleId' && fillStyle !== undefined) { if (typeof fillStyle === 'string' && fillStyle.length > 0) { styled = true; break; } continue; }
            if (!(k in a)) continue;
            const v = a[k];
            if (typeof v === 'string' && v.length > 0) { styled = true; break; }
          }
          if (styled) s.styledNodes++;
          if (bv && Object.keys(bv).length > 0) s.boundVarNodes++;
          if (type === 'TEXT') {
            s.textNodes++;
            const fn = (n as TextNode).fontName;
            if (fn !== figma.mixed) {
              const fam = (fn as FontName).family;
              fonts[fam] = (fonts[fam] || 0) + 1;
            }
          }
        }
        if (hasChildren(n)) {
          const kids = n.children;
          for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
        }
        await auditYield();
      }
      const [ps, ts, es, gs] = await Promise.all([
        figma.getLocalPaintStylesAsync(),
        figma.getLocalTextStylesAsync(),
        figma.getLocalEffectStylesAsync(),
        figma.getLocalGridStylesAsync(),
      ]);
      const cols = await figma.variables.getLocalVariableCollectionsAsync();
      const vars = await figma.variables.getLocalVariablesAsync();
      s.fonts = Object.entries(fonts).map(([family, count]) => ({ family, count })).sort((x, y) => y.count - x.count);
      s.defined = {
        paintStyles: ps.length,
        textStyles: ts.length,
        effectStyles: es.length,
        gridStyles: gs.length,
        variables: vars.length,
        variableCollections: cols.length,
      };
      return s;
    }
    case 'list_pages': {
      return { pages: figma.root.children.map((p) => ({ id: p.id, name: p.name, current: p.id === figma.currentPage.id, isPageDivider: p.isPageDivider === true })) };
    }
    case 'export_node': {
      const node = await getNode(params.nodeId);
      if (!('exportAsync' in node)) {
        throw new Error(`Node ${params.nodeId} does not support export`);
      }
      const fmt = params.format;
      if (fmt === 'JSON') {
        const tree = await serializeNode(node, serializeOptsFrom(params, Number.POSITIVE_INFINITY));
        return { format: 'JSON', data: JSON.stringify(tree) };
      }
      if (fmt === 'CSS') {
        if (!('getCSSAsync' in node)) {
          throw new Error(`Node ${params.nodeId} does not support CSS export`);
        }
        const css = await (node as any).getCSSAsync();
        const text = Object.entries(css)
          .map(([k, v]) => `${k}: ${v};`)
          .join('\n');
        return { format: 'CSS', data: text };
      }

      // Build a Figma ExportSettings from params.
      const constraintType: 'SCALE' | 'WIDTH' | 'HEIGHT' = params.constraint?.type ?? 'SCALE';
      const constraintValue = params.constraint?.value ?? params.scale ?? 2;
      const settingsBase: any = {
        contentsOnly: params.contentsOnly,
        useAbsoluteBounds: params.useAbsoluteBounds,
        suffix: params.suffix,
        colorProfile: params.colorProfile,
      };

      if (fmt === 'SVG' || fmt === 'SVG_STRING') {
        const bytes = await (node as ExportMixin).exportAsync({
          ...settingsBase,
          format: 'SVG',
          svgOutlineText: params.svgOutlineText,
          svgIdAttribute: params.svgIdAttribute,
          svgSimplifyStroke: params.svgSimplifyStroke,
        });
        return { format: 'SVG', data: bytesToString(bytes) };
      }
      if (fmt === 'PNG' || fmt === 'JPG' || fmt === 'PDF') {
        const settings: any = {
          ...settingsBase,
          format: fmt,
          constraint: { type: constraintType, value: constraintValue },
        };
        const skipped = fmt === 'PDF' && node.type === 'SLIDE' && (node as any).isSkippedSlide === true;
        let bytes: Uint8Array;
        try { bytes = await (node as ExportMixin).exportAsync(settings); } catch (e) {
          if (skipped) throw new Error(`Figma does not export a skipped slide as PDF. PNG and SVG work, or set isSkippedSlide to false on ${params.nodeId} first.`);
          throw e;
        }
        return { format: fmt, data: bytesToBase64(bytes) };
      }
      if (fmt === 'MP4' || fmt === 'GIF' || fmt === 'WEBM') {
        // Video export (U131) — only valid on an animated top-level frame.
        // Keep the settings minimal (video schemas reject the raster/svg
        // extras in settingsBase).
        const settings: any = {
          format: fmt,
          constraint: { type: constraintType, value: constraintValue },
        };
        if (typeof params.fps === 'number') settings.fps = params.fps;
        if (typeof params.quality === 'number') settings.quality = params.quality; // MP4/WEBM
        if (typeof params.loopCount === 'number') settings.loopCount = params.loopCount; // GIF
        const bytes = await (node as ExportMixin).exportAsync(settings);
        return { format: fmt, data: bytesToBase64(bytes) };
      }
      throw new Error(`Unsupported export format: ${fmt}`);
    }
    case 'set_node_property': {
      const node = await getNode(params.nodeId);
      await applyProperty(node as SceneNode, params.property, params.value);
      return { success: true };
    }
    case 'create_node': {
      const node = await createByType(params);
      return { id: node.id, name: node.name };
    }
    case 'create_tree': {
      let created = 0;
      const CAP = 2000;
      const run: TreeRun = { made: [] };
      const build = async (spec: any, parent: BaseNode & ChildrenMixin, index?: number): Promise<any> => {
        if (++created > CAP) throw new Error(`create_tree exceeded ${CAP} nodes`);
        // Placed in its real parent before its props are set: FILL, HUG and ABSOLUTE are errors in Figma
        // on a layer that is not inside an auto-layout frame yet.
        const node = await createByType(spec, { parent, index, run });
        const out: any = { id: node.id, name: node.name };
        if (Array.isArray(spec.children) && spec.children.length) {
          if (!hasChildren(node)) throw new Error(`${spec.type} cannot contain children`);
          out.children = [];
          for (const c of spec.children) out.children.push(await build(c, node as any));
        }
        return out;
      };
      let parent: BaseNode & ChildrenMixin = figma.currentPage;
      if (params.parentId) {
        const p = await getNode(params.parentId);
        if (!hasChildren(p)) throw new Error(`Parent ${params.parentId} cannot contain children`);
        parent = p as any;
      }
      const restoreParent = emptyParentSize(parent);
      try {
        const out = await build(params.spec, parent, params.index);
        if (run.select) selectNode(run.select);
        return out;
      } catch (e) {
        const left = removeMade(run.made);
        restoreParent();
        throw new Error(`${String((e as any)?.message ?? e).replace(/\.$/, '')}${left}`);
      }
    }
    case 'replace_text': {
      const find = String(params.find);
      const repl = String(params.replace);
      const useRegex = Boolean(params.regex);
      const budget = typeof params.budget === 'number' && params.budget > 0 ? params.budget : 10000;
      const chunk = typeof params.chunk === 'number' && params.chunk > 0 ? params.chunk : 100;
      // findNodes doesn't know `allPages` — walk pages ourselves (typed
      // findAllWithCriteria per page, same cheap-stub approach search_nodes
      // uses) rather than paying loadAllPagesAsync up front on a big file.
      let matched = 0, changed = 0, truncated = false;
      const edit = async (nodes: SceneNode[]) => {
        const room = Math.max(0, budget - matched);
        matched += nodes.length;
        if (matched > budget) truncated = true;
        await forEachNode(nodes.slice(0, room), async (n) => {
          const t = n as TextNode;
          const next = useRegex
            ? t.characters.replace(new RegExp(find, 'g'), repl)
            : t.characters.split(find).join(repl);
          if (next === t.characters) return;
          const fonts = t.getRangeAllFontNames(0, t.characters.length);
          await withFonts(fonts, () => { t.characters = next; });
          changed++;
        }, { chunk });
      };
      if (params.allPages && !params.scope) {
        // Page by page. It stops only BETWEEN pages, so a resumed call never edits a page twice.
        const pages = figma.root.children;
        const limit = createScanLimit();
        let pi = Math.max(0, params.pageCursor ?? 0);
        for (; pi < pages.length; pi++) {
          await pages[pi].loadAsync();
          await edit(pages[pi].findAllWithCriteria({ types: ['TEXT'] }) as SceneNode[]);
          if (limit.over() && pi + 1 < pages.length) { pi++; break; }
        }
        return { matched, changed, truncated, ...(pi < pages.length ? scanReport(pages as any, { done: false, page: pi, node: 0, scanned: matched }) : {}) };
      }
      if (params.pageId && !params.scope) {
        const p = await getNode(params.pageId);
        if (p.type !== 'PAGE') throw new Error(`Not a page: ${params.pageId}`);
      }
      await edit(await findNodes({ types: ['TEXT'], scope: params.scope, page: params.pageId }));
      return { matched, changed, truncated };
    }
    case 'delete_node': {
      const n = await getNode(params.nodeId);
      n.remove();
      return { success: true };
    }
    case 'set_variable_value': {
      const v = await figma.variables.getVariableByIdAsync(params.variableId);
      if (!v) throw new Error(`Variable not found: ${params.variableId}`);
      const value = coerceVarValue(v.resolvedType, params.value);
      v.setValueForMode(params.modeId, value);
      return { success: true };
    }
    case 'set_style': {
      return await upsertStyle(params);
    }

    // ---------- selection / viewport ----------
    case 'set_selection': {
      const ids: string[] = asIds(params.nodeIds);
      const nodes: SceneNode[] = [];
      for (const id of ids) {
        const n = await getNode(id);
        if ('parent' in n) nodes.push(n as SceneNode);
      }
      // Switch the current page if all targets live on a different one, unless
      // the caller asked to keep the page (keepPage:true): then refuse, naming
      // the page, instead of moving the user's view.
      if (nodes.length) {
        if (params.keepPage) assertOnCurrentPage(nodes, 'set_selection');
        const page = pageOf(nodes[0]);
        if (page && page !== figma.currentPage) await figma.setCurrentPageAsync(page);
      }
      figma.currentPage.selection = nodes;
      if (params.scrollTo) figma.viewport.scrollAndZoomIntoView(nodes);
      return { selected: nodes.map((n) => n.id) };
    }
    case 'scroll_to': {
      const ids: string[] = asIds(params.nodeIds).length ? asIds(params.nodeIds) : params.nodeId ? [params.nodeId] : [];
      const nodes: SceneNode[] = [];
      for (const id of ids) {
        const n = await getNode(id);
        if ('parent' in n) nodes.push(n as SceneNode);
      }
      if (nodes.length) {
        if (params.keepPage) assertOnCurrentPage(nodes, 'scroll_to');
        const page = pageOf(nodes[0]);
        if (page && page !== figma.currentPage) await figma.setCurrentPageAsync(page);
        figma.viewport.scrollAndZoomIntoView(nodes);
      }
      return { focused: nodes.map((n) => n.id) };
    }

    // ---------- tree ops ----------
    case 'clone_node': {
      const src = await getNode(params.nodeId);
      if (!('clone' in src)) throw new Error(`Node ${params.nodeId} cannot be cloned`);
      const copy = (src as any).clone() as SceneNode;
      let parent: BaseNode & ChildrenMixin = (src.parent as any) ?? figma.currentPage;
      if (params.parentId) {
        const p = await getNode(params.parentId);
        if (!hasChildren(p)) throw new Error(`Parent ${params.parentId} cannot contain children`);
        parent = p;
      }
      if (typeof params.index === 'number') parent.insertChild(params.index, copy);
      else parent.appendChild(copy);
      if (typeof params.x === 'number') copy.x = params.x;
      if (typeof params.y === 'number') copy.y = params.y;
      if (params.name) copy.name = params.name;
      return { id: copy.id, name: copy.name };
    }
    case 'move_node': {
      const src = await getNode(params.nodeId);
      if (!('parent' in src)) throw new Error(`Node ${params.nodeId} cannot move`);
      const target = await getNode(params.parentId);
      if (!hasChildren(target)) throw new Error(`Parent ${params.parentId} cannot contain children`);
      // GridLayoutMixin.appendChildAt: place the node in a specific (row, column) cell of a GRID
      // auto-layout parent (0-based). row/column must both be given, and index is then ignored.
      if (params.row !== undefined || params.column !== undefined) {
        const r = Number(params.row), c = Number(params.column);
        if (params.row === undefined || params.column === undefined || !Number.isInteger(r) || !Number.isInteger(c) || r < 0 || c < 0) {
          throw new Error('move_node: row and column must both be given as non-negative integers');
        }
        if (typeof (target as any).appendChildAt !== 'function') {
          throw new Error(`move_node row/column requires a parent frame with layoutMode 'GRID', got ${target.type}`);
        }
        (target as any).appendChildAt(src as SceneNode, r, c);
        return { id: src.id, parentId: target.id, row: r, column: c };
      }
      if (typeof params.index === 'number') target.insertChild(params.index, src as SceneNode);
      else target.appendChild(src as SceneNode);
      return { id: src.id, parentId: target.id };
    }
    case 'group_nodes': {
      const ids: string[] = asIds(params.nodeIds);
      if (!ids.length) throw new Error('group_nodes: nodeIds required');
      const nodes: SceneNode[] = [];
      for (const id of ids) {
        const n = await getNode(id);
        if ('parent' in n) nodes.push(n as SceneNode);
      }
      const parent = params.parentId
        ? (await getNode(params.parentId)) as BaseNode & ChildrenMixin
        : (nodes[0].parent as BaseNode & ChildrenMixin) ?? figma.currentPage;
      if (params.asFrame) {
        const frame = figma.createFrame();
        parent.appendChild(frame);
        const xs = nodes.map((n) => n.x);
        const ys = nodes.map((n) => n.y);
        const minX = Math.min(...xs), minY = Math.min(...ys);
        const maxX = Math.max(...nodes.map((n, i) => xs[i] + n.width));
        const maxY = Math.max(...nodes.map((n, i) => ys[i] + n.height));
        frame.x = minX; frame.y = minY;
        frame.resize(Math.max(1, maxX - minX), Math.max(1, maxY - minY));
        for (const n of nodes) {
          const px = n.x - minX, py = n.y - minY;
          frame.appendChild(n);
          n.x = px; n.y = py;
        }
        if (params.name) frame.name = params.name;
        return { id: frame.id, name: frame.name, type: 'FRAME' };
      }
      const group = figma.group(nodes, parent);
      if (params.name) group.name = params.name;
      return { id: group.id, name: group.name, type: 'GROUP' };
    }
    case 'ungroup_node': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'GROUP' && n.type !== 'FRAME') {
        throw new Error(`ungroup_node: only GROUP or FRAME, got ${n.type}`);
      }
      const released = figma.ungroup(n as GroupNode | FrameNode);
      return { released: released.map((c) => c.id) };
    }

    // ---------- pages ----------
    case 'create_page': {
      needs('createPage', 'pages');
      const page = figma.createPage();
      if (params.name) page.name = params.name;
      if (params.makeCurrent) await figma.setCurrentPageAsync(page);
      return { id: page.id, name: page.name };
    }
    case 'set_current_page': {
      const n = await getNode(params.pageId);
      if (n.type !== 'PAGE') throw new Error(`Not a page: ${params.pageId}`);
      await figma.setCurrentPageAsync(n as PageNode);
      return { id: n.id, name: n.name };
    }
    case 'delete_page': {
      const n = await getNode(params.pageId);
      if (n.type !== 'PAGE') throw new Error(`Not a page: ${params.pageId}`);
      n.remove();
      return { success: true };
    }

    // ---------- plugin data ----------
    case 'get_plugin_data': {
      const n = await getNode(params.nodeId);
      if (params.key) return { key: params.key, value: n.getPluginData(params.key) };
      const keys = n.getPluginDataKeys();
      const data: Record<string, string> = {};
      for (const k of keys) data[k] = n.getPluginData(k);
      return { keys, data };
    }
    case 'set_plugin_data': {
      const n = await getNode(params.nodeId);
      n.setPluginData(params.key, params.value === null ? '' : String(params.value));
      return { success: true };
    }

    // ---------- components ----------
    case 'detach_instance': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'INSTANCE') throw new Error(`Not an INSTANCE: ${params.nodeId}`);
      const detached = (n as InstanceNode).detachInstance();
      return { id: detached.id, type: detached.type };
    }
    case 'swap_instance': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'INSTANCE') throw new Error(`Not an INSTANCE: ${params.nodeId}`);
      const target = await getNode(params.componentId);
      if (target.type !== 'COMPONENT') throw new Error(`Swap target not a COMPONENT: ${params.componentId}`);
      (n as InstanceNode).swapComponent(target as ComponentNode);
      return { success: true };
    }
    case 'create_component_from_node': {
      needs('createComponentFromNode', 'components');
      const n = await getNode(params.nodeId);
      if (!('parent' in n)) throw new Error(`Node ${params.nodeId} cannot become a component`);
      const c = figma.createComponentFromNode(n as SceneNode);
      if (params.name) c.name = params.name;
      if (typeof params.description === 'string') c.description = params.description;
      return { id: c.id, name: c.name, key: c.key };
    }

    // ---------- style + variable bindings ----------
    case 'apply_style': {
      const node = await getNode(params.nodeId);
      const sn = node as any;
      const kind = String(params.kind ?? 'fill').toLowerCase();
      const sid = params.styleId ?? '';
      switch (kind) {
        case 'fill':
          if (!('fillStyleId' in sn)) throw new Error(`No fillStyleId on ${node.type}`);
          if ('setFillStyleIdAsync' in sn) await sn.setFillStyleIdAsync(sid);
          else sn.fillStyleId = sid;
          return { success: true };
        case 'stroke':
          if (!('strokeStyleId' in sn)) throw new Error(`No strokeStyleId on ${node.type}`);
          if ('setStrokeStyleIdAsync' in sn) await sn.setStrokeStyleIdAsync(sid);
          else sn.strokeStyleId = sid;
          return { success: true };
        case 'effect':
          if (!('effectStyleId' in sn)) throw new Error(`No effectStyleId on ${node.type}`);
          if ('setEffectStyleIdAsync' in sn) await sn.setEffectStyleIdAsync(sid);
          else sn.effectStyleId = sid;
          return { success: true };
        case 'grid':
          if (!('gridStyleId' in sn)) throw new Error(`No gridStyleId on ${node.type}`);
          if ('setGridStyleIdAsync' in sn) await sn.setGridStyleIdAsync(sid);
          else sn.gridStyleId = sid;
          return { success: true };
        case 'text':
          if (node.type !== 'TEXT') throw new Error(`Text style requires TEXT node`);
          if ('setTextStyleIdAsync' in sn) await sn.setTextStyleIdAsync(sid);
          else (node as TextNode).textStyleId = sid;
          return { success: true };
        default:
          throw new Error(`Unknown style kind: ${kind}`);
      }
    }
    case 'bind_property_to_variable': {
      const node = await getNode(params.nodeId);
      const v = await bindVariableOrNull(params);
      const field = String(params.field);
      const sn = node as any;
      if (typeof sn.setBoundVariable === 'function') {
        sn.setBoundVariable(field, v);
        return { success: true, unbound: v === null };
      }
      throw new Error(`Node ${node.type} does not support setBoundVariable`);
    }

    // ---------- assets ----------
    case 'upload_image': {
      const b64 = String(params.base64 ?? '');
      const bytes = base64ToBytes(b64);
      const image = figma.createImage(bytes);
      return { imageHash: image.hash, bytesLength: bytes.length };
    }

    // ---------- variables: create / delete / modes / meta ----------
    case 'create_variable_collection': {
      const c = figma.variables.createVariableCollection(String(params.name));
      return {
        id: c.id,
        name: c.name,
        defaultModeId: c.defaultModeId,
        modes: c.modes.map((m) => ({ modeId: m.modeId, name: m.name })),
      };
    }
    case 'delete_variable_collection': {
      const c = await figma.variables.getVariableCollectionByIdAsync(params.collectionId);
      if (!c) throw new Error(`Collection not found: ${params.collectionId}`);
      c.remove();
      return { success: true };
    }
    case 'create_variable': {
      const c = await figma.variables.getVariableCollectionByIdAsync(params.collectionId);
      if (!c) throw new Error(`Collection not found: ${params.collectionId}`);
      const type = params.resolvedType as VariableResolvedDataType;
      const v = figma.variables.createVariable(String(params.name), c, type);
      // Any failure after creation (bad value, invalid scope, …) removes the
      // half-built variable so a rejected call leaves nothing behind.
      try {
        // Optional initial values per mode. Caller-controlled mode → value map.
        const valsByMode = coerce<Record<string, unknown> | undefined>(params.valuesByMode);
        if (valsByMode && typeof valsByMode === 'object') {
          for (const [modeId, raw] of Object.entries(valsByMode)) {
            v.setValueForMode(modeId, coerceVarValue(type, raw));
          }
        } else if (params.value !== undefined) {
          v.setValueForMode(c.defaultModeId, coerceVarValue(type, params.value));
        }
        if (typeof params.description === 'string') v.description = params.description;
        const scopes = coerce<unknown>(params.scopes);
        if (Array.isArray(scopes)) v.scopes = scopes as VariableScope[];
        const codeSyntax = coerce<Record<string, unknown> | undefined>(params.codeSyntax);
        if (codeSyntax && typeof codeSyntax === 'object') {
          for (const [platform, code] of Object.entries(codeSyntax)) {
            v.setVariableCodeSyntax(platform as CodeSyntaxPlatform, String(code));
          }
        }
        if (typeof params.hiddenFromPublishing === 'boolean') v.hiddenFromPublishing = params.hiddenFromPublishing;
        return { id: v.id, name: v.name, resolvedType: v.resolvedType };
      } catch (err) {
        try { v.remove(); } catch { /* already gone */ }
        throw err;
      }
    }
    case 'delete_variable': {
      const v = await figma.variables.getVariableByIdAsync(params.variableId);
      if (!v) throw new Error(`Variable not found: ${params.variableId}`);
      v.remove();
      return { success: true };
    }
    case 'add_variable_mode': {
      const c = await figma.variables.getVariableCollectionByIdAsync(params.collectionId);
      if (!c) throw new Error(`Collection not found: ${params.collectionId}`);
      const modeId = c.addMode(String(params.name));
      return { modeId, name: params.name };
    }
    case 'remove_variable_mode': {
      const c = await figma.variables.getVariableCollectionByIdAsync(params.collectionId);
      if (!c) throw new Error(`Collection not found: ${params.collectionId}`);
      c.removeMode(String(params.modeId));
      return { success: true };
    }
    case 'rename_variable_mode': {
      const c = await figma.variables.getVariableCollectionByIdAsync(params.collectionId);
      if (!c) throw new Error(`Collection not found: ${params.collectionId}`);
      c.renameMode(String(params.modeId), String(params.name));
      return { success: true };
    }
    case 'set_variable_meta': {
      const v = await figma.variables.getVariableByIdAsync(params.variableId);
      if (!v) throw new Error(`Variable not found: ${params.variableId}`);
      if (typeof params.name === 'string') v.name = params.name;
      if (typeof params.description === 'string') v.description = params.description;
      const scopes = coerce<unknown>(params.scopes);
      if (Array.isArray(scopes)) v.scopes = scopes as VariableScope[];
      const codeSyntax = coerce<Record<string, unknown> | undefined>(params.codeSyntax);
      if (codeSyntax && typeof codeSyntax === 'object') {
        for (const [platform, code] of Object.entries(codeSyntax)) {
          // null removes that platform's definition (Variable.removeVariableCodeSyntax).
          if (code === null) v.removeVariableCodeSyntax(platform as CodeSyntaxPlatform);
          else v.setVariableCodeSyntax(platform as CodeSyntaxPlatform, String(code));
        }
      }
      if (typeof params.hiddenFromPublishing === 'boolean') v.hiddenFromPublishing = params.hiddenFromPublishing;
      return { success: true };
    }

    // ---------- tier 1: flatten/boolean/svg/notify/fonts/reactions/text ----------
    case 'flatten_nodes': {
      const ids: string[] = asIds(params.nodeIds);
      if (!ids.length) throw new Error('flatten_nodes: nodeIds required');
      const nodes: SceneNode[] = [];
      for (const id of ids) {
        const n = await getNode(id);
        if ('parent' in n) nodes.push(n as SceneNode);
      }
      const parent = params.parentId
        ? (await getNode(params.parentId)) as BaseNode & ChildrenMixin
        : (nodes[0].parent as BaseNode & ChildrenMixin) ?? figma.currentPage;
      const flat = typeof params.index === 'number'
        ? figma.flatten(nodes, parent, params.index)
        : figma.flatten(nodes, parent);
      return { id: flat.id, name: flat.name, type: flat.type };
    }
    case 'boolean_operation': {
      const ids: string[] = asIds(params.nodeIds);
      if (ids.length < 2) throw new Error('boolean_operation: need ≥2 nodes');
      const op = String(params.operation ?? params.type ?? '').toUpperCase();
      const nodes: SceneNode[] = [];
      for (const id of ids) {
        const n = await getNode(id);
        if ('parent' in n) nodes.push(n as SceneNode);
      }
      const parent = params.parentId
        ? (await getNode(params.parentId)) as BaseNode & ChildrenMixin
        : (nodes[0].parent as BaseNode & ChildrenMixin) ?? figma.currentPage;
      let out: BooleanOperationNode;
      if (op === 'UNION') out = figma.union(nodes, parent);
      else if (op === 'SUBTRACT') out = figma.subtract(nodes, parent);
      else if (op === 'INTERSECT') out = figma.intersect(nodes, parent);
      else if (op === 'EXCLUDE') out = figma.exclude(nodes, parent);
      else throw new Error(`Unknown boolean operation: ${op}`);
      if (params.name) out.name = params.name;
      return { id: out.id, name: out.name, type: out.type };
    }
    case 'create_node_from_svg': {
      const svg = String(params.svg ?? '');
      if (!svg) throw new Error('create_node_from_svg: svg required');
      const node = figma.createNodeFromSvg(svg);
      let parent: BaseNode & ChildrenMixin = figma.currentPage;
      if (params.parentId) {
        const p = await getNode(params.parentId);
        if (!hasChildren(p)) throw new Error(`Parent ${params.parentId} cannot contain children`);
        parent = p;
      }
      parent.appendChild(node);
      if (params.name) node.name = params.name;
      if (typeof params.x === 'number') node.x = params.x;
      if (typeof params.y === 'number') node.y = params.y;
      return { id: node.id, name: node.name, type: node.type };
    }
    // Many SVGs in one undo step (upload_image_from_path). One that Figma cannot read does not stop the others.
    case 'create_svg_layers': {
      const items = params.items as Array<{ svg: string; name: string }>;
      const parent = params.parentId ? await getNode(params.parentId) : figma.currentPage;
      if (!hasChildren(parent)) throw new Error(`Parent ${params.parentId} cannot contain children`);
      let x = typeof params.x === 'number' ? params.x : 0;
      const y = typeof params.y === 'number' ? params.y : 0;
      const pause = createYieldClock(200), started = Date.now(), layers: unknown[] = [];
      for (const { svg, name } of items) {
        await pause();
        if (Date.now() - started > 45_000) { layers.push({ notStarted: true }); continue; }
        let node: FrameNode | undefined;
        try {
          node = figma.createNodeFromSvg(svg);
          parent.appendChild(node);
          node.name = name; node.x = x; node.y = y;
          x += node.width + 40;
          layers.push({ nodeId: node.id, width: node.width, height: node.height });
        } catch (e) {
          if (node && !node.removed) node.remove();
          layers.push({ error: String((e as Error)?.message ?? e) });
        }
      }
      return { layers };
    }
    case 'notify': {
      const message = String(params.message ?? '');
      const opts: NotificationOptions = {};
      if (typeof params.timeout === 'number') opts.timeout = params.timeout;
      if (params.error) opts.error = true;
      figma.notify(message, opts);
      return { success: true };
    }
    // A toast the bridge can follow: optional action button, and its end (timeout, closed by hand, button) comes back
    // as a 'toast_end' event. The bridge shows one per file and replaces it by cancel + show (update-restart.ts).
    case 'toast': {
      const toastId = String(params.toastId ?? '');
      if (!toastId) throw new Error('toast needs a toastId');
      const prev = grip_toasts.get(toastId);
      if (prev) { grip_toasts.delete(toastId); try { prev.cancel(); } catch { /* already gone */ } }
      const opts: NotificationOptions = { timeout: params.persistent === true ? Infinity : typeof params.timeout === 'number' ? params.timeout : 8000 };
      if (typeof params.button === 'string' && params.button) opts.button = { text: params.button, action: () => true };
      opts.onDequeue = (reason: string) => {
        if (!grip_toasts.delete(toastId)) return;   // cancelled by us: the bridge already forgot it
        // Closing the plugin dismisses its notifications too, and by then there is no UI to post to.
        try { figma.ui.postMessage({ kind: 'event', event: 'toast_end', data: { toastId, reason } }); } catch { /* the window is gone */ }
      };
      grip_toasts.set(toastId, figma.notify(String(params.message ?? ''), opts));
      return { success: true };
    }
    case 'toast_cancel': {
      const h = grip_toasts.get(String(params.toastId ?? ''));
      if (h) { grip_toasts.delete(String(params.toastId)); try { h.cancel(); } catch { /* already gone */ } }
      return { success: true };
    }
    case 'list_fonts': {
      const fonts = await figma.listAvailableFontsAsync();
      // axesFor: variable-font axis discovery for ONE family (exact match,
      // case-insensitive against the available fonts). Returns an object, not
      // the usual [{family,style}] list.
      if (params.axesFor !== undefined && params.axesFor !== null && params.axesFor !== '') {
        const want = String(params.axesFor);
        const match = fonts.find((f) => f.fontName.family.toLowerCase() === want.toLowerCase());
        const family = match ? match.fontName.family : want;
        const styles = fonts.filter((f) => f.fontName.family === family).map((f) => f.fontName.style);
        if (typeof (figma as any).getFontFamilyVariationAxes !== 'function') {
          return { family, available: false, axes: null, variable: null, styles, error: 'getFontFamilyVariationAxes is not available in this Figma version (variable-font API, update 138)' };
        }
        if (!match) {
          return { family, available: false, axes: null, variable: null, styles, error: `Family not available in this editor: ${want} (use list_fonts {family} to search)` };
        }
        let axes: string[] | null;
        try {
          axes = (figma as any).getFontFamilyVariationAxes(family) as string[] | null;
        } catch (e: any) {
          return { family, available: false, axes: null, variable: null, styles, error: String(e?.message ?? e) };
        }
        return { family, available: true, variable: axes !== null, axes, styles };
      }
      const filterFamily = params.family ? String(params.family).toLowerCase() : null;
      const filtered = filterFamily
        ? fonts.filter((f) => f.fontName.family.toLowerCase().includes(filterFamily))
        : fonts;
      return filtered.map((f) => ({ family: f.fontName.family, style: f.fontName.style }));
    }
    case 'load_font': {
      const family = String(params.family);
      const vs = coerce<any>(params.variationSettings);
      const hasStyle = params.style !== undefined && params.style !== null && params.style !== '';
      if (hasStyle) {
        // variationSettings is ignored by loadFontAsync (affects rendering, not loading).
        const fn: FontName = { family, style: String(params.style) };
        await loadFont(fn, true);
        return { success: true, family: fn.family, style: fn.style };
      }
      // No style: load EVERY style of the family (FontNameInput, update 138).
      // Older clients reject a style-less input -> fall back to the legacy
      // "Regular" default so existing callers keep working.
      try {
        await loadFont({ family }, true);
        return { success: true, family, style: null, allStyles: true, ...(vs ? { variationSettings: vs } : {}) };
      } catch (e) {
        const fn: FontName = { family, style: 'Regular' };
        await loadFont(fn, true);
        return { success: true, family: fn.family, style: fn.style, allStyles: false };
      }
    }
    case 'set_reactions': {
      const node = await getNode(params.nodeId);
      if (!('reactions' in node)) throw new Error(`Node ${node.type} has no reactions`);
      const reactions = coerce<Reaction[]>(params.reactions ?? []);
      const sn = node as any;
      if (typeof sn.setReactionsAsync === 'function') {
        await sn.setReactionsAsync(reactions);
      } else {
        sn.reactions = reactions;
      }
      return { success: true, count: reactions.length };
    }
    case 'get_styled_text_segments': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'TEXT') throw new Error(`Not a TEXT node: ${params.nodeId}`);
      const fields = (params.fields ?? [
        'fontName', 'fontStyle', 'fontSize', 'textCase', 'textDecoration',
        'fills', 'lineHeight', 'letterSpacing', 'hyperlink', 'listOptions',
        'paragraphSpacing', 'paragraphIndent', 'openTypeFeatures',
      ]) as Parameters<TextNode['getStyledTextSegments']>[0];
      const start = typeof params.start === 'number' ? params.start : undefined;
      const end = typeof params.end === 'number' ? params.end : undefined;
      const segs = (start !== undefined && end !== undefined)
        ? (n as TextNode).getStyledTextSegments(fields, start, end)
        : (n as TextNode).getStyledTextSegments(fields);
      // Hex-encode fills inside segments for symmetry with serializeNode.
      return segs.map((s: any) => {
        const out: any = { ...s };
        if (Array.isArray(s.fills)) out.fills = s.fills.map(serializePaint);
        // textDecorationColor carries a raw SolidPaint ({value:{color:{r,g,b}}}); hex-encode it.
        if (s.textDecorationColor && typeof s.textDecorationColor === 'object') out.textDecorationColor = serializeTextDecorationColor(s.textDecorationColor);
        return out;
      });
    }

    // ---------- tier 2: section / dev resources / library / viewport / version / annotations ----------
    case 'create_section': {
      const sec = figma.createSection();
      let parent: BaseNode & ChildrenMixin = figma.currentPage;
      if (params.parentId) {
        const p = await getNode(params.parentId);
        if (!hasChildren(p)) throw new Error(`Parent ${params.parentId} cannot contain children`);
        parent = p;
      }
      parent.appendChild(sec);
      if (params.name) sec.name = params.name;
      if (typeof params.x === 'number') sec.x = params.x;
      if (typeof params.y === 'number') sec.y = params.y;
      if (typeof params.width === 'number' && typeof params.height === 'number') {
        sec.resizeWithoutConstraints(params.width, params.height);
      }
      return { id: sec.id, name: sec.name, type: sec.type };
    }
    case 'add_dev_resource': {
      const node = await getNode(params.nodeId);
      const sn = node as any;
      if (typeof sn.addDevResourceAsync !== 'function') {
        throw new Error(`Node ${node.type} does not support dev resources`);
      }
      await sn.addDevResourceAsync(String(params.url), String(params.name ?? params.url));
      return { success: true };
    }
    case 'delete_dev_resource': {
      const node = await getNode(params.nodeId);
      const sn = node as any;
      if (typeof sn.deleteDevResourceAsync !== 'function') {
        throw new Error(`Node ${node.type} does not support dev resources`);
      }
      await sn.deleteDevResourceAsync(String(params.url));
      return { success: true };
    }
    case 'get_dev_resources': {
      const node = await getNode(params.nodeId);
      const sn = node as any;
      const list = sn.devResources ?? [];
      return { resources: list };
    }
    case 'import_component_by_key': {
      const c = await importByKey('component', String(params.key), () => figma.importComponentByKeyAsync(String(params.key)));
      return { id: c.id, name: c.name, key: c.key };
    }
    case 'import_style_by_key': {
      const s = await importByKey('style', String(params.key), () => figma.importStyleByKeyAsync(String(params.key)));
      return { id: s.id, name: s.name, type: s.type, key: s.key };
    }
    case 'import_variable_by_key': {
      const v = await importByKey('variable', String(params.key), () => figma.variables.importVariableByKeyAsync(String(params.key)));
      return { id: v.id, name: v.name, resolvedType: v.resolvedType, key: v.key };
    }
    case 'create_image_from_url': {
      assertWebUrl(params.url, 'create_image_from_url');
      const img = await figma.createImageAsync(String(params.url));
      return { imageHash: img.hash };
    }
    case 'set_viewport': {
      if (params.center) {
        figma.viewport.center = { x: Number(params.center.x), y: Number(params.center.y) };
      }
      if (typeof params.zoom === 'number') figma.viewport.zoom = params.zoom;
      return {
        center: figma.viewport.center,
        zoom: figma.viewport.zoom,
        bounds: figma.viewport.bounds,
      };
    }
    case 'commit_undo': {
      figma.commitUndo();
      return { success: true };
    }
    case 'save_version': {
      const id = await figma.saveVersionHistoryAsync(
        String(params.title ?? ''),
        params.description ? String(params.description) : undefined,
      );
      return { id };
    }
    case 'set_annotation': {
      const node = await getNode(params.nodeId);
      const sn = node as any;
      if (!('annotations' in sn)) throw new Error(`Node ${node.type} cannot be annotated`);
      const list = coerce<unknown>(params.annotations);
      const props = coerce<unknown>(params.properties);
      const ann: Annotation[] = Array.isArray(list)
        ? (list as Annotation[])
        : [{ label: String(params.label ?? ''), properties: props as any }];
      sn.annotations = ann;
      return { success: true, count: ann.length };
    }
    case 'get_annotations': {
      const node = await getNode(params.nodeId);
      const sn = node as any;
      return { annotations: sn.annotations ?? [] };
    }

    // ---------- tier 3: figjam / vector / shared data / palette / thumbnail ----------
    case 'create_sticky': {
      const MAX_STICKY_BATCH = 200;
      let parent: BaseNode & ChildrenMixin = figma.currentPage;
      if (params.parentId) {
        const p = await getNode(params.parentId);
        if (!hasChildren(p)) throw new Error(`Parent ${params.parentId} cannot contain children`);
        parent = p;
      }
      const batch = Array.isArray(params.items);
      if (params.items !== undefined && !batch) throw new Error('create_sticky: items must be an array');
      if (batch) {
        if (params.items.length < 1) throw new Error('create_sticky: items is empty');
        if (params.items.length > MAX_STICKY_BATCH) {
          throw new Error(`too_many_items: create_sticky takes at most ${MAX_STICKY_BATCH} items per call, got ${params.items.length}. Split into several calls.`);
        }
        if (params.text !== undefined) throw new Error('create_sticky: top-level text cannot be combined with items; put text on each item');
      }
      const specs: any[] = batch ? params.items : [params];
      // Per-item value, falling back to the top-level default (for a single sticky spec === params).
      const pick = (spec: any, key: string) => (spec[key] !== undefined ? spec[key] : params[key]);
      // Validate every colour before creating anything, so a bad item fails the batch up front.
      for (const spec of specs) {
        const c = pick(spec, 'color');
        if (c !== undefined) hexToRgb(String(c));
      }
      const made: StickyNode[] = [];
      try {
        for (const spec of specs) {
          const s = figma.createSticky();
          made.push(s);
          parent.appendChild(s);
          if (spec.text) {
            await withFonts([s.text.fontName as FontName], () => { s.text.characters = String(spec.text); });
          }
          const author = pick(spec, 'author');
          if (author) s.authorName = String(author);
          const authorVisible = pick(spec, 'authorVisible');
          if (typeof authorVisible === 'boolean') s.authorVisible = authorVisible;
          const wide = pick(spec, 'isWideWidth');
          if (typeof wide === 'boolean') s.isWideWidth = wide;
          const color = pick(spec, 'color');
          if (color !== undefined) s.fills = [{ type: 'SOLID', color: hexToRgb(String(color)) }];
        }
        if (!batch) {
          const s = made[0];
          if (typeof params.x === 'number') s.x = params.x;
          if (typeof params.y === 'number') s.y = params.y;
          return { id: s.id, type: s.type };
        }
        // Batch placement: an item with both x and y goes exactly there; the rest fill a grid.
        const gap = typeof params.gap === 'number' ? params.gap : 24;
        const loose: StickyNode[] = [];
        specs.forEach((spec, idx) => {
          const s = made[idx];
          if (typeof spec.x === 'number' && typeof spec.y === 'number') {
            s.x = spec.x;
            s.y = spec.y;
          } else {
            loose.push(s);
          }
        });
        if (loose.length) {
          const originX = typeof params.x === 'number' ? params.x : loose[0].x;
          const originY = typeof params.y === 'number' ? params.y : loose[0].y;
          const cols = typeof params.columns === 'number' ? params.columns : Math.min(loose.length, 5);
          const cellW = Math.max(...loose.map((s) => s.width)) + gap;
          const cellH = Math.max(...loose.map((s) => s.height)) + gap;
          loose.forEach((s, n) => {
            s.x = originX + (n % cols) * cellW;
            s.y = originY + Math.floor(n / cols) * cellH;
          });
        }
        return { ids: made.map((s) => s.id), count: made.length };
      } catch (err) {
        // All-or-nothing: drop what this call already made.
        for (const s of made) {
          try { s.remove(); } catch (_) { /* already gone */ }
        }
        throw err;
      }
    }
    case 'create_connector': {
      const c = figma.createConnector();
      if (params.parentId) {
        const p = await getNode(params.parentId);
        if (hasChildren(p)) p.appendChild(c);
      }
      if (params.startNodeId) {
        const s = await getNode(params.startNodeId);
        c.connectorStart = { endpointNodeId: s.id, magnet: params.startMagnet ?? 'AUTO' };
      }
      if (params.endNodeId) {
        const e = await getNode(params.endNodeId);
        c.connectorEnd = { endpointNodeId: e.id, magnet: params.endMagnet ?? 'AUTO' };
      }
      if (params.lineType) (c as any).connectorLineType = params.lineType;
      if (params.startStrokeCap) c.connectorStartStrokeCap = params.startStrokeCap as ConnectorStrokeCap;
      if (params.endStrokeCap) c.connectorEndStrokeCap = params.endStrokeCap as ConnectorStrokeCap;
      if (params.text) {
        await withFonts([c.text.fontName as FontName], () => { c.text.characters = String(params.text); });
      }
      return { id: c.id, type: c.type };
    }
    case 'create_shape_with_text': {
      const s = figma.createShapeWithText();
      let parent: BaseNode & ChildrenMixin = figma.currentPage;
      if (params.parentId) {
        const p = await getNode(params.parentId);
        if (!hasChildren(p)) throw new Error(`Parent ${params.parentId} cannot contain children`);
        parent = p;
      }
      parent.appendChild(s);
      if (params.shapeType) s.shapeType = params.shapeType as ShapeWithTextNode['shapeType'];
      if (params.text) {
        await withFonts([s.text.fontName as FontName], () => { s.text.characters = String(params.text); });
      }
      if (typeof params.x === 'number') s.x = params.x;
      if (typeof params.y === 'number') s.y = params.y;
      return { id: s.id, type: s.type };
    }
    case 'create_table': {
      const t = figma.createTable(
        params.numRows ?? 2,
        params.numColumns ?? 2,
      );
      let parent: BaseNode & ChildrenMixin = figma.currentPage;
      if (params.parentId) {
        const p = await getNode(params.parentId);
        if (!hasChildren(p)) throw new Error(`Parent ${params.parentId} cannot contain children`);
        parent = p;
      }
      parent.appendChild(t);
      if (typeof params.x === 'number') t.x = params.x;
      if (typeof params.y === 'number') t.y = params.y;
      return { id: t.id, type: t.type, numRows: t.numRows, numColumns: t.numColumns };
    }
    case 'set_vector_network': {
      const node = await getNode(params.nodeId);
      if (node.type !== 'VECTOR') throw new Error(`Not a VECTOR: ${params.nodeId}`);
      const v = node as VectorNode;
      // Some MCP clients JSON-stringify args when the JSON Schema is
      // permissive (e.g. {}). Accept both shapes and parse the string
      // form so Figma always gets a real object.
      let network: unknown = params.network;
      if (typeof network === 'string') {
        try { network = JSON.parse(network); } catch (err) {
          throw new Error(`network is a string but not valid JSON: ${(err as Error).message}`);
        }
      }
      if (typeof v.setVectorNetworkAsync === 'function') {
        await v.setVectorNetworkAsync(network as VectorNetwork);
      } else {
        v.vectorNetwork = network as VectorNetwork;
      }
      return { success: true };
    }
    case 'set_shared_plugin_data': {
      const n = await getNode(params.nodeId);
      n.setSharedPluginData(String(params.namespace), String(params.key), params.value === null ? '' : String(params.value));
      return { success: true };
    }
    case 'get_shared_plugin_data': {
      const n = await getNode(params.nodeId);
      const ns = String(params.namespace);
      if (params.key) return { key: params.key, value: n.getSharedPluginData(ns, String(params.key)) };
      const keys = n.getSharedPluginDataKeys(ns);
      const data: Record<string, string> = {};
      for (const k of keys) data[k] = n.getSharedPluginData(ns, k);
      return { keys, data };
    }
    case 'get_selection_colors': {
      const colors = figma.getSelectionColors();
      if (!colors) return null;
      return {
        paints: colors.paints.map(serializePaint),
        styles: colors.styles.map((s) => ({ id: s.id, name: s.name, type: s.type })),
      };
    }
    case 'get_deep_link': {
      // figma.fileKey is only populated for private org plugins with
      // enablePrivatePluginApi (or Figma-owned). For everyone else it's
      // null and we fall back to root.id "0:0" elsewhere — but a "0:0"
      // key makes a broken URL, so treat null/"0:0" as an explicit
      // not-possible state rather than emitting garbage.
      const realKey = figma.fileKey;
      if (!realKey || realKey === figma.root.id) {
        return {
          available: false,
          url: null,
          reason: 'deep_link_unavailable',
          detail: 'This file has no public fileKey — figma.fileKey is null. Grip must run as a private org plugin with enablePrivatePluginApi for deep links to work. Not possible for this file.',
        };
      }
      const kind = (params.kind ?? 'design') as 'design' | 'dev' | 'proto';
      // Resolve target: explicit nodeId → first selected → current page.
      let targetId: string;
      let scope: 'node' | 'page';
      let selectionCount: number | undefined;
      if (params.nodeId) {
        const n = await getNode(params.nodeId);  // throws "Node not found" if bad
        targetId = n.id;
        scope = 'node';
      } else if (figma.currentPage.selection.length) {
        targetId = figma.currentPage.selection[0].id;
        scope = 'node';
        selectionCount = figma.currentPage.selection.length;
      } else {
        targetId = figma.currentPage.id;
        scope = 'page';
      }
      const editorType = figma.editorType; // 'figma' | 'figjam' | 'slides' | 'dev' | ...
      let seg: string;
      if (kind === 'proto') seg = 'proto';
      else if (editorType === 'figjam') seg = 'board';
      else if (editorType === 'slides') seg = 'slides';
      else seg = 'design';
      const slug = encodeURIComponent(figma.root.name) || 'file';
      const dashId = targetId.replace(/:/g, '-');
      let url = `https://www.figma.com/${seg}/${realKey}/${slug}?node-id=${dashId}`;
      if (kind === 'dev') url += '&m=dev';
      return { available: true, url, fileKey: realKey, nodeId: targetId, kind, editorType, scope, selectionCount };
    }
    case 'set_file_thumbnail': {
      if (params.nodeId === null) {
        await figma.setFileThumbnailNodeAsync(null);
        return { success: true, cleared: true };
      }
      const n = await getNode(params.nodeId);
      const ok: BaseNode['type'][] = ['FRAME', 'COMPONENT', 'COMPONENT_SET', 'SECTION'];
      if (!ok.includes(n.type)) {
        throw new Error(`File thumbnail must be FRAME, COMPONENT, COMPONENT_SET, or SECTION (got ${n.type})`);
      }
      await figma.setFileThumbnailNodeAsync(n as FrameNode | ComponentNode | ComponentSetNode | SectionNode);
      return { success: true };
    }

    // ---------- tier 4 ----------
    case 'add_component_property': {
      const n = await getNode(params.componentId);
      if (n.type !== 'COMPONENT' && n.type !== 'COMPONENT_SET') {
        throw new Error(`add_component_property: ${n.type} not allowed`);
      }
      const c = n as ComponentNode | ComponentSetNode;
      const isSlot = params.type === 'SLOT';
      const opts: Record<string, unknown> = {};
      if (params.preferredValues) opts.preferredValues = coerce(params.preferredValues);
      if (typeof params.description === 'string') opts.description = params.description;
      if (params.slotSettings !== undefined) {
        if (!isSlot) throw new Error("slotSettings is only supported for type 'SLOT' properties");
        opts.slotSettings = toSlotSettings(params.slotSettings);
      }
      const propName = c.addComponentProperty(
        String(params.name),
        params.type as ComponentPropertyType,
        // A SLOT has no default value; accept it omitted.
        (params.defaultValue ?? (isSlot ? '' : undefined)) as never,
        Object.keys(opts).length ? opts as any : undefined,
      );
      return { propertyName: propName };
    }
    case 'edit_component_property': {
      const n = await getNode(params.componentId);
      if (n.type !== 'COMPONENT' && n.type !== 'COMPONENT_SET') {
        throw new Error(`edit_component_property: ${n.type} not allowed`);
      }
      const c = n as ComponentNode | ComponentSetNode;
      const patch: Record<string, unknown> = {
        name: params.newName,
        defaultValue: params.defaultValue,
        preferredValues: params.preferredValues,
      };
      // SLOT-only fields (Figma rejects them on other property types).
      if (typeof params.description === 'string') patch.description = params.description;
      if (params.slotSettings !== undefined) patch.slotSettings = toSlotSettings(params.slotSettings);
      const newName = c.editComponentProperty(String(params.propertyName), patch as any);
      return { propertyName: newName };
    }
    case 'delete_component_property': {
      const n = await getNode(params.componentId);
      if (n.type !== 'COMPONENT' && n.type !== 'COMPONENT_SET') {
        throw new Error(`delete_component_property: ${n.type} not allowed`);
      }
      const c = n as ComponentNode | ComponentSetNode;
      c.deleteComponentProperty(String(params.propertyName));
      return { success: true };
    }
    case 'reset_instance_overrides': {
      const n = await getNode(params.nodeId);
      // A SLOT node resets to the component's original slot content.
      if (n.type === 'SLOT') {
        const slot = n as any;
        if (typeof slot.resetSlot !== 'function') throw new Error('resetSlot is not available in this Figma version');
        slot.resetSlot();
        return { success: true, reset: 'slot' };
      }
      if (n.type !== 'INSTANCE') throw new Error(`Not an INSTANCE or SLOT: ${params.nodeId}`);
      const inst = n as any;
      // removeOverrides() supersedes the deprecated resetOverrides(); fall back for older clients.
      if (typeof inst.removeOverrides === 'function') inst.removeOverrides();
      else inst.resetOverrides();
      return { success: true, reset: 'overrides' };
    }
    case 'find_with_criteria': {
      // scope (subtree) > pageId (that page, loaded, never made current) > current page.
      const scope = params.scope
        ? await getNode(params.scope)
        : params.pageId ? await loadedPage(params.pageId) : figma.currentPage;
      refuseDocument(scope);
      if (!('findAllWithCriteria' in scope)) throw new Error(`Scope ${scope.type} cannot search`);
      const criteria: any = {};
      if (Array.isArray(params.types) && params.types.length) criteria.types = params.types;
      if (params.pluginData) criteria.pluginData = params.pluginData;
      if (params.sharedPluginData) criteria.sharedPluginData = params.sharedPluginData;
      const out = (scope as any).findAllWithCriteria(criteria) as SceneNode[];
      const max = params.maxResults ?? 200;
      return out.slice(0, max).map((n) => ({
        id: n.id, name: n.name, type: n.type, parentId: n.parent?.id ?? '',
      }));
    }
    case 'get_style_consumers': {
      requireWholeFile(params, 'get_style_consumers', 'search_nodes {hasStyle:true, scope:<page or frame>}');
      const s = await figma.getStyleByIdAsync(params.styleId);
      if (!s) throw new Error(`Style not found: ${params.styleId}`);
      const consumers = await (s as any).getStyleConsumersAsync();
      return consumers.map((c: any) => ({
        nodeId: c.node.id,
        nodeName: c.node.name,
        nodeType: c.node.type,
        fields: c.fields,
      }));
    }
    case 'trigger_undo': {
      figma.triggerUndo();
      return { success: true };
    }
    case 'open_external_url': {
      assertWebUrl(params.url, 'open_external_url');
      figma.openExternal(String(params.url));
      return { success: true };
    }
    case 'client_storage_get': {
      if (String(params.key).startsWith('grip.')) throw new Error("client_storage: keys starting with 'grip.' are reserved for the plugin itself");
      const v = await figma.clientStorage.getAsync(String(params.key));
      return { key: params.key, value: v ?? null };
    }
    case 'client_storage_set': {
      if (String(params.key).startsWith('grip.')) throw new Error("client_storage: keys starting with 'grip.' are reserved for the plugin itself");
      await figma.clientStorage.setAsync(String(params.key), params.value);
      return { success: true };
    }
    case 'client_storage_delete': {
      if (String(params.key).startsWith('grip.')) throw new Error("client_storage: keys starting with 'grip.' are reserved for the plugin itself");
      await figma.clientStorage.deleteAsync(String(params.key));
      return { success: true };
    }
    case 'client_storage_keys': {
      const keys = await figma.clientStorage.keysAsync();
      return { keys };
    }

    // ---------- tier 5 ----------
    case 'create_slice': {
      const s = figma.createSlice();
      let parent: BaseNode & ChildrenMixin = figma.currentPage;
      if (params.parentId) {
        const p = await getNode(params.parentId);
        if (!hasChildren(p)) throw new Error(`Parent cannot contain children: ${params.parentId}`);
        parent = p;
      }
      parent.appendChild(s);
      if (params.name) s.name = params.name;
      if (typeof params.x === 'number') s.x = params.x;
      if (typeof params.y === 'number') s.y = params.y;
      if (typeof params.width === 'number' && typeof params.height === 'number') {
        s.resize(params.width, params.height);
      }
      return { id: s.id, name: s.name, type: s.type };
    }
    case 'create_text_path': {
      // New Draw signature: createTextPath(pathNode, startSegment, startPosition).
      // The old no-arg form now throws "Expected node".
      const src = await getNode(params.pathNodeId);
      const startSegment = typeof params.startSegment === 'number' ? params.startSegment : 0;
      const startPosition = typeof params.startPosition === 'number' ? params.startPosition : 0;
      const t = (figma as any).createTextPath(src, startSegment, startPosition);
      if (params.parentId) {
        const p = await getNode(params.parentId);
        if (hasChildren(p)) (p as any).appendChild(t);
      }
      if (params.text) {
        await withFonts([t.fontName], () => { t.characters = String(params.text); });
      }
      return { id: t.id, type: t.type, textPathStartData: t.textPathStartData };
    }
    case 'create_gif': {
      const g = (figma as any).createGif(String(params.imageHash));
      let parent: BaseNode & ChildrenMixin = figma.currentPage;
      if (params.parentId) {
        const p = await getNode(params.parentId);
        if (hasChildren(p)) parent = p;
      }
      parent.appendChild(g);
      if (typeof params.x === 'number') g.x = params.x;
      if (typeof params.y === 'number') g.y = params.y;
      return { id: g.id, type: g.type };
    }
    case 'create_video': {
      const v = await (figma as any).createVideoAsync(base64ToBytes(String(params.base64)));
      let parent: BaseNode & ChildrenMixin = figma.currentPage;
      if (params.parentId) {
        const p = await getNode(params.parentId);
        if (hasChildren(p)) parent = p;
      }
      parent.appendChild(v);
      return { id: v.id, type: v.type };
    }
    case 'create_link_preview': {
      assertWebUrl(params.url, 'create_link_preview');
      const lp = await (figma as any).createLinkPreviewAsync(String(params.url));
      let parent: BaseNode & ChildrenMixin = figma.currentPage;
      if (params.parentId) {
        const p = await getNode(params.parentId);
        if (hasChildren(p)) parent = p;
      }
      parent.appendChild(lp);
      return { id: lp.id, type: lp.type };
    }
    case 'create_page_divider': {
      const d = (figma as any).createPageDivider(params.name ?? '---');
      return { id: d.id, name: d.name, type: d.type };
    }
    case 'create_slide': {
      const s = (figma as any).createSlide();
      if (params.name) s.name = params.name;
      return { id: s.id, name: s.name, type: s.type };
    }
    case 'create_slide_row': {
      const r = (figma as any).createSlideRow();
      return { id: r.id, type: r.type };
    }
    case 'create_code_block': {
      const cb = (figma as any).createCodeBlock();
      let parent: BaseNode & ChildrenMixin = figma.currentPage;
      if (params.parentId) {
        const p = await getNode(params.parentId);
        if (hasChildren(p)) parent = p;
      }
      parent.appendChild(cb);
      if (params.code) cb.code = String(params.code);
      if (params.language) cb.codeLanguage = params.language;
      return { id: cb.id, type: cb.type };
    }
    case 'timer_start': {
      const t = (figma as any).timer;
      if (!t) throw new Error('Timer only available in FigJam');
      t.start(Number(params.seconds ?? 60));
      return { state: t.state, remaining: t.remaining };
    }
    case 'timer_stop': {
      const t = (figma as any).timer;
      if (!t) throw new Error('Timer only available in FigJam');
      t.stop();
      return { state: t.state };
    }
    case 'timer_pause': {
      const t = (figma as any).timer;
      if (!t) throw new Error('Timer only available in FigJam');
      t.pause();
      return { state: t.state, remaining: t.remaining };
    }
    case 'timer_resume': {
      const t = (figma as any).timer;
      if (!t) throw new Error('Timer only available in FigJam');
      t.resume();
      return { state: t.state, remaining: t.remaining };
    }
    case 'get_active_users': {
      const users = (figma as any).activeUsers ?? [];
      return users.map((u: any) => ({
        id: u.id,
        name: u.name,
        color: u.color,
        sessionId: u.sessionId,
        position: u.position,
      }));
    }
    case 'get_current_user': {
      const u = (figma as any).currentUser;
      if (!u) return null;
      return { id: u.id, name: u.name, color: u.color, sessionId: u.sessionId };
    }

    // ---------- tier 6 ----------
    case 'bind_effect_to_variable': {
      const node = await getNode(params.nodeId);
      const sn = node as any;
      if (!('effects' in node)) throw new Error(`Node ${node.type} has no effects`);
      const v = await bindVariableOrNull(params);
      const arr = sn.effects as Effect[];
      const idx = typeof params.effectIndex === 'number' ? params.effectIndex : 0;
      if (idx < 0 || idx >= arr.length) throw new Error(`effectIndex ${idx} out of range (${arr.length})`);
      const updated = (figma.variables as any).setBoundVariableForEffect(arr[idx], params.field, v);
      const next = arr.slice();
      next[idx] = updated;
      sn.effects = next;
      return { success: true, unbound: v === null };
    }
    case 'bind_layout_grid_to_variable': {
      const node = await getNode(params.nodeId);
      const sn = node as any;
      if (!('layoutGrids' in node)) throw new Error(`Node ${node.type} has no layoutGrids`);
      const v = await bindVariableOrNull(params);
      const arr = sn.layoutGrids as LayoutGrid[];
      const idx = typeof params.gridIndex === 'number' ? params.gridIndex : 0;
      if (idx < 0 || idx >= arr.length) throw new Error(`gridIndex ${idx} out of range (${arr.length})`);
      const updated = (figma.variables as any).setBoundVariableForLayoutGrid(arr[idx], params.field, v);
      const next = arr.slice();
      next[idx] = updated;
      sn.layoutGrids = next;
      return { success: true, unbound: v === null };
    }
    case 'set_explicit_variable_mode': {
      const node = await getNode(params.nodeId);
      const c = await figma.variables.getVariableCollectionByIdAsync(params.collectionId);
      if (!c) throw new Error(`Collection not found: ${params.collectionId}`);
      (node as any).setExplicitVariableModeForCollection(c, String(params.modeId));
      return { success: true };
    }
    case 'clear_explicit_variable_mode': {
      const node = await getNode(params.nodeId);
      const c = await figma.variables.getVariableCollectionByIdAsync(params.collectionId);
      if (!c) throw new Error(`Collection not found: ${params.collectionId}`);
      (node as any).clearExplicitVariableModeForCollection(c);
      return { success: true };
    }
    case 'get_instances': {
      requireWholeFile(params, 'get_instances', 'search_nodes {type:"INSTANCE", scope:<page or frame>}');
      const c = await getNode(params.componentId);
      if (c.type !== 'COMPONENT' && c.type !== 'COMPONENT_SET') {
        throw new Error(`Not a COMPONENT or COMPONENT_SET: ${params.componentId}`);
      }
      const list = await (c as any).getInstancesAsync();
      return list.map((i: InstanceNode) => ({ id: i.id, name: i.name, parentId: i.parent?.id ?? '' }));
    }
    case 'import_component_set_by_key': {
      const cs = await importByKey('component set', String(params.key), () => figma.importComponentSetByKeyAsync(String(params.key)));
      return { id: cs.id, name: cs.name, key: cs.key };
    }
    case 'outline_stroke': {
      const n = await getNode(params.nodeId);
      const sn = n as any;
      if (typeof sn.outlineStroke !== 'function') throw new Error(`Node ${n.type} cannot outline stroke`);
      const out = sn.outlineStroke();
      if (!out) throw new Error('outlineStroke returned null (likely no stroke to outline)');
      return { id: out.id, name: out.name, type: out.type };
    }
    case 'rescale': {
      const n = await getNode(params.nodeId);
      const sn = n as any;
      if (typeof sn.rescale !== 'function') throw new Error(`Node ${n.type} cannot rescale`);
      sn.rescale(Number(params.factor));
      return { success: true, width: sn.width, height: sn.height };
    }
    case 'lock_aspect_ratio': {
      const n = await getNode(params.nodeId);
      const sn = n as any;
      if (typeof sn.lockAspectRatio !== 'function') throw new Error(`Node ${n.type} cannot lock aspect ratio`);
      sn.lockAspectRatio();
      return { success: true };
    }
    case 'unlock_aspect_ratio': {
      const n = await getNode(params.nodeId);
      const sn = n as any;
      if (typeof sn.unlockAspectRatio !== 'function') throw new Error(`Node ${n.type} cannot unlock aspect ratio`);
      sn.unlockAspectRatio();
      return { success: true };
    }
    case 'edit_dev_resource': {
      const node = await getNode(params.nodeId);
      const sn = node as any;
      if (typeof sn.editDevResourceAsync !== 'function') throw new Error(`Node ${node.type} does not support dev resources`);
      await sn.editDevResourceAsync(String(params.currentUrl), { name: params.name, url: params.url });
      return { success: true };
    }
    // Figma's docs say these three work only in Dev Mode; the design editor accepts them too (tried on a free and
    // a paid plan). So ask Figma, and let its own message through if it refuses.
    case 'add_measurement': {
      const start = await getNode(params.startNodeId) as SceneNode;
      const end = await getNode(params.endNodeId) as SceneNode;
      const page = measurable(pageOf(start) ?? figma.currentPage);
      return measurementData(page.addMeasurement(
        { node: start, side: params.startSide ?? 'TOP' },
        { node: end, side: params.endSide ?? 'TOP' },
        measurementOptions(params)));
    }
    case 'edit_measurement':
      return measurementData(measurable(figma.currentPage).editMeasurement(String(params.measurementId), measurementOptions(params)));
    case 'delete_measurement':
      measurable(figma.currentPage).deleteMeasurement(String(params.measurementId));
      return { success: true };
    case 'get_measurements':
      return measurable(figma.currentPage).getMeasurements().map(measurementData);
    case 'get_measurements_for_node': {
      const n = await getNode(params.nodeId);
      return measurable(pageOf(n) ?? figma.currentPage).getMeasurementsForNode(n as SceneNode).map(measurementData);
    }
    case 'add_annotation_category': {
      const c = await (figma as any).annotations.addAnnotationCategoryAsync({
        label: String(params.label),
        color: coerce(params.color),
      });
      return { id: c.id, label: c.label, color: c.color };
    }
    case 'get_annotation_categories': {
      const cats = await (figma as any).annotations.getAnnotationCategoriesAsync();
      return cats;
    }
    case 'get_annotation_category': {
      const c = await (figma as any).annotations.getAnnotationCategoryByIdAsync(String(params.categoryId));
      return c;
    }
    case 'edit_annotation_category': {
      const patch: { label?: string; color?: unknown } = {};
      if (typeof params.label === 'string') patch.label = params.label;
      if (params.color !== undefined) patch.color = coerce(params.color);
      await (figma as any).annotations.editAnnotationCategoryAsync(String(params.categoryId), patch);
      return { success: true };
    }
    case 'delete_annotation_category': {
      await (figma as any).annotations.deleteAnnotationCategoryAsync(String(params.categoryId));
      return { success: true };
    }
    case 'table_insert_row': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'TABLE') throw new Error(`Not a TABLE: ${params.nodeId}`);
      const t = n as TableNode;
      const idx = typeof params.index === 'number' ? params.index : t.numRows;
      t.insertRow(idx);
      return { success: true, numRows: t.numRows };
    }
    case 'table_insert_column': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'TABLE') throw new Error(`Not a TABLE: ${params.nodeId}`);
      const t = n as TableNode;
      const idx = typeof params.index === 'number' ? params.index : t.numColumns;
      t.insertColumn(idx);
      return { success: true, numColumns: t.numColumns };
    }
    case 'table_remove_row': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'TABLE') throw new Error(`Not a TABLE: ${params.nodeId}`);
      (n as TableNode).removeRow(Number(params.index));
      return { success: true };
    }
    case 'table_remove_column': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'TABLE') throw new Error(`Not a TABLE: ${params.nodeId}`);
      (n as TableNode).removeColumn(Number(params.index));
      return { success: true };
    }
    case 'table_move_row': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'TABLE') throw new Error(`Not a TABLE: ${params.nodeId}`);
      (n as TableNode).moveRow(Number(params.fromIndex), Number(params.toIndex));
      return { success: true };
    }
    case 'table_move_column': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'TABLE') throw new Error(`Not a TABLE: ${params.nodeId}`);
      (n as TableNode).moveColumn(Number(params.fromIndex), Number(params.toIndex));
      return { success: true };
    }
    case 'reorder_grid_tracks': {
      // Multi-track reorder on a GRID auto-layout frame (GridLayoutMixin).
      // insertionIndex is evaluated against the ORIGINAL order (0..count inclusive).
      const axis = params.axis === 'columns' ? 'columns' : params.axis === 'rows' ? 'rows' : null;
      if (!axis) throw new Error("axis must be 'rows' or 'columns'");
      const fn = axis === 'rows' ? 'reorderRows' : 'reorderColumns';
      const n = await getNode(params.nodeId);
      const from = asIndexList(params.fromIndices, 'fromIndices');
      const ins = Number(params.insertionIndex);
      if (!Number.isInteger(ins) || ins < 0) throw new Error('insertionIndex must be a non-negative integer');
      if (typeof (n as any)[fn] !== 'function') {
        throw new Error(n.type === 'TABLE'
          ? `${fn} is for GRID auto-layout frames — use table_op move_${axis === 'rows' ? 'row' : 'column'} for FigJam tables`
          : `${fn} requires a frame with layoutMode 'GRID', got ${n.type}`);
      }
      const moves = (n as any)[fn]({ fromIndices: from, insertionIndex: ins });
      return { success: true, moves: Array.from(moves ?? []).map((m: any) => ({ from: m.from, to: m.to })) };
    }
    case 'table_cell_at': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'TABLE') throw new Error(`Not a TABLE: ${params.nodeId}`);
      const cell = (n as TableNode).cellAt(Number(params.row), Number(params.column)) as any;
      return { id: cell.id ?? null, type: cell.type ?? 'TABLE_CELL', text: cell.text?.characters };
    }
    case 'slides_get_canvas_grid': {
      const grid = (figma as any).getCanvasGrid?.();
      return grid ?? null;
    }
    case 'slides_set_canvas_grid': {
      (figma as any).setCanvasGrid?.(coerce(params.grid));
      return { success: true };
    }
    case 'slides_create_canvas_row': {
      const r = (figma as any).createCanvasRow?.();
      return r ? { id: r.id, type: r.type } : null;
    }
    case 'slides_focus_slide': {
      // Slides editor only. nodeId omitted -> read; nodeId null -> clear; else focus that SLIDE.
      const page = figma.currentPage as any;
      if (params.nodeId === undefined) {
        const f = page.focusedSlide;
        return { focusedSlideId: f ? f.id : null };
      }
      if (params.nodeId === null) {
        page.focusedSlide = null;
      } else {
        const n = await getNode(params.nodeId);
        if (n.type !== 'SLIDE') throw new Error(`Not a SLIDE: ${params.nodeId} (${n.type})`);
        page.focusedSlide = n;
      }
      const f = page.focusedSlide;
      return { success: true, focusedSlideId: f ? f.id : null };
    }
    case 'slides_move_nodes_to_coord': {
      const ids: string[] = asIds(params.nodeIds);
      if (typeof (figma as any).moveNodesToCoord !== 'function') throw new Error('not_in_this_editor: only Figma Slides files have a grid of slides.');
      if (!ids.length) throw new Error('move_nodes: nodeIds required');
      const at = [params.row, params.column].map((v, i) => {
        if (v === undefined || v === null) return undefined;
        const n = Number(v);
        if (!Number.isInteger(n) || n < 0) throw new Error(`move_nodes: ${i ? 'column' : 'row'} must be a whole number from 0`);
        return n;
      });
      for (const id of ids) await getNode(id);      // a clear error for a missing one, before anything moves
      (figma as any).moveNodesToCoord(ids, at[0], at[1]);
      return { success: true };
    }
    case 'set_slide_transition': {
      const n = await getNode(params.nodeId);
      const sn = n as any;
      if (typeof sn.setSlideTransition !== 'function') throw new Error(`Node ${n.type} has no slide transition`);
      sn.setSlideTransition(coerce(params.transition));
      return { success: true };
    }
    case 'get_slide_transition': {
      const n = await getNode(params.nodeId);
      const sn = n as any;
      if (typeof sn.getSlideTransition !== 'function') throw new Error(`Node ${n.type} has no slide transition`);
      return sn.getSlideTransition();
    }
    case 'ui_show': {
      figma.ui.show();
      return { success: true };
    }
    case 'ui_hide': {
      figma.ui.hide();
      return { success: true };
    }
    case 'ui_resize': {
      figma.ui.resize(Number(params.width), Number(params.height));
      return { success: true };
    }
    case 'ui_reposition': {
      figma.ui.reposition(Number(params.x), Number(params.y));
      return { success: true };
    }
    case 'set_relaunch_data': {
      const n = await getNode(params.nodeId);
      n.setRelaunchData(coerce<Record<string, string>>(params.data));
      return { success: true };
    }
    case 'get_relaunch_data': {
      const n = await getNode(params.nodeId);
      return (n as any).getRelaunchData?.() ?? {};
    }
    case 'get_top_level_frame': {
      const n = await getNode(params.nodeId);
      const top = (n as any).getTopLevelFrame?.();
      return top ? { id: top.id, name: top.name, type: top.type } : null;
    }
    case 'get_text_content': {
      const n = await getNode(params.nodeId);
      const out: Array<{ id: string; characters: string }> = [];
      refuseDocument(n);
      const take = (x: any) => { if (x.type === 'TEXT') out.push({ id: x.id, characters: x.characters }); };
      take(n);
      const r = await scanRoots([n], take, { limit: createScanLimit(), yieldNow: createYieldClock() });
      if (!r.done) throw new Error(`scan_incomplete: get_text_content read ${r.scanned} layers of ${n.type} "${n.name}" and ran out of time. Read a smaller scope.`);
      return out;
    }
    case 'export_tree':
      return await exportTree(params);
    case 'import_tree':
      if (/"type":"COMPONENT/.test(JSON.stringify(params))) needs('createComponent', 'components');
      return await importTree(params);
    case 'copy_check':
      return await copyCheck(params);
    case 'get_image_by_hash': {
      const img = figma.getImageByHash(String(params.imageHash));
      if (!img) return null;
      const [bytes, size] = await Promise.all([
        img.getBytesAsync(),
        img.getSizeAsync().catch(() => null),
      ]);
      return {
        hash: img.hash,
        bytesLength: bytes.length,
        size,
        base64: bytesToBase64(bytes),
      };
    }
    case 'get_stamp_author': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'STAMP') throw new Error(`Not a STAMP: ${params.nodeId}`);
      const u = await (n as any).getAuthorAsync();
      return u;
    }
    case 'get_overrides': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'INSTANCE') throw new Error(`Not an INSTANCE: ${params.nodeId}`);
      return (n as InstanceNode).overrides;
    }
    case 'get_publish_status': {
      const id = String(params.id);
      let target: any = null;
      try { target = await figma.getStyleByIdAsync(id); } catch {}
      if (!target) {
        try { target = await figma.variables.getVariableByIdAsync(id); } catch {}
      }
      if (!target) {
        try { target = await figma.variables.getVariableCollectionByIdAsync(id); } catch {}
      }
      // Components / component sets: plain node ids ("12:34"). Other id shapes were handled above,
      // and getNode on an unknown id burns its 8s hang-guard, so only try real node-id shapes.
      if (!target && /^[0-9:;-]+$/.test(id)) {
        try { target = await getNode(id); } catch {}
      }
      if (!target) throw new Error(`No style, variable, variable collection, component or component set found for id: ${id}`);
      if (typeof target.getPublishStatusAsync !== 'function') {
        throw new Error(`${target.type ?? 'This node'} has no publish status (components and component sets only)`);
      }
      const status = await target.getPublishStatusAsync();
      return { id, status };
    }
    case 'set_text_range_bound_variable': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'TEXT') throw new Error(`Not a TEXT: ${params.nodeId}`);
      const t = n as TextNode;
      const start = Number(params.start);
      const end = Number(params.end);
      const fonts = t.getRangeAllFontNames(start, end);
      const v = params.variableId
        ? await figma.variables.getVariableByIdAsync(String(params.variableId))
        : null;
      await withFonts(fonts, () => (t as any).setRangeBoundVariable(start, end, params.field, v));
      return { success: true };
    }
    case 'get_text_range_bound_variable': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'TEXT') throw new Error(`Not a TEXT: ${params.nodeId}`);
      const v = (n as any).getRangeBoundVariable(Number(params.start), Number(params.end), params.field);
      return v ? { variableId: v.id, name: v.name } : null;
    }
    case 'insert_characters': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'TEXT') throw new Error(`Not a TEXT: ${params.nodeId}`);
      const t = n as TextNode;
      const fn = t.fontName === figma.mixed ? { family: 'Inter', style: 'Regular' } : (t.fontName as FontName);
      await withFonts([fn], () => t.insertCharacters(Number(params.start), String(params.characters), params.behavior));
      return { success: true, length: t.characters.length };
    }
    case 'delete_characters': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'TEXT') throw new Error(`Not a TEXT: ${params.nodeId}`);
      const t = n as TextNode;
      const fn = t.fontName === figma.mixed ? { family: 'Inter', style: 'Regular' } : (t.fontName as FontName);
      await withFonts([fn], () => t.deleteCharacters(Number(params.start), Number(params.end)));
      return { success: true, length: t.characters.length };
    }
    case 'get_attached_connectors': {
      const n = await getNode(params.nodeId);
      const list = (n as any).attachedConnectors ?? [];
      return list.map((c: ConnectorNode) => ({ id: c.id, name: c.name }));
    }
    case 'set_skip_invisible_instance_children': {
      figma.skipInvisibleInstanceChildren = Boolean(params.value);
      return { success: true, value: figma.skipInvisibleInstanceChildren };
    }
    case 'get_file_thumbnail_node': {
      const n = await figma.getFileThumbnailNodeAsync();
      return n ? { id: n.id, name: n.name, type: n.type } : null;
    }
    case 'load_brushes': {
      if (typeof (figma as any).loadBrushesAsync !== 'function') throw new Error('not_in_this_editor: this Figma version or editor has no brushes.');
      const types = params.type === undefined ? ['STRETCH', 'SCATTER'] : [params.type];
      for (const t of types) await (figma as any).loadBrushesAsync(t);
      return { loaded: types };
    }

    // ---------- tier 7 ----------
    case 'extend_library_collection_by_key': {
      // The API needs (collectionKey, name); Enterprise plan only.
      const name = typeof params.name === 'string' && params.name ? params.name : 'Extended collection';
      const c = await importByKey<any>('library collection', String(params.key), () => (figma.variables as any).extendLibraryCollectionByKeyAsync(String(params.key), name));
      return { id: c?.id, name: c?.name, ...serializeCollectionExtension(c) };
    }
    case 'extend_variable_collection': {
      // Extend a LOCAL collection (Enterprise plan only).
      const base = await figma.variables.getVariableCollectionByIdAsync(String(params.collectionId));
      if (!base) throw new Error(`Collection not found: ${params.collectionId}`);
      if (!params.name || typeof params.name !== 'string') throw new Error('name is required');
      const c = (base as any).extend(params.name);
      return { id: c.id, name: c.name, ...serializeCollectionExtension(c) };
    }
    case 'remove_variable_overrides': {
      const c = await figma.variables.getVariableCollectionByIdAsync(String(params.collectionId));
      if (!c) throw new Error(`Collection not found: ${params.collectionId}`);
      if (!(c as any).isExtension) throw new Error(`Not an extended collection: ${params.collectionId} (only extended collections have overrides)`);
      const v = await figma.variables.getVariableByIdAsync(String(params.variableId));
      if (!v) throw new Error(`Variable not found: ${params.variableId}`);
      (c as any).removeOverridesForVariable(v);
      return { success: true };
    }
    case 'remove_variable_override_for_mode': {
      // Variable.removeOverrideForMode: drop ONE extended mode's overridden value (back to inherited).
      const v = await figma.variables.getVariableByIdAsync(String(params.variableId));
      if (!v) throw new Error(`Variable not found: ${params.variableId}`);
      const modeId = String(params.modeId ?? '');
      if (!modeId) throw new Error('modeId is required (an extended collection mode id)');
      if (params.collectionId) {
        const c = await figma.variables.getVariableCollectionByIdAsync(String(params.collectionId));
        if (!c) throw new Error(`Collection not found: ${params.collectionId}`);
        if (!(c as any).isExtension) throw new Error(`Not an extended collection: ${params.collectionId} (only extended collections have overrides)`);
        if (!c.modes.some((m: any) => m.modeId === modeId)) throw new Error(`Mode ${modeId} does not belong to collection ${params.collectionId}`);
      }
      (v as any).removeOverrideForMode(modeId);
      return { success: true };
    }
    case 'list_library_variables': {
      // Browse connected libraries: no key -> the variable collections available to this
      // file; with `collectionKey` -> the variables inside that collection (use their
      // `key` with import_variable_by_key).
      const tl = (figma as any).teamLibrary;
      if (!tl) throw new Error('figma.teamLibrary is not available in this Figma version');
      if (typeof params.collectionKey === 'string' && params.collectionKey) {
        const vars = await tl.getVariablesInLibraryCollectionAsync(params.collectionKey);
        return { collectionKey: params.collectionKey, variables: vars.map((v: any) => ({ name: v.name, key: v.key, resolvedType: v.resolvedType })) };
      }
      const cols = await tl.getAvailableLibraryVariableCollectionsAsync();
      return { collections: cols.map((c: any) => ({ name: c.name, key: c.key, libraryName: c.libraryName })) };
    }
    case 'request_variable_to_be_enabled': {
      const v = await figma.variables.getVariableByIdAsync(String(params.variableId));
      if (!v) throw new Error(`Variable not found: ${params.variableId}`);
      await (v as any).requestToBeEnabledAsync();
      return { success: true };
    }
    case 'request_variable_to_be_disabled': {
      const v = await figma.variables.getVariableByIdAsync(String(params.variableId));
      if (!v) throw new Error(`Variable not found: ${params.variableId}`);
      await (v as any).requestToBeDisabledAsync();
      return { success: true };
    }
    case 'table_resize_row': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'TABLE') throw new Error(`Not a TABLE: ${params.nodeId}`);
      (n as TableNode).resizeRow(Number(params.index), Number(params.height));
      return { success: true };
    }
    case 'table_resize_column': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'TABLE') throw new Error(`Not a TABLE: ${params.nodeId}`);
      (n as TableNode).resizeColumn(Number(params.index), Number(params.width));
      return { success: true };
    }
    case 'create_slot': {
      const c = await getNode(params.componentId);
      if (c.type !== 'COMPONENT') throw new Error(`createSlot requires COMPONENT, got ${c.type}`);
      const comp = c as ComponentNode;
      const slotKeys = (): string[] => {
        try {
          return Object.entries((comp as any).componentPropertyDefinitions ?? {})
            .filter(([, d]: [string, any]) => d?.type === 'SLOT').map(([k]) => k);
        } catch { return []; }
      };
      const before = new Set(slotKeys());
      const slot = comp.createSlot() as any;
      if (params.name) slot.name = params.name;
      const out: any = { id: slot.id, name: slot.name, type: slot.type };
      // Optional SLOT-property config, applied to the property createSlot() just made.
      const wantEdit = params.slotSettings !== undefined || params.preferredValues !== undefined || typeof params.description === 'string';
      if (wantEdit) {
        const fresh = slotKeys().filter((k) => !before.has(k));
        const propName = typeof params.propertyName === 'string' ? params.propertyName
          : (fresh.length === 1 ? fresh[0] : (slot.componentPropertyReferences?.slot as string | undefined));
        if (!propName) {
          out.slotSettingsApplied = false;
          out.warning = 'slot created, but its SLOT property could not be identified — call component_property op=edit with the propertyName from get_node componentPropertyDefinitions';
        } else {
          const patch: Record<string, unknown> = {};
          if (params.slotSettings !== undefined) patch.slotSettings = toSlotSettings(params.slotSettings);
          if (params.preferredValues !== undefined) patch.preferredValues = coerce(params.preferredValues);
          if (typeof params.description === 'string') patch.description = params.description;
          out.propertyName = comp.editComponentProperty(propName, patch as any);
          out.slotSettingsApplied = true;
        }
      }
      return out;
    }
    case 'set_grid_child_position': {
      const n = await getNode(params.nodeId);
      if (!('setGridChildPosition' in n)) {
        throw new Error(`Node ${params.nodeId} (${n.type}) is not a grid child`);
      }
      (n as any).setGridChildPosition(Number(params.row), Number(params.column));
      return { success: true };
    }
    case 'map_nodes': {
      // Grip-owned bulk loop: resolve a bounded node set (findNodes → typed
      // findAllWithCriteria or a scoped subtree — never a page-wide freeze) and
      // apply `set`/`delete`/`rename`/`swap`/`applyStyle` in yielding chunks.
      // No agent JS, so it can't wedge.
      const q = coerce(params.query) as NodeQuery;
      const setProps = params.set ? (coerce(params.set) as Record<string, any>) : null;
      const doDelete = params.delete === true;
      const rn = params.rename ? (coerce(params.rename) as { find: string; replace: string; regex?: boolean }) : null;
      const sw = params.swap ? (coerce(params.swap) as { componentKey?: string; componentId?: string }) : null;
      const st = params.applyStyle ? (coerce(params.applyStyle) as { styleId: string; type?: string }) : null;
      if (!setProps && !doDelete && !rn && !sw && !st) {
        throw new Error("map_nodes needs `set` (a property→value map), `delete:true`, `rename`, `swap`, or `applyStyle`.");
      }
      const budget = typeof params.budget === 'number' && params.budget > 0 ? params.budget : 10000;
      const chunk = typeof params.chunk === 'number' && params.chunk > 0 ? params.chunk : 200;
      const nodes = await findNodes(q);
      const matched = nodes.length;
      // Resolve the swap target once up front (not per-node) — avoids
      // re-importing/re-fetching the same component for every matched instance.
      let swapTarget: ComponentNode | null = null;
      if (sw) {
        if (!sw.componentKey && !sw.componentId) throw new Error('map_nodes swap needs `componentKey` or `componentId`.');
        const resolved = sw.componentKey ? await importByKey('component', sw.componentKey, () => figma.importComponentByKeyAsync(sw.componentKey!)) : await getNode(sw.componentId!);
        if (resolved.type !== 'COMPONENT') throw new Error(`Swap target not a COMPONENT: ${sw.componentKey ?? sw.componentId}`);
        swapTarget = resolved as ComponentNode;
      }
      let applied = 0;
      await forEachNode(nodes, async (n) => {
        let acted = false;
        if (doDelete) { n.remove(); applied++; return; }
        if (setProps) {
          for (const prop of Object.keys(setProps)) await applyProperty(n as SceneNode, prop, setProps[prop]);
          acted = true;
        }
        if (rn) {
          n.name = rn.regex ? n.name.replace(new RegExp(rn.find, 'g'), rn.replace) : n.name.split(rn.find).join(rn.replace);
          acted = true;
        }
        if (swapTarget && n.type === 'INSTANCE') {
          (n as InstanceNode).swapComponent(swapTarget);
          acted = true;
        }
        if (st) {
          // dynamic-page access makes fillStyleId/strokeStyleId/effectStyleId/
          // gridStyleId/textStyleId READ-ONLY — must go through the async
          // setter. Mirrors apply_style's exact branching (code.ts:1495-1529),
          // not applyProperty's sync PASSTHROUGH assignment.
          const sn = n as any;
          const slotProp = st.type === 'text' ? 'textStyleId'
            : st.type === 'effect' ? 'effectStyleId'
            : st.type === 'grid' ? 'gridStyleId'
            : st.type === 'stroke' ? 'strokeStyleId'
            : 'fillStyleId';
          // Node lacks this style slot (e.g. a LINE has no fillStyleId) —
          // skip without setting `acted`, so it isn't miscounted as applied.
          if (slotProp in sn) {
            if (st.type === 'text') {
              if ('setTextStyleIdAsync' in sn) await sn.setTextStyleIdAsync(st.styleId);
              else sn.textStyleId = st.styleId;
            } else if (st.type === 'effect') {
              if ('setEffectStyleIdAsync' in sn) await sn.setEffectStyleIdAsync(st.styleId);
              else sn.effectStyleId = st.styleId;
            } else if (st.type === 'grid') {
              if ('setGridStyleIdAsync' in sn) await sn.setGridStyleIdAsync(st.styleId);
              else sn.gridStyleId = st.styleId;
            } else if (st.type === 'stroke') {
              if ('setStrokeStyleIdAsync' in sn) await sn.setStrokeStyleIdAsync(st.styleId);
              else sn.strokeStyleId = st.styleId;
            } else {
              if ('setFillStyleIdAsync' in sn) await sn.setFillStyleIdAsync(st.styleId);
              else sn.fillStyleId = st.styleId;
            }
            acted = true;
          }
        }
        if (acted) applied++;
      }, { budget, chunk });
      return {
        matched,
        applied,
        truncated: matched > applied,   // more matched than the budget allowed — re-run or raise budget
        limitations: matched > applied
          ? [`Applied to ${applied} of ${matched} matched nodes (budget ${budget}); PARTIAL. Raise budget or narrow query, then re-run.`]
          : [],
      };
    }
    case 'list_shaders': {
      const list = await (figma as any).listAvailableShaders();
      return (list ?? []).map((s: any) => plainData(s));
    }
    case 'import_shader': {
      const s = await (figma as any).importShaderById(params.shaderId);
      return plainData(s);
    }
    // ---------- Motion (native keyframe/timeline animation) ----------
    case 'list_animation_styles': {
      const styles = (figma as any).motion.figmaAnimationStyles();
      // Each preset self-describes its `props`; note the props DESCRIPTOR is
      // not the applyAnimationStyle input schema (which is stricter).
      return (styles ?? []).map((s: any) => plainData(s));
    }
    case 'get_animations': {
      const n = (await getNode(params.nodeId)) as any;
      return {
        animationStyles: plainData(n.animationStyles),
        animations: plainData(n.animations),
        manualKeyframeTracks: plainData(n.manualKeyframeTracks),
        timelines: plainData(n.timelines),
      };
    }
    case 'apply_animation_style': {
      const n = (await getNode(params.nodeId)) as any;
      if (typeof n.applyAnimationStyle !== 'function') throw new Error(`Node ${params.nodeId} (${n.type}) is not animatable`);
      // Forward presetData verbatim — Figma validates it per-preset and its
      // error is surfaced to the caller.
      const cfg: any = coerce(params.props) ?? {};
      // A CUSTOM animation style (create op) is applied with {type:'CUSTOM'}.
      // Inject it when the caller passed a custom style id and no explicit type.
      if (cfg && typeof cfg === 'object' && cfg.type === undefined && typeof params.styleId === 'string' && params.styleId.startsWith('S:')) {
        try {
          const st = await figma.getStyleByIdAsync(params.styleId);
          if (st && (st as any).type === 'CUSTOM_ANIMATION') cfg.type = 'CUSTOM';
        } catch {}
      }
      const appliedId = n.applyAnimationStyle(params.styleId, cfg);
      return { success: true, id: appliedId };
    }
    case 'remove_animation_style': {
      const n = (await getNode(params.nodeId)) as any;
      // Takes the APPLIED-INSTANCE id (animationStyles[].id from get_animations),
      // not the preset styleId passed to apply_animation_style.
      n.removeAnimationStyle(params.id);
      return { success: true };
    }
    // ---------- Motion: custom animation styles (Figma update 140) ----------
    case 'create_custom_animation_style': {
      const style = (figma as any).createCustomAnimationStyle();
      // Roll the half-built style back if any step fails, so errors don't leave orphans.
      try {
        if (typeof params.name === 'string') style.name = params.name;
        if (typeof params.description === 'string') style.description = params.description;
        const entries = Array.isArray(params.entries) ? params.entries : [];
        for (const e of entries) {
          const entryStyleId = typeof e === 'string' ? e : e?.styleId;
          if (typeof entryStyleId !== 'string') throw new Error('create: each entries[] item needs a styleId (from list_animation_styles)');
          await style.addAnimationEntryAsync(entryStyleId, typeof e === 'string' ? undefined : coerce(e.props));
        }
      } catch (err) {
        try { style.remove(); } catch {}
        throw err;
      }
      return serializeCustomAnimationStyle(style);
    }
    case 'list_custom_animation_styles': {
      const styles = await (figma as any).getLocalCustomAnimationStylesAsync();
      return (styles ?? []).map(serializeCustomAnimationStyle);
    }
    case 'update_custom_animation_style': {
      const style = await getCustomAnimationStyle(params.styleId);
      if (typeof params.name === 'string') style.name = params.name;
      if (typeof params.description === 'string') style.description = params.description;
      return serializeCustomAnimationStyle(style);
    }
    case 'move_custom_animation_style': {
      const style = await getCustomAnimationStyle(params.styleId);
      const after = params.afterStyleId ? await getCustomAnimationStyle(params.afterStyleId) : null;
      // Target and reference must live in the same folder; null → first in folder.
      (figma as any).moveLocalCustomAnimationStyleAfter(style, after);
      return { success: true };
    }
    case 'move_custom_animation_folder': {
      if (typeof params.folder !== 'string' || !params.folder) throw new Error("move_folder: 'folder' (full '/'-delimited folder name) is required");
      (figma as any).moveLocalCustomAnimationFolderAfter(params.folder, params.afterFolder ? String(params.afterFolder) : null);
      return { success: true };
    }
    case 'add_animation_entry': {
      const style = await getCustomAnimationStyle(params.styleId);
      if (typeof params.entryStyleId !== 'string' || !params.entryStyleId) throw new Error("add_entry: 'entryStyleId' (a styleId from list_animation_styles) is required");
      const entry = await style.addAnimationEntryAsync(params.entryStyleId, coerce(params.props));
      return { entry: plainData(entry), style: serializeCustomAnimationStyle(style) };
    }
    case 'remove_animation_entry': {
      const style = await getCustomAnimationStyle(params.styleId);
      style.removeAnimationEntry(String(params.entryId));
      return serializeCustomAnimationStyle(style);
    }
    case 'apply_manual_keyframe_track': {
      const n = (await getNode(params.nodeId)) as any;
      if (typeof n.applyManualKeyframeTrack !== 'function') throw new Error(`Node ${params.nodeId} (${n.type}) is not animatable`);
      // Two args: field descriptor + the keyframe track. `field` is
      // {type:'PROPERTY',name} or {type:'INDEXED_ITEM',collection,index,field};
      // `track` is {keyframes:[{timelinePosition, value:{type,value}, easing?}]}.
      n.applyManualKeyframeTrack(coerce(params.field), coerce(params.track));
      return { success: true };
    }
    case 'remove_manual_keyframe_track': {
      const n = (await getNode(params.nodeId)) as any;
      // Removes by the same field descriptor apply took.
      n.removeManualKeyframeTrack(coerce(params.field));
      return { success: true };
    }
    case 'set_timeline_duration': {
      const n = (await getNode(params.nodeId)) as any;
      if (typeof n.setTimelineDuration !== 'function') throw new Error(`Node ${params.nodeId} (${n.type}) has no timeline`);
      // (timelineId, durationSeconds) — timelineId from get_animations timelines[].id.
      n.setTimelineDuration(params.timelineId, Number(params.duration));
      return { success: true };
    }
    case 'spring_to_normalized': {
      return plainData((figma as any).motion.physicalSpringToNormalized(coerce(params.spring)));
    }
    case 'get_library_usage': {
      const setOf = (mc: ComponentNode) => {
        try { const p = mc.parent; return p && p.type === 'COMPONENT_SET' ? { setKey: (p as ComponentSetNode).key, setName: p.name } : {}; } catch (e) { return {}; }
      };
      const breathe = createYieldClock();
      const styleIdProps = ['fillStyleId', 'strokeStyleId', 'effectStyleId', 'gridStyleId', 'textStyleId'];
      const batchResolveCap = typeof params.maxResolve === 'number' && params.maxResolve > 0 ? params.maxResolve : 1500;
      const t0 = Date.now();
      const TIME_BUDGET_MS = typeof params.timeBudgetMs === 'number' ? Math.min(45000, Math.max(1000, params.timeBudgetMs)) : 45000;  // stop well before the 60s WS timeout

      // Resume an in-progress scan, or start a new one (walk the tree ONCE and
      // cache node refs so later pages don't re-walk).
      let scanId: string;
      let scan: LibScan;
      const firstCall = !(typeof params.cursor === 'string' && params.cursor);
      if (!firstCall) {
        scanId = params.cursor;
        const existing = _libScans.get(scanId);
        if (!existing) {
          throw new Error(`get_library_usage: cursor '${scanId}' expired or unknown (the Figma plugin likely reloaded mid-scan). Restart the scan by calling again WITHOUT a cursor.`);
        }
        scan = existing;
      } else {
        const scope = params.scope === 'document' ? 'document' : 'page';
        const roots: BaseNode[] = scope === 'document' ? [...figma.root.children] : [figma.currentPage];
        const nodes: BaseNode[] = [];
        scanId = `libscan-${++_libScanSeq}`;
        scan = { roots, page: 0, node: 0, nodes, i: 0, scope, styleSeen: new Set<string>(), startedAt: Date.now() };
        _libScans.set(scanId, scan);
        // Prune: keep at most a few concurrent scans.
        if (_libScans.size > 4) { const oldest = _libScans.keys().next().value as string; if (oldest !== scanId) _libScans.delete(oldest); }
      }

      // variableLibraries — the ONLY item type whose source library FILENAME the
      // plugin API exposes. Cheap + complete; return on the first page only.
      let variableLibraries: Record<string, string[]> | undefined;
      if (firstCall) {
        variableLibraries = {};
        try {
          const cols = await (figma as any).teamLibrary.getAvailableLibraryVariableCollectionsAsync();
          for (const c of cols) (variableLibraries[c.libraryName] = variableLibraries[c.libraryName] || []).push(c.name);
        } catch (e) { /* teamLibrary unavailable */ }
      }

      // Collect layers for this window, a few seconds at a time, until every page is listed.
      if (scan.page < scan.roots.length) {
        const c = await scanRoots(scan.roots, (n) => { scan.nodes.push(n); }, {
          limit: createScanLimit(Math.min(SCAN_BUDGET_MS, TIME_BUDGET_MS)), yieldNow: createYieldClock(), page: scan.page, node: scan.node,
        });
        scan.page = c.page; scan.node = c.node;
      }

      // Process a batch window of the cached node list, bounded by resolve count
      // and wall-clock so one call never trips the timeout.
      const comps = new Map<string, { name: string; key: string; setKey?: string; setName?: string }>();
      const styles: Array<{ name: string; key: string; type: string }> = [];
      let resolves = 0, processed = 0;
      const nodes = scan.nodes;
      while (scan.i < nodes.length) {
        if (resolves >= batchResolveCap) break;
        if (Date.now() - t0 > TIME_BUDGET_MS) break;
        const n = nodes[scan.i] as any;
        scan.i++; processed++;
        for (const p of styleIdProps) {
          const id = n[p];
          if (id && typeof id === 'string' && !scan.styleSeen.has(id)) {
            scan.styleSeen.add(id);
            try { const st = await figma.getStyleByIdAsync(id); if (st && (st as any).remote) styles.push({ name: st.name, key: st.key, type: st.type }); } catch (e) {}
          }
        }
        if (n.type === 'INSTANCE') {
          try { const mc = await n.getMainComponentAsync(); resolves++; if (mc && (mc as any).remote && !comps.has(mc.key)) comps.set(mc.key, { name: mc.name, key: mc.key, ...setOf(mc) }); } catch (e) {}
        }
        if (processed % 20 === 0) await breathe();
      }
      const done = scan.i >= nodes.length && scan.page >= scan.roots.length;
      if (done) _libScans.delete(scanId);

      const out: any = {
        scope: scan.scope,
        complete: done,
        nextCursor: done ? null : scanId,   // loop until null → union is COMPLETE
        remoteComponents: [...comps.values()],                                   // key+name (+ the set of a variant), no source filename
        remoteStyles: styles,                                                    // key+name+type — no source filename
        progress: { scanned: scan.i, total: nodes.length, pages: scan.roots.length, pagesListed: scan.page },
        limitations: [
          "Not done until nextCursor is null — keep calling with cursor:nextCursor and UNION remoteComponents/remoteStyles by key across pages (items may repeat across pages).",
          "Source library FILENAMES are available ONLY for variables (variableLibraries, returned on the first page). For components/styles the plugin API exposes only key + name — NOT the source library file. Use the Figma REST API GET /v1/files/:key for that attribution.",
          "An item name may look path-like (e.g. 'header/status_bar') but that is the item's own name, not a library filename.",
          "variableLibraries lists ENABLED libraries only; a variable whose source library is disabled is not attributed.",
          "A cursor is invalidated if the Figma plugin reloads mid-scan — you'll get an explicit error to restart (never a silent partial).",
        ],
      };
      if (firstCall) out.variableLibraries = variableLibraries;
      return out;
    }
    case 'transform_group': {
      const ids = asIds(params.nodeIds);
      const nodes: SceneNode[] = [];
      for (const id of ids) nodes.push((await getNode(id)) as SceneNode);
      let parent: BaseNode & ChildrenMixin = figma.currentPage;
      if (params.parentId) {
        const p = await getNode(params.parentId);
        if (hasChildren(p)) parent = p;
      }
      const idx = typeof params.index === 'number' ? params.index : (parent as any).children.length;
      // modifiers is a required array (empty = plain transform group).
      const modifiers = params.transformModifiers ? coerce(params.transformModifiers) : [];
      const tg = (figma as any).transformGroup(nodes, parent, idx, modifiers);
      return { id: tg.id, name: tg.name, type: tg.type };
    }
    case 'run_script': {
      // Compile + run arbitrary JS inside the plugin sandbox. Trades
      // safety for throughput: scripts that loop over thousands of nodes
      // beat N MCP round-trips. Same trust level as any other write tool.
      //
      // Scope provided:
      //   args                — caller-supplied object/value
      //   figma               — Figma Plugin API
      //   serializeNode(n,o)  — same helper get_node uses
      //   coerce(v) / asIds(v)— sanitize string-ish inputs
      //   log(...args)        — collected, returned alongside result
      //   getNode(id)         — async lookup helper
      const code = String(params.code ?? '');
      // Inspect the submitted code and push back on patterns that would freeze
      // Figma's single main thread — with a message that teaches the better way.
      const rejection = inspectScript(code);
      if (rejection) {
        throw new Error(`run_script_rejected: ${rejection}`);
      }
      const scriptArgs = coerce(params.args);
      const logs: string[] = [];
      const log = (...a: unknown[]) => {
        const line = a.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(' ');
        logs.push(line);
        // Stream each line so the bridge holds it even if this script later
        // times out — a timed-out run_script otherwise loses all its logs (the
        // completing-late response is discarded), leaving the agent blind to
        // how far a partial mutation got.
        if (reqId) { try { figma.ui.postMessage({ kind: 'scriptLog', id: reqId, line }); } catch {} }
      };
      const t0 = Date.now();
      // This script's own pacing clock (starts "just yielded", so the first work
      // window is never charged a real, throttled yield). Concurrent scripts each
      // get their own, so they never disturb each other's pacing. The helpers the
      // script sees keep their documented signatures.
      const scriptYield = createYieldClock();
      const scriptForEachNode = (
        items: SceneNode[] | NodeQuery,
        each: (n: SceneNode, i: number) => unknown | Promise<unknown>,
        o?: { chunk?: number; budget?: number },
      ) => forEachNode(items, each, o, scriptYield);
      const scriptMapNodes = <T>(
        items: SceneNode[] | NodeQuery,
        each: (n: SceneNode, i: number) => T | Promise<T>,
        o?: { chunk?: number; budget?: number },
      ) => mapNodes(items, each, o, scriptYield);
      let result: unknown;
      try {
        // Injected scope carries the gentle bulk-iteration helpers so the safe
        // path is a one-liner (findNodes / forEachNode / mapNodes / yieldNow),
        // plus a fast getNode that won't hang on a removed id.
        const fn = new Function(
          'args', 'figma', 'serializeNode', 'coerce', 'asIds', 'log', 'getNode',
          'findNodes', 'forEachNode', 'mapNodes', 'yieldNow',
          `return (async () => { ${code} })()`,
        );
        result = await fn(
          scriptArgs, figma, serializeNode, coerce, asIds, log, getNode,
          findNodes, scriptForEachNode, scriptMapNodes, scriptYield,
        );
      } catch (err) {
        throw new Error(`run_script failed: ${(err as Error).message}`);
      }
      // Force serialization through JSON to surface non-JSON values early.
      let serialized: unknown;
      try {
        serialized = JSON.parse(JSON.stringify(result ?? null));
      } catch (err) {
        throw new Error(`run_script result not JSON-serializable: ${(err as Error).message}`);
      }
      return { result: serialized, logs, ms: Date.now() - t0 };
    }
    case 'set_buzz_asset_type': {
      const n = await getNode(params.nodeId);
      (figma as any).setBuzzAssetTypeForNode?.(n, params.assetType);
      return { success: true };
    }
    case 'get_buzz_asset_type': {
      const n = await getNode(params.nodeId);
      const t = (figma as any).getBuzzAssetTypeForNode?.(n);
      return { assetType: t ?? null };
    }
    case 'move_local_style': {
      if (params.folder !== undefined && params.folder !== null && params.folder !== '') {
        // Folder reorder: full '/'-delimited folder names; reference null -> first in parent.
        const folderFns: Record<string, string> = {
          PAINT: 'moveLocalPaintFolderAfter',
          TEXT: 'moveLocalTextFolderAfter',
          EFFECT: 'moveLocalEffectFolderAfter',
          GRID: 'moveLocalGridFolderAfter',
        };
        const st = String(params.styleType ?? '').toUpperCase();
        const ffn = (figma as any)[folderFns[st]];
        if (!folderFns[st]) throw new Error("move_local_style folder: 'styleType' (PAINT | TEXT | EFFECT | GRID) is required");
        if (typeof ffn !== 'function') throw new Error(`${folderFns[st]} is not available in this Figma editor/version`);
        ffn.call(figma, String(params.folder), params.afterFolder ? String(params.afterFolder) : null);
        return { success: true };
      }
      if (!params.styleId) throw new Error("move_local_style: provide 'styleId' (reorder a style) or 'folder' + 'styleType' (reorder a folder)");
      const s = await figma.getStyleByIdAsync(String(params.styleId));
      if (!s) throw new Error(`Style not found: ${params.styleId}`);
      const after = params.afterStyleId
        ? await figma.getStyleByIdAsync(String(params.afterStyleId))
        : null;
      const map: Record<string, string> = {
        PAINT: 'moveLocalPaintStyleAfter',
        TEXT: 'moveLocalTextStyleAfter',
        EFFECT: 'moveLocalEffectStyleAfter',
        GRID: 'moveLocalGridStyleAfter',
      };
      const fn = (figma as any)[map[s.type]];
      if (!fn) throw new Error(`No move function for style type ${s.type}`);
      fn(s, after);
      return { success: true };
    }
    case 'delete_style': {
      const s = await figma.getStyleByIdAsync(String(params.styleId));
      if (!s) throw new Error(`Style not found: ${params.styleId}`);
      s.remove();
      return { success: true };
    }

    // ---------- variants + paint variable binding ----------
    case 'combine_as_variants': {
      needs('combineAsVariants', 'variants');
      const ids: string[] = asIds(params.nodeIds);
      if (ids.length < 2) throw new Error('combine_as_variants: need ≥2 components');
      const comps: ComponentNode[] = [];
      for (const id of ids) {
        const n = await getNode(id);
        if (n.type !== 'COMPONENT') throw new Error(`Not a COMPONENT: ${id} (${n.type})`);
        comps.push(n as ComponentNode);
      }
      const parent = params.parentId
        ? (await getNode(params.parentId)) as BaseNode & ChildrenMixin
        : (comps[0].parent as BaseNode & ChildrenMixin) ?? figma.currentPage;
      const set = typeof params.index === 'number'
        ? figma.combineAsVariants(comps, parent, params.index)
        : figma.combineAsVariants(comps, parent);
      if (params.name) set.name = params.name;
      return { id: set.id, name: set.name, type: set.type };
    }
    case 'create_component_set': {
      needs('createComponent', 'components');
      const MAX_VARIANTS = 200;
      const axes = params.axes;
      if (!axes || typeof axes !== 'object' || Array.isArray(axes)) {
        throw new Error('create_component_set: axes must be an object like {Size: ["S","M"], State: ["default","hover"]}');
      }
      const axisNames = Object.keys(axes);
      if (axisNames.length < 1) throw new Error('create_component_set: axes needs at least one axis');
      let total = 1;
      for (const a of axisNames) {
        if (!a || /[,=]/.test(a)) throw new Error(`create_component_set: axis name "${a}" must be non-empty and may not contain "," or "="`);
        const vals = axes[a];
        if (!Array.isArray(vals) || vals.length < 1) throw new Error(`create_component_set: axis "${a}" needs at least one value`);
        const seen = new Set<string>();
        for (const v of vals) {
          if (typeof v !== 'string' || !v || /[,=]/.test(v)) {
            throw new Error(`create_component_set: value ${JSON.stringify(v)} on axis "${a}" must be a non-empty string without "," or "="`);
          }
          if (seen.has(v)) throw new Error(`create_component_set: duplicate value "${v}" on axis "${a}"`);
          seen.add(v);
        }
        total *= vals.length;
        if (total > MAX_VARIANTS) {
          throw new Error(`too_many_variants: the axes make more than ${MAX_VARIANTS} combinations. Split the matrix or build the set in two steps.`);
        }
      }
      const gap = typeof params.gap === 'number' ? params.gap : 16;

      let template: SceneNode | null = null;
      if (params.template) {
        const t = await getNode(params.template);
        if (t.type === 'COMPONENT_SET') throw new Error('create_component_set: template cannot be a COMPONENT_SET');
        if (t.type === 'INSTANCE') throw new Error('create_component_set: template is an INSTANCE; detach_instance it first or pass its main component');
        if (t.parent && t.parent.type === 'COMPONENT_SET') throw new Error('create_component_set: template is already a variant inside a set; clone it out first');
        if (t.type === 'PAGE' || t.type === 'DOCUMENT') throw new Error(`create_component_set: template cannot be a ${t.type}`);
        template = t as SceneNode;
      }
      let parent: BaseNode & ChildrenMixin = figma.currentPage;
      if (params.parentId) {
        const p = await getNode(params.parentId);
        if (!hasChildren(p)) throw new Error(`Parent ${params.parentId} cannot contain children`);
        parent = p;
      } else if (template && template.parent && hasChildren(template.parent)) {
        parent = template.parent;
      }

      // Cartesian product, last axis varying fastest.
      let current: string[][] = [[]];
      for (const a of axisNames) {
        const next: string[][] = [];
        for (const c of current) for (const v of axes[a] as string[]) next.push([...c, v]);
        current = next;
      }
      const cols = (axes[axisNames[axisNames.length - 1]] as string[]).length;

      const created: ComponentNode[] = [];
      try {
        for (const combo of current) {
          let comp: ComponentNode;
          if (template) {
            const copy = template.clone();
            comp = copy.type === 'COMPONENT' ? copy : figma.createComponentFromNode(copy);
          } else {
            comp = figma.createComponent();
          }
          created.push(comp);
          if (comp.parent !== parent) parent.appendChild(comp);
          comp.name = combo.map((v, i) => `${axisNames[i]}=${v}`).join(', ');
        }
        const w = created[0].width;
        const h = created[0].height;
        let originX: number;
        let originY: number;
        if (typeof params.x === 'number') originX = params.x;
        else if (template) originX = template.x + template.width + 80;
        else originX = parent.type === 'PAGE' ? Math.round(figma.viewport.center.x - (cols * (w + gap)) / 2) : 0;
        if (typeof params.y === 'number') originY = params.y;
        else if (template) originY = template.y;
        else originY = parent.type === 'PAGE' ? Math.round(figma.viewport.center.y - h / 2) : 0;
        created.forEach((c, n) => {
          c.x = originX + (n % cols) * (c.width + gap);
          c.y = originY + Math.floor(n / cols) * (c.height + gap);
        });
        const set = figma.combineAsVariants(created, parent);
        set.name = params.name ? String(params.name) : 'Component set';
        return {
          id: set.id,
          name: set.name,
          type: set.type,
          variantCount: created.length,
          variants: created.map((c) => ({ id: c.id, name: c.name })),
        };
      } catch (err) {
        for (const c of created) {
          try { c.remove(); } catch (_) { /* already gone */ }
        }
        throw err;
      }
    }
    case 'bind_paint_to_variable': {
      const node = await getNode(params.nodeId);
      const sn = node as any;
      const paintField: 'fills' | 'strokes' = params.paintField === 'strokes' ? 'strokes' : 'fills';
      if (!(paintField in node)) throw new Error(`Node ${node.type} has no ${paintField}`);
      const v = await bindVariableOrNull(params);
      const arr = sn[paintField];
      if (arr === figma.mixed) throw new Error(`${paintField} is mixed; specify a single paint by re-setting`);
      const paints = arr as Paint[];
      const idx = typeof params.paintIndex === 'number' ? params.paintIndex : 0;
      if (idx < 0 || idx >= paints.length) throw new Error(`paintIndex ${idx} out of range (have ${paints.length})`);
      const field = (params.field ?? 'color') as VariableBindablePaintField;
      const updated = figma.variables.setBoundVariableForPaint(paints[idx] as SolidPaint, field, v);
      const next = paints.slice();
      next[idx] = updated;
      sn[paintField] = next;
      return { success: true, paintIndex: idx, field, unbound: v === null };
    }

    // ---------- text range ----------
    case 'set_text_range_property': {
      const n = await getNode(params.nodeId);
      if (n.type !== 'TEXT') throw new Error(`Not a TEXT node: ${params.nodeId}`);
      const t = n as TextNode;
      const start = Math.max(0, Math.min(t.characters.length, Number(params.start)));
      const end = Math.max(start, Math.min(t.characters.length, Number(params.end)));
      const prop = String(params.property);
      const value = coerce(params.value);
      // Range setters require the relevant fonts loaded.
      const fonts: FontNameInput[] = t.getRangeAllFontNames(start, end);
      // Setting fontName on a range: the TARGET font must be loaded too
      // (style may be omitted / variationSettings given — variable fonts).
      if (prop === 'fontName' && value && typeof value === 'object') {
        const target: any = { family: String((value as any).family) };
        if ((value as any).style !== undefined && (value as any).style !== null) target.style = String((value as any).style);
        fonts.push(target);
      }
      if (prop === 'textWrapStyle') assertTextWrapStyle(value);
      const setter = `setRange${prop[0].toUpperCase()}${prop.slice(1)}` as keyof TextNode;
      const fn = (t as any)[setter];
      if (typeof fn !== 'function') throw new Error(`Unsupported text range property: ${prop}`);
      const val = prop === 'fills' ? paintsFromInput(value) : TEXT_DETAIL_PROPS.has(prop) ? normalizeTextDetailValue(prop, value) : value;
      await withFonts(fonts, () => (fn as Function).call(t, start, end, val));
      return { success: true };
    }
  }
}

function clampDepth(d: number | undefined): number {
  if (d === undefined) return 3;
  if (d === -1) return Number.POSITIVE_INFINITY;
  if (d < 1) return 1;
  return Math.floor(d);
}

function serializeOptsFrom(params: any, maxDepth: number, override: Partial<SerializeOpts> = {}): SerializeOpts {
  const preset = params.detail === 'lean' ? DETAIL_LEAN : params.detail === 'standard' ? DETAIL_STANDARD : undefined;
  const properties = Array.isArray(params.properties) && params.properties.length
    ? new Set<string>(params.properties)
    : preset ? new Set<string>(preset) : undefined;
  // Node budget: caller may pass maxNodes; 0 / negative means unbounded
  // (explicit opt-out). Omitted → DEFAULT_READ_NODE_BUDGET so a fat
  // selection can't run for minutes and trip the caller's watchdog.
  const maxNodes = params.maxNodes;
  const budget = maxNodes === 0 || (typeof maxNodes === 'number' && maxNodes < 0)
    ? undefined
    : { remaining: typeof maxNodes === 'number' ? maxNodes : DEFAULT_READ_NODE_BUDGET } as { remaining: number; bytes?: number; stubBytes?: number; cutBySize?: boolean };
  // Byte-aware budget: the bridge refuses a read over its cap (read_too_large) only after the
  // whole walk and transfer. Spending the cap as the walk goes lets one call return a truncated
  // tree (collapsed stubs, truncated:true) instead of an error plus a retry. 80 % for full
  // nodes, 10 % for stubs, the rest is slack for the envelope and parent info.
  const cap = params.__capBytes;
  if (budget && typeof cap === 'number' && cap > 0) {
    budget.bytes = Math.floor(cap * 0.8);
    budget.stubBytes = Math.floor(cap * 0.1);
  }
  return {
    depth: 0,
    maxDepth,
    includeChildren: params.includeChildren !== false,
    includePluginData: !!params.includePluginData,
    pluginDataKeys: params.pluginDataKeys,
    includeBoundVariables: !!params.includeBoundVariables,
    properties,
    includeParent: !!params.includeParent,
    stubs: params.stubs === true,
    budget,
    ...override,
  };
}

// A read cut by the size cap tells the agent what happened and what to do (on the first node
// returned; the cut nodes themselves carry truncated:true + truncatedReason:'size').
function noteIfCut<T>(opts: SerializeOpts, result: T): T {
  if (opts.budget && opts.budget.cutBySize) {
    const first: any = Array.isArray(result) ? result[0] : result;
    if (first && typeof first === 'object') {
      first.sizeNote = 'Cut at the read size cap: nodes with truncated:true + truncatedReason:\'size\' list their children as stubs (id, name, type, childCount). ' +
        'Read a stub with get_node, or re-read with detail:\'lean\' (names and structure) or \'standard\' to fit more nodes.';
    }
  }
  return result;
}

// Trim a serialized tree by node type / name regex post-walk. Cheaper to
// keep these out of serializeNode (which doesn't know about scope-wide
// filters). Only used by get_page / get_document for now.
function applyTreeFilters(tree: any, params: any): any {
  const types: string[] | null = Array.isArray(params.nodeTypes) && params.nodeTypes.length ? params.nodeTypes : null;
  const nameRx: RegExp | null = params.nameFilter ? new RegExp(params.nameFilter, 'i') : null;
  if (!types && !nameRx) return tree;
  const matches = (n: any) =>
    (!types || types.includes(n.type)) && (!nameRx || nameRx.test(n.name));
  function prune(n: any): any | null {
    const kids: any[] = Array.isArray(n.children)
      ? n.children.map(prune).filter((x: any) => x !== null)
      : [];
    if (matches(n) || kids.length) {
      return { ...n, children: kids };
    }
    return null;
  }
  return prune(tree) ?? { ...tree, children: [] };
}

function countNodes(p: PageNode): number {
  // Top-level children only. Deep-walking every page on a large file is
  // both slow and pointless for a summary call like get_document.
  return 'children' in p ? p.children.length : 0;
}

// ---- grip:scan begin (self-contained: src/bridge/test/scan-limits.mjs evaluates this block from code.js) ----
// No single call walks the whole file. Every scan that can grow with the file goes through here:
// it yields, stops on a time budget, and says where to resume.
const SCAN_BUDGET_MS = 8000;   // under every bridge budget, so a scan never ends as a timeout
const SCAN_CHECK_EVERY = 256;
const SCAN_PAGE_RELEASE_MS = 100;   // a page that held the thread this long is followed by a real release

interface ScanLimit { deadline: number; over(): boolean }
function createScanLimit(budgetMs: number = SCAN_BUDGET_MS, now: () => number = Date.now): ScanLimit {
  const deadline = now() + budgetMs;
  return { deadline, over: () => now() > deadline };
}

interface ScanResult { done: boolean; page: number; node: number; scanned: number; stopped?: 'time' | 'visitor' }
interface ScanOpts {
  types?: string[] | null;
  limit: ScanLimit;
  yieldNow: () => Promise<void>;
  page?: number;   // resume: index into roots
  node?: number;   // resume: nodes of that root already visited
}

// Visit every node under each root (the root itself excluded), one root (page) at a time. With
// `types` the native typed index is used; it is one uninterruptible call per root, so the budget
// acts between roots and while visiting. Otherwise an iterative walk. `visit` returns 'stop' to
// end early (the cursor then points after that node). Every call makes progress.
async function scanRoots(roots: BaseNode[], visit: (n: any) => unknown, opts: ScanOpts): Promise<ScanResult> {
  let pi = Math.max(0, opts.page ?? 0);
  let skip = Math.max(0, opts.node ?? 0);
  let scanned = 0;
  let heldSince = Date.now();
  for (; pi < roots.length; pi++, skip = 0) {
    const root = roots[pi] as any;
    // Give the thread back between pages. Quick pages are batched: a backgrounded plugin's
    // timers are slowed to about a second each, which would cost more than the pages do.
    if (Date.now() - heldSince >= SCAN_PAGE_RELEASE_MS) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      heldSince = Date.now();
    }
    if (root.type === 'PAGE' && root.loadAsync) await root.loadAsync();
    await opts.yieldNow();
    let list: any[] | null = null;
    if (opts.types && opts.types.length && typeof root.findAllWithCriteria === 'function') {
      try { list = root.findAllWithCriteria({ types: opts.types }); } catch { list = null; }
    }
    let index = 0;
    const stack: any[] = [];
    if (!list) { const kids = root.children || []; for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]); }
    for (;;) {
      let n: any;
      if (list) { if (index >= list.length) break; n = list[index]; }
      else {
        if (!stack.length) break;
        n = stack.pop();
        const kids = n.children;
        if (kids) for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
      }
      if (index < skip) { index++; continue; }
      if (scanned > 0 && (scanned & (SCAN_CHECK_EVERY - 1)) === 0) {
        if (opts.limit.over()) return { done: false, page: pi, node: index, scanned, stopped: 'time' };
        await opts.yieldNow();
      }
      index++;
      scanned++;
      if (visit(n) === 'stop') return { done: false, page: pi, node: index, scanned, stopped: 'visitor' };
    }
    if (pi + 1 < roots.length && opts.limit.over()) return { done: false, page: pi + 1, node: 0, scanned, stopped: 'time' };
  }
  return { done: true, page: roots.length, node: 0, scanned };
}

// The document as a scope is a whole-file scan by another name.
function refuseDocument(n: { type: string }): void {
  if (n.type === 'DOCUMENT') {
    throw new Error('whole_file_scan_refused: the document id is not a scope. Name a page or a frame (list_pages shows the pages), or search several pages in pieces with search_nodes {pageIds:[...]} or allPages:true.');
  }
}

// What a partial scan tells the agent: what was covered, what is left and how to continue.
function scanReport(roots: Array<{ id: string; name: string; type: string }>, r: ScanResult): Record<string, unknown> {
  if (r.done) return {};
  const left = roots.slice(r.page);
  const cursor = `pageCursor=${r.page}${r.node ? ` nodeCursor=${r.node}` : ''}`;
  return {
    partial: true,
    nextPageCursor: r.page,
    ...(r.node ? { nextNodeCursor: r.node } : {}),
    pages: { total: roots.length, searchedThrough: r.page, complete: false, remaining: left.slice(0, 25).map((p) => ({ id: p.id, name: p.name })), remainingCount: left.length },
    hint: `Not everything was searched (${left.length} left, listed in pages.remaining). Call again with the same arguments and ${cursor} to continue, or name a narrower scope.`,
  };
}
// ---- grip:scan end ----

function walk(root: BaseNode, fn: (n: BaseNode) => void) {
  fn(root);
  if (hasChildren(root)) {
    for (const c of root.children) walk(c, fn);
  }
}

// Figma calls that search the whole file in one native step: they cannot be paced or interrupted.
function requireWholeFile(params: any, tool: string, instead: string): void {
  if (params.wholeFile === true) return;
  throw new Error(`whole_file_scan_refused: ${tool} searches the whole file in one Figma call that cannot be interrupted and can freeze a big file for minutes. Prefer ${instead}. If you really need every page, pass wholeFile:true.`);
}

// Pages named by the caller, by id or by name (exact, else ignoring case). Two pages can share a name: both count.
function pagesNamed(wanted: string[]): PageNode[] {
  const all = figma.root.children;
  const out: PageNode[] = [];
  for (const w of wanted) {
    let hit = all.filter((p) => p.id === w || p.name === w);
    if (!hit.length) hit = all.filter((p) => p.name.trim().toLowerCase() === w.trim().toLowerCase());
    if (!hit.length) throw new Error(`Page not found: "${w}". Pages are: ${all.slice(0, 40).map((p) => `"${p.name}"`).join(', ')}${all.length > 40 ? `, and ${all.length - 40} more (list_pages)` : ''}`);
    for (const p of hit) if (out.indexOf(p) < 0) out.push(p);
  }
  return out;
}

// The roots a scan covers: scope (subtree) > pages (names or ids) > pageIds > pageId > allPages > current page.
async function scanRootsFor(params: any): Promise<BaseNode[]> {
  if (params.scope) { const n = await getNode(params.scope); refuseDocument(n); return [n]; }
  if (Array.isArray(params.pages) && params.pages.length) return pagesNamed(params.pages.map(String));
  const ids: string[] = Array.isArray(params.pageIds) && params.pageIds.length ? params.pageIds.map(String) : params.pageId ? [String(params.pageId)] : [];
  if (ids.length) {
    const out: BaseNode[] = [];
    for (const id of ids) {
      const n = await getNode(id);
      if (n.type !== 'PAGE') throw new Error(`Not a page: ${id}`);
      out.push(n);
    }
    return out;
  }
  if (params.allPages) return [...figma.root.children];
  return [figma.currentPage];
}

// One part of a variable value (a color, an opacity, or the whole value):
// alias → {aliasOf}, RGB(A) → {hex, opacity}, anything else as-is.
function serializeVarPart(raw: any): any {
  if (raw && typeof raw === 'object') {
    if (raw.type === 'VARIABLE_ALIAS') return { aliasOf: raw.id };
    if ('r' in raw) return { hex: rgbToHex(raw.r, raw.g, raw.b), opacity: raw.a ?? 1 };
  }
  return raw;
}

function serializeVarValues(v: Variable): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [modeId, raw] of Object.entries(v.valuesByMode)) {
    if (v.resolvedType === 'COLOR' && raw && typeof raw === 'object' && 'color' in (raw as any) && 'opacity' in (raw as any)) {
      const c = raw as VariableComposedColor;
      out[modeId] = { color: serializeVarPart(c.color), opacity: serializeVarPart(c.opacity) };
    } else if (v.resolvedType === 'EASING' && raw && typeof raw === 'object' && (raw as any).type !== 'VARIABLE_ALIAS') {
      // MotionEasing → plain JSON ({type, easingFunctionCubicBezier?, easingFunctionSpring?}).
      out[modeId] = plainData(raw);
    } else {
      out[modeId] = serializeVarPart(raw);
    }
  }
  return out;
}

// A variable value by shape (no resolvedType needed): composed color, MotionEasing, alias or RGB(A).
function serializeOneVarValue(raw: any): any {
  if (raw && typeof raw === 'object') {
    if ('color' in raw && 'opacity' in raw) return { color: serializeVarPart(raw.color), opacity: serializeVarPart(raw.opacity) };
    if (raw.type !== 'VARIABLE_ALIAS' && MOTION_EASING_TYPES.has(raw.type)) return plainData(raw);
  }
  return serializeVarPart(raw);
}

// Extension info for a variable collection (ExtendedVariableCollection): isExtension is always
// present; extended collections add parent/root ids and variableOverrides
// ({variableId: {extendedModeId: value}}) in the same value shapes get_variables emits.
function serializeCollectionExtension(c: any): Record<string, any> {
  if (!c?.isExtension) return { isExtension: false };
  const overrides: Record<string, Record<string, any>> = {};
  for (const [variableId, byMode] of Object.entries(c.variableOverrides ?? {})) {
    const m: Record<string, any> = {};
    for (const [modeId, val] of Object.entries(byMode as Record<string, unknown>)) m[modeId] = serializeOneVarValue(val);
    overrides[variableId] = m;
  }
  return {
    isExtension: true,
    parentVariableCollectionId: c.parentVariableCollectionId,
    rootVariableCollectionId: c.rootVariableCollectionId,
    variableOverrides: overrides,
  };
}

const MOTION_EASING_TYPES = new Set([
  'EASE_IN', 'EASE_OUT', 'EASE_IN_AND_OUT', 'LINEAR', 'EASE_IN_BACK', 'EASE_OUT_BACK',
  'EASE_IN_AND_OUT_BACK', 'CUSTOM_CUBIC_BEZIER', 'GENTLE', 'QUICK', 'BOUNCY', 'SLOW',
  'CUSTOM_SPRING', 'HOLD',
]);

// EASING variable value -> MotionEasing. Accepts a bare type name ('EASE_IN'), the
// full Figma shape, or flat shorthands for the custom curves:
//   {type:'CUSTOM_CUBIC_BEZIER', x1,y1,x2,y2}   (or easingFunctionCubicBezier:{x1,y1,x2,y2})
//   {type:'CUSTOM_SPRING', bounce}              (or easingFunctionSpring:{bounce})
function toMotionEasing(raw: any): MotionEasing {
  const v = coerce<any>(raw);
  const obj = typeof v === 'string' ? { type: v } : v;
  if (!obj || typeof obj !== 'object' || typeof obj.type !== 'string') {
    throw new Error('EASING value expects a type name or {type, easingFunctionCubicBezier?, easingFunctionSpring?} — type one of ' + Array.from(MOTION_EASING_TYPES).join('|'));
  }
  if (!MOTION_EASING_TYPES.has(obj.type)) throw new Error(`Unknown easing type '${obj.type}' — one of ${Array.from(MOTION_EASING_TYPES).join('|')}`);
  const out: any = { type: obj.type };
  if (obj.type === 'CUSTOM_CUBIC_BEZIER') {
    const b = obj.easingFunctionCubicBezier ?? obj;
    const nums = [b.x1, b.y1, b.x2, b.y2].map(Number);
    if (nums.some((n) => !Number.isFinite(n))) throw new Error('CUSTOM_CUBIC_BEZIER needs numeric x1, y1, x2, y2 (or easingFunctionCubicBezier:{x1,y1,x2,y2})');
    out.easingFunctionCubicBezier = { x1: nums[0], y1: nums[1], x2: nums[2], y2: nums[3] };
  } else if (obj.type === 'CUSTOM_SPRING') {
    const sp = obj.easingFunctionSpring ?? obj;
    const bounce = Number(sp.bounce);
    if (!Number.isFinite(bounce)) throw new Error('CUSTOM_SPRING needs a numeric bounce 0..1 (or easingFunctionSpring:{bounce})');
    out.easingFunctionSpring = { bounce };
  }
  return out as MotionEasing;
}

// TIMING variable value -> number of SECONDS (Motion durations are in seconds
// everywhere in the Plugin API; the typings don't state a unit for TIMING variables).
function toTimingSeconds(raw: any): number {
  const n = Number(coerce<any>(raw));
  if (!Number.isFinite(n) || n < 0) throw new Error('TIMING value expects a finite, non-negative number of seconds');
  return n;
}

// SLOT property settings -> SlotSettings. Validates known keys only; min/maxChildren
// accept null to clear a limit. Unknown keys are rejected so typos don't no-op silently.
function toSlotSettings(raw: unknown): SlotSettings {
  const v = coerce<any>(raw);
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('slotSettings expects an object: {minChildren?, maxChildren?, stretchChildOnInsert?, displayEmptyByDefault?, allowPreferredValuesOnly?}');
  const out: SlotSettings = {};
  for (const [k, val] of Object.entries(v)) {
    if (k === 'stretchChildOnInsert' || k === 'displayEmptyByDefault' || k === 'allowPreferredValuesOnly') {
      if (typeof val !== 'boolean') throw new Error(`slotSettings.${k} must be a boolean`);
      out[k] = val;
    } else if (k === 'minChildren' || k === 'maxChildren') {
      if (val !== null && (typeof val !== 'number' || !Number.isInteger(val) || val < 0)) throw new Error(`slotSettings.${k} must be a non-negative integer or null`);
      out[k] = val as number | null;
    } else {
      throw new Error(`Unknown slotSettings key '${k}' — allowed: minChildren, maxChildren, stretchChildOnInsert, displayEmptyByDefault, allowPreferredValuesOnly`);
    }
  }
  return out;
}

// Index list for table/grid reorder (accepts a JSON-stringified array).
function asIndexList(v: unknown, label: string): number[] {
  const a = coerce<unknown>(v);
  const list = Array.isArray(a) ? a : (typeof a === 'number' ? [a] : null);
  if (!list || !list.length || list.some((x) => typeof x !== 'number' || !Number.isInteger(x) || x < 0)) {
    throw new Error(`${label} must be a non-empty array of non-negative integers`);
  }
  return list as number[];
}

function bytesToString(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

function bytesToBase64(bytes: Uint8Array): string {
  return figma.base64Encode(bytes);
}

function base64ToBytes(b64: string): Uint8Array {
  // Strip data: URI prefix if present.
  const clean = b64.includes(',') ? b64.slice(b64.indexOf(',') + 1) : b64;
  return figma.base64Decode(clean);
}

// Measurements as plain data: Figma's objects hold live nodes, which cannot be sent to the bridge.
function measurementData(m: Measurement) {
  const end = (e: Measurement['start']) => ({ nodeId: e.node.id, nodeName: e.node.name, side: e.side });
  return { id: m.id, start: end(m.start), end: end(m.end), offset: m.offset, freeText: m.freeText };
}

// FigJam pages answer a read with an empty list and have no function to add one.
function measurable(page: PageNode): PageNode {
  if (typeof page.addMeasurement !== 'function') throw new Error('measurements_unavailable: this Figma editor has no measurements (they exist in design files only).');
  return page;
}

function measurementOptions(params: any): { offset?: MeasurementOffset; freeText?: string } {
  const offset = coerce<MeasurementOffset | undefined>(params.offset);
  return { ...(offset !== undefined ? { offset } : {}), ...(params.freeText !== undefined ? { freeText: String(params.freeText) } : {}) };
}

function pageOf(n: BaseNode | null): PageNode | null {
  let cur: BaseNode | null = n;
  while (cur && cur.type !== 'PAGE') cur = cur.parent ?? null;
  return cur as PageNode | null;
}

// keepPage:true on set_selection / scroll_to: never switch the file's current
// page (another agent, or the user, may be working there). Throws a clear,
// typed error naming the page the nodes are on.
function assertOnCurrentPage(nodes: SceneNode[], method: string): void {
  const off = nodes.filter((n) => pageOf(n) !== figma.currentPage);
  if (!off.length) return;
  const pg = pageOf(off[0]);
  throw new Error(
    `node_on_other_page: ${method} with keepPage:true will not switch pages, but ${off.length} node(s) ` +
      `(e.g. ${off[0].id}) are on page "${pg?.name ?? '?'}" (${pg?.id ?? '?'}), not the current page ` +
      `"${figma.currentPage.name}" (${figma.currentPage.id}). Omit keepPage to switch, or pass only nodes on the current page.`,
  );
}

// A page addressed by id WITHOUT making it current: validate + load its content
// (dynamic-page access needs loadAsync before reading or appending).
async function loadedPage(pageId: string): Promise<PageNode> {
  const n = await getNode(String(pageId));
  if (n.type !== 'PAGE') throw new Error(`Not a page: ${pageId}`);
  await (n as PageNode).loadAsync();
  return n as PageNode;
}

// Some MCP clients JSON-stringify object/array args when the JSON Schema
// is permissive (e.g. `z.any()` → `{}`). Tolerate that universally by
// auto-parsing strings that look like JSON containers. Pass-through for
// values that are already objects/arrays, and for strings that aren't
// JSON (so legit string values aren't corrupted).
function coerce<T = unknown>(v: unknown): T {
  if (typeof v !== 'string') return v as T;
  const s = v.trim();
  if (!s) return v as T;
  const first = s.charCodeAt(0);
  // 0x7B = '{', 0x5B = '['
  if (first !== 0x7b && first !== 0x5b) return v as T;
  try { return JSON.parse(v) as T; } catch { return v as T; }
}

// Coerce + validate an array-of-strings input (e.g. `nodeIds`). Tolerates
// JSON-stringified arrays from permissive clients.
function asIds(v: unknown): string[] {
  const coerced = coerce<unknown>(v);
  if (!Array.isArray(coerced)) return [];
  return coerced.filter((x): x is string => typeof x === 'string');
}

// bind_to_variable: `unbind:true` or `variableId:null` clears the field's binding
// (Figma passes null to setBoundVariable*). Since Plugin API update 143 a null on
// an effect or layout grid clears only that field, not every binding on the item.
async function bindVariableOrNull(params: any): Promise<Variable | null> {
  if (params.unbind === true || params.variableId === null) return null;
  const v = await figma.variables.getVariableByIdAsync(params.variableId);
  if (!v) throw new Error(`Variable not found: ${params.variableId}`);
  return v;
}

// ---------- property setter ----------

// Properties grouped by validation rule. A "passthrough" prop means we
// trust the agent's value shape and just assign — Figma will throw on
// invalid input and we surface that error verbatim. The point of grouping
// is just to give precise "not supported" errors per node type.
const NUMERIC_PROPS = new Set([
  'opacity', 'x', 'y', 'rotation', 'strokeWeight', 'strokeMiterLimit',
  'strokeTopWeight', 'strokeRightWeight', 'strokeBottomWeight', 'strokeLeftWeight',
  'cornerRadius', 'cornerSmoothing',
  'topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'itemSpacing', 'counterAxisSpacing',
  'layoutGrow', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight',
  'paragraphSpacing', 'paragraphIndent',
  'arcStartingAngle', 'arcEndingAngle', 'arcInnerRadius',
  // CSS-grid auto-layout (container + child).
  'gridRowCount', 'gridColumnCount', 'gridRowGap', 'gridColumnGap',
  'gridRowSpan', 'gridColumnSpan', 'gridRowAnchorIndex', 'gridColumnAnchorIndex',
]);
const BOOL_PROPS = new Set([
  'visible', 'locked', 'isMask', 'clipsContent', 'expanded',
  'itemReverseZIndex', 'strokesIncludedInLayout',
  'svgOutlineText', 'svgIdAttribute', 'svgSimplifyStroke',
  'constrainProportions',
]);
// Strings/enums/objects we just assign as-is.
const PASSTHROUGH_PROPS = new Set([
  'name', 'blendMode',
  'strokeAlign', 'strokeJoin', 'strokeCap', 'dashPattern',
  'layoutMode', 'layoutWrap', 'layoutAlign', 'layoutPositioning',
  'layoutSizingHorizontal', 'layoutSizingVertical',
  'primaryAxisSizingMode', 'counterAxisSizingMode',
  'primaryAxisAlignItems', 'counterAxisAlignItems',
  'constraints', 'exportSettings', 'overflowDirection',
  'textAlignHorizontal', 'textAlignVertical', 'textCase', 'textDecoration',
  'textAutoResize', 'lineHeight', 'letterSpacing', 'hyperlink', 'listOptions',
  'fillStyleId', 'strokeStyleId', 'effectStyleId', 'gridStyleId', 'textStyleId',
  'componentProperties', 'overrides',
  // CSS-grid auto-layout: track-size arrays + enums (assigned as-is).
  'gridColumnSizes', 'gridRowSizes', 'gridAutoTracks', 'gridItemsPositioning',
  'gridChildHorizontalAlign', 'gridChildVerticalAlign',
  // Figma Draw dynamic strokes (brush/variable-width profiles, assigned as-is).
  'complexStrokeProperties', 'variableWidthStrokeProperties',
  // 3D transforms (beta, Plugin API update 142): transform3d {type:'FIXED_ORDER'|'NONE',...},
  // transformOrigin {x:{unit,value}, y:{unit,value}}, scene3d {perspective, preserve3d, visible?} | null.
  'transform3d', 'transformOrigin', 'scene3d',
]);

async function applyProperty(node: SceneNode, property: string, value: any) {
  const sn = node as any;
  const requireText = () => {
    if (node.type !== 'TEXT') throw new Error(`Property '${property}' requires TEXT node`);
  };
  const not = (msg: string): never => {
    throw new Error(`Property '${property}' not supported on node type ${node.type}: ${msg}`);
  };
  const must = (cond: boolean, msg: string) => { if (!cond) not(msg); };

  if (await applyDevPageComponentProperty(node, property, value)) return;

  switch (property) {
    case 'width': {
      must('resize' in node, 'cannot resize');
      const h = 'height' in node ? sn.height : 1;
      sn.resize(Number(value), h);
      return;
    }
    case 'height': {
      must('resize' in node, 'cannot resize');
      const w = 'width' in node ? sn.width : 1;
      sn.resize(w, Number(value));
      return;
    }
    case 'characters': {
      requireText();
      const t = node as TextNode;
      const fn = t.fontName === figma.mixed ? { family: 'Inter', style: 'Regular' } : t.fontName;
      await withFonts([fn as FontName], () => { t.characters = String(value); });
      return;
    }
    // Style-id props are READ-ONLY under documentAccess:dynamic-page — a plain
    // `node.fillStyleId = x` throws ("Use setFillStyleIdAsync instead"). Route
    // through the async setter (with sync fallback for non-dynamic-page), matching
    // apply_style. Covers set_node_property / map_nodes {set} / create_tree props.
    case 'fillStyleId':
    case 'strokeStyleId':
    case 'effectStyleId':
    case 'gridStyleId':
    case 'textStyleId': {
      must(property in sn, `no ${property} on this node`);
      const sid = value == null ? '' : String(value);
      const setter = `set${property.charAt(0).toUpperCase()}${property.slice(1)}Async`;
      if (setter in sn) await sn[setter](sid);
      else sn[property] = sid;
      return;
    }
    case 'fontName':
    case 'fontFamily':
    case 'fontWeight': {
      requireText();
      const t = node as TextNode;
      let fn: FontName;
      if (property === 'fontName' && value && typeof value === 'object') {
        // FontNameInput: style optional (Figma resolves the closest named
        // instance), variationSettings optional (variable-font axes).
        const v = coerce<any>(value);
        const input: any = { family: String(v.family) };
        if (v.style !== undefined && v.style !== null) input.style = String(v.style);
        if (v.variationSettings && typeof v.variationSettings === 'object') input.variationSettings = v.variationSettings;
        await withFonts([input], () => { (t as any).fontName = input; });
        return;
      } else {
        const cur = t.fontName === figma.mixed ? { family: 'Inter', style: 'Regular' } : (t.fontName as FontName);
        fn = property === 'fontFamily'
          ? { family: String(value), style: cur.style }
          : { family: cur.family, style: String(value) };
      }
      await withFonts([fn], () => { t.fontName = fn; });
      return;
    }
    case 'textWrapStyle': {
      requireText();
      const t = node as TextNode;
      assertTextWrapStyle(value);
      // The setter needs every font in the node loaded.
      await withFonts(textNodeFonts(t), () => { (t as any).textWrapStyle = value; });
      return;
    }
    case 'leadingTrim':
    case 'listSpacing':
    case 'hangingPunctuation':
    case 'hangingList':
    case 'textDecorationStyle':
    case 'textDecorationOffset':
    case 'textDecorationThickness':
    case 'textDecorationColor':
    case 'textDecorationSkipInk': {
      requireText();
      const t = node as TextNode;
      const val = normalizeTextDetailValue(property, value);
      // These setters require every font in the node loaded.
      await withFonts(textNodeFonts(t), () => { (t as any)[property] = val; });
      return;
    }
    case 'fontSize': {
      requireText();
      const t = node as TextNode;
      const fn = t.fontName === figma.mixed ? { family: 'Inter', style: 'Regular' } : (t.fontName as FontName);
      await withFonts([fn], () => { t.fontSize = Number(value); });
      return;
    }
    case 'fills': {
      must(hasFills(node), 'no fills');
      const fp = paintsFromInput(value);
      // PATTERN paints can only be set via the async setter (it loads the pattern's source
      // node first); a plain assignment throws. Other paints keep the sync path unchanged.
      if (fp.some((x) => x.type === 'PATTERN') && typeof sn.setFillsAsync === 'function') await sn.setFillsAsync(fp);
      else sn.fills = fp;
      return;
    }
    case 'strokes': {
      must(hasStrokes(node), 'no strokes');
      const sp = paintsFromInput(value);
      if (sp.some((x) => x.type === 'PATTERN') && typeof sn.setStrokesAsync === 'function') await sn.setStrokesAsync(sp);
      else sn.strokes = sp;
      return;
    }
    case 'effects':
      must('effects' in node, 'no effects');
      // rehydrate so a read-back effect ({hex,opacity} colors, alias shapes)
      // can be written straight back — full round-trip editability.
      sn.effects = rehydrateValue(coerce<Effect[]>(value)) as Effect[];
      return;
    case 'layoutGrids':
      must('layoutGrids' in node, 'no layoutGrids');
      sn.layoutGrids = coerce<LayoutGrid[]>(value);
      return;
    case 'isSkippedSlide':
      must(node.type === 'SLIDE', 'only SLIDE supports isSkippedSlide');
      sn.isSkippedSlide = Boolean(value);
      return;
    case 'authorVisible':
    case 'isWideWidth':
    case 'authorName':
      must(node.type === 'STICKY', 'only FigJam STICKY supports this property');
      sn[property] = property === 'authorName' ? String(value) : Boolean(value);
      return;
    case 'connectorStartStrokeCap':
    case 'connectorEndStrokeCap':
      must(node.type === 'CONNECTOR', 'only FigJam CONNECTOR supports stroke caps');
      sn[property] = String(value);
      return;
    case 'textBackground': {
      // Connector label background. value: Paint[] or {fills: Paint[]}; [] clears it.
      must(node.type === 'CONNECTOR', 'only FigJam CONNECTOR has textBackground');
      const v = coerce<any>(value);
      sn.textBackground.fills = paintsFromInput(Array.isArray(v) ? v : v?.fills);
      return;
    }
    case 'componentProperties': {
      if (node.type !== 'INSTANCE') return not('only INSTANCE supports componentProperties');
      (node as InstanceNode).setProperties(coerce<Record<string, string | boolean>>(value));
      return;
    }
    case 'vectorNetwork':
    case 'vectorPaths': {
      if (node.type !== 'VECTOR') return not('only VECTOR supports vectorNetwork/vectorPaths');
      // Same defensive parse as set_vector_network — clients sometimes
      // stringify object args when the JSON Schema is permissive.
      let val: unknown = value;
      if (typeof val === 'string') {
        try { val = JSON.parse(val); } catch (err) {
          throw new Error(`${property} is a string but not valid JSON: ${(err as Error).message}`);
        }
      }
      const v = node as VectorNode;
      if (property === 'vectorNetwork' && typeof v.setVectorNetworkAsync === 'function') {
        await v.setVectorNetworkAsync(val as VectorNetwork);
      } else {
        (v as any)[property] = val;
      }
      return;
    }
  }

  // Layout/shape props with enum or special validation (kept out of the shared buckets above).
  switch (property) {
    case 'counterAxisAlignContent': {
      must(property in node, 'no such property (auto-layout frames only)');
      if (value !== 'AUTO' && value !== 'SPACE_BETWEEN') {
        throw new Error(`counterAxisAlignContent must be 'AUTO' | 'SPACE_BETWEEN', got ${JSON.stringify(value)}`);
      }
      // Figma throws on a non-wrapping frame; surface a clearer message.
      if (sn.layoutWrap !== 'WRAP') throw new Error("counterAxisAlignContent only applies when layoutWrap is 'WRAP' — set layoutWrap:'WRAP' first");
      sn.counterAxisAlignContent = value;
      return;
    }
    case 'maskType': {
      must(property in node, 'no such property');
      if (value !== 'ALPHA' && value !== 'VECTOR' && value !== 'LUMINANCE') {
        throw new Error(`maskType must be 'ALPHA' | 'VECTOR' | 'LUMINANCE', got ${JSON.stringify(value)}`);
      }
      // Does not toggle isMask — set isMask:true separately.
      sn.maskType = value;
      return;
    }
    case 'handleMirroring': {
      must(property in node, 'only VECTOR (and HIGHLIGHT) nodes have handleMirroring — not STAR/POLYGON');
      if (node.type === 'TEXT_PATH') not('read-only on TEXT_PATH nodes');
      if (value !== 'NONE' && value !== 'ANGLE' && value !== 'ANGLE_AND_LENGTH') {
        throw new Error(`handleMirroring must be 'NONE' | 'ANGLE' | 'ANGLE_AND_LENGTH', got ${JSON.stringify(value)}`);
      }
      sn.handleMirroring = value;
      return;
    }
    case 'numberOfFixedChildren': {
      must(property in node, 'only frames (scrolling-frame prototyping) have numberOfFixedChildren');
      const n = Number(value);
      if (!Number.isInteger(n) || n < 0) throw new Error('numberOfFixedChildren must be a non-negative integer');
      sn.numberOfFixedChildren = n;
      return;
    }
    case 'overlayPositionType':
    case 'overlayBackground':
    case 'overlayBackgroundInteraction':
      not('read-only in the Figma Plugin API (set the overlay behaviour in the Prototype panel, or via set_reactions OPEN_OVERLAY actions); readable via get_node properties:["' + property + '"]');
  }

  // For wide-net buckets, validate the property exists on the node before
  // assigning so we can surface a clean "not supported" error.
  if (NUMERIC_PROPS.has(property)) {
    must(property in node, 'no such property');
    sn[property] = Number(value);
    return;
  }
  if (BOOL_PROPS.has(property)) {
    must(property in node, 'no such property');
    sn[property] = Boolean(value);
    return;
  }
  if (PASSTHROUGH_PROPS.has(property)) {
    if (property !== 'name' && !(property in node)) return not('no such property');
    // Object/array-valued props (constraints, exportSettings, dashPattern,
    // listOptions, hyperlink, overrides, componentProperties) may arrive
    // JSON-stringified from permissive clients. coerce() unwraps that.
    sn[property] = coerce(value);
    return;
  }

  throw new Error(`Property '${property}' not supported on node type ${node.type}`);
}

// set_node_property handlers for devStatus, page setup (guides/backgrounds/flowStartingPoints)
// and component descriptions. Returns true when `property` was handled here.
async function applyDevPageComponentProperty(node: BaseNode, property: string, value: any): Promise<boolean> {
  const n = node as any;
  const fail = (msg: string): never => {
    throw new Error(`Property '${property}' not supported on node type ${node.type}: ${msg}`);
  };
  switch (property) {
    case 'devStatus': {
      if (!('devStatus' in n)) return fail('no Dev Mode status (frames, components, instances and sections only)');
      let v = coerce<any>(value);
      if (v === null || v === undefined || v === 'NONE') { n.devStatus = null; return true; }
      if (typeof v === 'string') v = { type: v };
      if (!v || typeof v !== 'object' || (v.type !== 'READY_FOR_DEV' && v.type !== 'COMPLETED')) {
        throw new Error("devStatus must be null (clear) or {type:'READY_FOR_DEV'|'COMPLETED', description?}");
      }
      const ds: any = { type: v.type };
      if (typeof v.description === 'string') ds.description = v.description;
      n.devStatus = ds;
      return true;
    }
    case 'description':
    case 'descriptionMarkdown': {
      if (node.type !== 'COMPONENT' && node.type !== 'COMPONENT_SET') return false;
      if (typeof value !== 'string') throw new Error(`${property} must be a string`);
      n[property] = value;
      return true;
    }
    case 'guides':
    case 'backgrounds':
    case 'flowStartingPoints':
    case 'prototypeStartNode':
    case 'prototypeStartNodeId': {
      if (node.type !== 'PAGE') return false;
      if (property === 'prototypeStartNode' || property === 'prototypeStartNodeId') {
        throw new Error("prototypeStartNode is read-only in the Figma API (serialized as prototypeStartNodeId); set flowStartingPoints instead");
      }
      const page = node as PageNode;
      await page.loadAsync();
      const v = coerce<any>(value);
      if (property === 'backgrounds') { page.backgrounds = paintsFromInput(v); return true; }
      if (!Array.isArray(v)) throw new Error(`${property} must be an array`);
      if (property === 'guides') {
        page.guides = v.map((g: any) => {
          if (!g || (g.axis !== 'X' && g.axis !== 'Y') || typeof g.offset !== 'number') throw new Error("guides entries must be {axis:'X'|'Y', offset:number}");
          return { axis: g.axis, offset: g.offset } as Guide;
        });
        return true;
      }
      // flowStartingPoints: [{nodeId, name?}] (a bare node-id string also works); name defaults to the node's name.
      const pts: { nodeId: string; name: string }[] = [];
      for (const f of v) {
        const nodeId = typeof f === 'string' ? f : f?.nodeId;
        if (typeof nodeId !== 'string') throw new Error('flowStartingPoints entries must be {nodeId, name?}');
        let name = typeof f === 'object' && typeof f.name === 'string' ? f.name : undefined;
        if (name === undefined) name = (await getNode(nodeId)).name;
        pts.push({ nodeId, name });
      }
      page.flowStartingPoints = pts;
      return true;
    }
  }
  return false;
}

function assertTextWrapStyle(v: any): void {
  if (v !== 'AUTO' && v !== 'BALANCE' && v !== 'PRETTY') {
    throw new Error(`textWrapStyle must be 'AUTO' | 'BALANCE' | 'PRETTY', got ${JSON.stringify(v)}`);
  }
}

// ---------- text details: leadingTrim / list+hanging / decoration extras ----------

// TextNode props (Figma 1.142) that need the node's fonts loaded to set.
// Handled by a dedicated case in applyProperty (not the generic buckets).
// Range variants exist for listSpacing + the five decoration extras only.
const TEXT_DETAIL_PROPS = new Set([
  'leadingTrim', 'listSpacing', 'hangingPunctuation', 'hangingList',
  'textDecorationStyle', 'textDecorationOffset', 'textDecorationThickness',
  'textDecorationColor', 'textDecorationSkipInk',
]);

function textDetailBool(prop: string, v: any): boolean {
  const x = typeof v === 'string' ? (v === 'true' ? true : v === 'false' ? false : v) : v;
  if (typeof x !== 'boolean') throw new Error(`${prop} must be a boolean, got ${JSON.stringify(v)}`);
  return x;
}

// {value,unit:'PIXELS'|'PERCENT'} | {unit:'AUTO'}; bare 'AUTO' and bare numbers
// (px) are accepted as shorthand.
function textDetailLength(prop: string, raw: any): any {
  const v = coerce<any>(raw);
  if (v === 'AUTO') return { unit: 'AUTO' };
  if (typeof v === 'number' && isFinite(v)) return { value: v, unit: 'PIXELS' };
  if (v && typeof v === 'object') {
    if (v.unit === 'AUTO') return { unit: 'AUTO' };
    if ((v.unit === 'PIXELS' || v.unit === 'PERCENT') && typeof v.value === 'number' && isFinite(v.value)) {
      return { value: v.value, unit: v.unit };
    }
  }
  throw new Error(`${prop} must be {value:number, unit:'PIXELS'|'PERCENT'} or {unit:'AUTO'} (or 'AUTO' / a px number), got ${JSON.stringify(raw)}`);
}

// Validate + shape the value for one of TEXT_DETAIL_PROPS (shared by
// set_node_property and set_text_range_property).
function normalizeTextDetailValue(prop: string, raw: any): any {
  const v = coerce<any>(raw);
  switch (prop) {
    case 'leadingTrim':
      if (v !== 'CAP_HEIGHT' && v !== 'NONE') throw new Error(`leadingTrim must be 'CAP_HEIGHT' | 'NONE', got ${JSON.stringify(raw)}`);
      return v;
    case 'listSpacing': {
      const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
      if (typeof n !== 'number' || !isFinite(n)) throw new Error(`listSpacing must be a number, got ${JSON.stringify(raw)}`);
      return n;
    }
    case 'hangingPunctuation':
    case 'hangingList':
    case 'textDecorationSkipInk':
      return textDetailBool(prop, v);
    case 'textDecorationStyle':
      if (v !== 'SOLID' && v !== 'WAVY' && v !== 'DOTTED') throw new Error(`textDecorationStyle must be 'SOLID' | 'WAVY' | 'DOTTED', got ${JSON.stringify(raw)}`);
      return v;
    case 'textDecorationOffset':
    case 'textDecorationThickness':
      return textDetailLength(prop, v);
    case 'textDecorationColor': {
      // {value:'AUTO'} | {value: SolidPaint}; shorthands: 'AUTO', a color string,
      // or a read-back/solid paint {type:'SOLID',hex|color,opacity} (optionally wrapped in {value}).
      if (v === 'AUTO') return { value: 'AUTO' };
      const inner = v && typeof v === 'object' && 'value' in v ? v.value : v;
      if (inner === 'AUTO') return { value: 'AUTO' };
      const paintIn = typeof inner === 'string' ? inner : (inner && typeof inner === 'object' ? { ...inner, type: inner.type ?? 'SOLID' } : undefined);
      if (paintIn === undefined) throw new Error(`textDecorationColor must be {value:'AUTO'} or {value:<solid paint>} (or 'AUTO' / a color string), got ${JSON.stringify(raw)}`);
      const paints = paintsFromInput([paintIn]);
      if (paints[0].type !== 'SOLID') throw new Error('textDecorationColor only accepts a SOLID paint');
      return { value: paints[0] };
    }
  }
  return v;
}

// Every font the text node uses (setters require loaded fonts).
function textNodeFonts(t: TextNode): FontName[] {
  if (t.characters.length > 0) return t.getRangeAllFontNames(0, t.characters.length);
  return t.fontName !== figma.mixed ? [t.fontName as FontName] : [];
}

// Fonts that Figma has loaded since the plugin started. loadFontAsync waits on a timer even for a loaded font, and
// Chromium slows timers in a background tab to 1 s, later 60 s each, so asking again for every text stalled builds.
const loadedFonts = new Set<string>();

async function loadFont(f: FontNameInput, again = false): Promise<void> {
  const key = `${f.family}|${f.style ?? ''}`;
  if (!again && loadedFonts.has(key)) return;
  await figma.loadFontAsync(f as FontName);
  loadedFonts.add(key);
}

// Run a setter that needs these fonts. If Figma still calls one unloaded, load them for real and try once more:
// the setter throws before it changes anything, so running it again is safe.
async function withFonts<T>(fonts: FontNameInput[], set: () => T): Promise<T> {
  await Promise.all(fonts.map((f) => loadFont(f)));
  try {
    return set();
  } catch (e) {
    if (!/unloaded font/i.test(e instanceof Error ? e.message : String(e))) throw e;
    await Promise.all(fonts.map((f) => loadFont(f, true)));
    return set();
  }
}

// Read side. `out` gets only defined, non-mixed, non-null values.
function serializeTextDetails(t: any, want: (k: string) => boolean, out: any): void {
  const plain = (k: string) => {
    if (!want(k)) return;
    const v = t[k];
    if (v === undefined || v === null || v === figma.mixed) return;
    out[k] = v;
  };
  plain('leadingTrim');
  plain('listSpacing');
  plain('hangingPunctuation');
  plain('hangingList');
  plain('textDecorationStyle');
  plain('textDecorationOffset');
  plain('textDecorationThickness');
  plain('textDecorationSkipInk');
  if (want('textDecorationColor')) {
    const c = t.textDecorationColor;
    if (c !== undefined && c !== null && c !== figma.mixed) out.textDecorationColor = serializeTextDecorationColor(c);
  }
  if (want('hasMissingFont')) {
    try {
      if (typeof t.hasMissingFont === 'boolean') out.hasMissingFont = t.hasMissingFont;
    } catch { /* older clients / unloaded state: omit */ }
  }
}

// {value:'AUTO'} | {value:SolidPaint} -> {value:'AUTO'} | {value:{type,hex,opacity,...}}
function serializeTextDecorationColor(c: any): any {
  if (!c || typeof c !== 'object' || c.value === undefined) return c;
  if (c.value && typeof c.value === 'object') return { value: serializePaint(c.value as Paint) };
  return c;
}

function paintsFromInput(rawInput: any): Paint[] {
  const input = coerce(rawInput);
  if (!Array.isArray(input)) throw new Error('fills/strokes value must be an array');
  return input.map((p): Paint => {
    // Shorthand: bare hex string in the array → solid paint.
    if (typeof p === 'string') {
      const pc = resolveColor(p);
      return { type: 'SOLID', color: colorObj(pc, false), opacity: pc.a < 1 ? pc.a : 1, visible: true } as SolidPaint;
    }
    const type = p.type ?? 'SOLID';
    if (type === 'SOLID') {
      // hex | color: any CSS color string / {r,g,b,sourceColor} / {space,...};
      // sourceColor (what reads emit) may also sit beside hex.
      let colorIn: any = p.hex ?? p.color;
      if (colorIn === undefined) colorIn = p.sourceColor !== undefined ? { sourceColor: p.sourceColor } : '#000000';
      else colorIn = withSource(colorIn, p.sourceColor);
      const pc = resolveColor(colorIn);
      const out: SolidPaint = {
        type: 'SOLID',
        color: colorObj(pc, false),
        opacity: p.opacity ?? (pc.a < 1 ? pc.a : 1),
        visible: p.visible !== false,
        blendMode: p.blendMode,
      };
      return out;
    }
    // GRADIENT_*, IMAGE — accept either a fully-shaped Paint, or an
    // expanded shape with hex stops which we collapse to RGBA.
    if (
      type.startsWith('GRADIENT_') &&
      Array.isArray(p.stops) &&
      (p.stops[0]?.hex || p.stops[0]?.sourceColor !== undefined)
    ) {
      const stops = p.stops.map((s: any) => {
        const base = s.hex ?? s.color;
        const sc = resolveColor(base !== undefined ? withSource(base, s.sourceColor) : { sourceColor: s.sourceColor });
        return { position: s.position, color: colorObj({ ...sc, a: s.opacity ?? sc.a }, true) };
      });
      return {
        type,
        gradientStops: stops,
        gradientTransform: p.transform ?? p.gradientTransform ?? [[1, 0, 0], [0, 1, 0]],
        opacity: p.opacity ?? 1,
        visible: p.visible !== false,
        blendMode: p.blendMode,
      } as GradientPaint;
    }
    // Fully-shaped paint of any other type (SHADER, VIDEO, …). Rehydrate so a
    // read-back paint (nested {hex,opacity} colors / alias shapes) writes back.
    const { notShown: _mark, ...paint } = p;   // the mark is ours, not Figma's
    return rehydrateValue(paint) as Paint;
  });
}

// ---------- create / style helpers ----------

// What one create_tree call has made, so that a failure can remove exactly that.
interface TreeRun { made: SceneNode[]; select?: SceneNode }

function selectNode(node: SceneNode) {
  // Select on the page the node landed on (selection is per page); assigning
  // an off-page node to currentPage.selection would throw.
  (pageOf(node) ?? figma.currentPage).selection = [node];
}

// Removes the layers a failed create_tree made and returns the sentence for its error. A layer that someone else put
// into the new tree meanwhile stays, and so do the new frames around it.
function removeMade(made: SceneNode[]): string {
  const mine = new Set(made.map((n) => n.id));
  const keep = new Set<string>();
  for (const n of made) {
    if (n.removed || n.type === 'INSTANCE' || !hasChildren(n)) continue;   // an instance brings its own insides
    if (!n.children.some((c) => !mine.has(c.id))) continue;
    for (let p: BaseNode | null = n; p && mine.has(p.id); p = p.parent) keep.add(p.id);
  }
  const stuck: string[] = [];
  for (const n of made) {   // parents come first and take their layers along
    if (n.removed || keep.has(n.id)) continue;
    try { n.remove(); } catch { stuck.push(n.id); }
  }
  if (!keep.size && !stuck.length) return `. Nothing was left behind${made.length ? `: ${made.length === 1 ? 'the 1 layer this call had made was' : `the ${made.length} layers this call had made were`} removed` : ''}.`;
  return '. The layers this call had made were removed, except'
    + (keep.size ? ` ${[...keep].join(', ')}, because someone else put a layer inside` : '')
    + (keep.size && stuck.length ? ', and' : '')
    + (stuck.length ? ` ${stuck.join(', ')}, which could not be removed` : '') + '.';
}

// An empty auto-layout frame that hugs shrinks to a new layer, and Figma leaves it that small when the layer goes.
// Returns a function that puts its size back if it is empty again.
function emptyParentSize(parent: BaseNode & ChildrenMixin): () => void {
  const p = parent as any;
  if (parent.children.length || !p.layoutMode || p.layoutMode === 'NONE') return () => {};
  const { width, height, layoutSizingHorizontal: h, layoutSizingVertical: v } = p;
  return () => {
    if (p.removed || p.children.length || (p.width === width && p.height === height)) return;
    p.resize(width, height);
    p.layoutSizingHorizontal = h;
    p.layoutSizingVertical = v;
  };
}

// `place` (create_tree): put the node there; parentId / pageId in params are then ignored.
async function createByType(params: any, place?: { parent: BaseNode & ChildrenMixin; index?: number; run: TreeRun }): Promise<SceneNode> {
  let parent: BaseNode & ChildrenMixin = figma.currentPage;
  if (place) parent = place.parent;
  else if (params.parentId) {
    const p = await getNode(params.parentId);
    if (!hasChildren(p)) throw new Error(`Parent ${params.parentId} cannot contain children`);
    parent = p;
  } else if (params.pageId) {
    // Parent-less creation on an explicit page, without switching the file's
    // current page (parentId, when given, wins).
    parent = await loadedPage(params.pageId);
  }

  let node: SceneNode;
  switch (params.type) {
    case 'FRAME':
      node = figma.createFrame();
      break;
    case 'RECTANGLE':
      node = figma.createRectangle();
      break;
    case 'ELLIPSE':
      node = figma.createEllipse();
      break;
    case 'LINE':
      node = figma.createLine();
      break;
    case 'POLYGON':
      node = figma.createPolygon();
      break;
    case 'STAR':
      node = figma.createStar();
      break;
    case 'VECTOR':
      node = figma.createVector();
      break;
    case 'COMPONENT':
      needs('createComponent', 'components');
      node = figma.createComponent();
      break;
    case 'TEXT': {
      node = await withFonts([{ family: 'Inter', style: 'Regular' }], () => figma.createText());
      break;
    }
    case 'INSTANCE': {
      if (!params.componentId) throw new Error('INSTANCE requires componentId');
      const c = await getNode(params.componentId);
      if (c.type !== 'COMPONENT') throw new Error(`Not a component: ${params.componentId}`);
      node = (c as ComponentNode).createInstance();
      break;
    }
    default:
      throw new Error(`Unsupported create type: ${params.type}`);
  }

  place?.run.made.push(node);

  // Position + size + name first so subsequent property writes see a
  // sensible base (e.g. text characters need the font loaded already).
  if (params.name) node.name = params.name;
  if (typeof params.x === 'number') node.x = params.x;
  if (typeof params.y === 'number') node.y = params.y;
  if ('resize' in node && (params.width || params.height)) {
    const w = params.width ?? (node as any).width ?? 100;
    const h = params.height ?? (node as any).height ?? 100;
    (node as any).resize(w, h);
  }
  if (typeof place?.index === 'number') parent.insertChild(place.index, node);
  else parent.appendChild(node);

  // Apply arbitrary props in one shot, in declaration order. Caller-
  // controlled — same shape as set_node_property values. coerce() handles
  // the stringified-object case from permissive clients.
  const propsBag = coerce<Record<string, unknown> | undefined>(params.props);
  if (propsBag && typeof propsBag === 'object') {
    const props = Object.entries(propsBag);
    // A sizing listed ahead of layoutMode would hit a frame that has no auto-layout yet.
    const mode = props.findIndex(([k]) => k === 'layoutMode');
    const sizing = props.findIndex(([k]) => k === 'layoutSizingHorizontal' || k === 'layoutSizingVertical');
    if (sizing >= 0 && sizing < mode) props.splice(sizing, 0, ...props.splice(mode, 1));
    for (const [prop, val] of props) {
      await applyProperty(node, prop, val);
    }
  }
  settleFrameSizing(node, parent, params, propsBag);

  if (params.selectAfter) {
    if (place) place.run.select = node;   // once the whole tree is built
    else selectNode(node);
  }

  return node;
}

// Figma's own defaults for a new auto-layout frame lose what was asked for: the main direction hugs even when a size
// was given, the other one stays at 100 px when none was. So keep a given size, and hug where there is none. An empty
// frame that hugs keeps its size in Figma until it gets a child, so nothing collapses.
function settleFrameSizing(node: SceneNode, parent: any, params: any, bag: Record<string, unknown> | undefined) {
  if (node.type !== 'FRAME' && node.type !== 'COMPONENT') return;
  const mode = node.layoutMode;
  if ((mode !== 'HORIZONTAL' && mode !== 'VERTICAL') || node.layoutPositioning === 'ABSOLUTE') return;
  const props: Record<string, unknown> = bag && typeof bag === 'object' ? bag : {};
  for (const [axis, size, main] of [['Horizontal', 'width', 'HORIZONTAL'], ['Vertical', 'height', 'VERTICAL']] as const) {
    const key = `layoutSizing${axis}` as const;
    const stretch = parent.layoutMode === main ? Number(props.layoutGrow) > 0 : props.layoutAlign === 'STRETCH';
    const older = mode === main ? props.primaryAxisSizingMode : props.counterAxisSizingMode;
    const asked = props[key] ?? (older === 'AUTO' ? 'HUG' : older);
    if (stretch && !asked) continue;
    const want = (asked ?? (params[size] || props[size] ? 'FIXED' : 'HUG')) as 'FIXED' | 'HUG' | 'FILL';
    if (node[key] !== want) node[key] = want;   // also when a width or height later in props undid what was asked
  }
}

// {aliasOf: id} (what reads emit) | {variableId} | Figma's {type:'VARIABLE_ALIAS', id}.
function toVarAlias(v: any): VariableAlias | null {
  if (!v || typeof v !== 'object') return null;
  const id = v.aliasOf ?? v.variableId ?? (v.type === 'VARIABLE_ALIAS' ? v.id : undefined);
  return typeof id === 'string' ? { type: 'VARIABLE_ALIAS', id } : null;
}

function toRgba(v: any): RGBA {
  // Hex, CSS color strings, {hex,opacity}, {r,g,b,a?}, {space,...}, {sourceColor}
  // all go through resolveColor. Variable values carry no sourceColor, so only
  // the RGBA is returned.
  if (typeof v === 'string' || (v && typeof v === 'object' && ('hex' in v || 'r' in v || 'space' in v || 'sourceColor' in v))) {
    const c = resolveColor(v);
    return { r: c.r, g: c.g, b: c.b, a: c.a };
  }
  throw new Error('color expects a #hex or CSS color string (oklch()/hsl()/lab()/rgb()), {hex, opacity}, {r,g,b,a?}, {space,...} or {aliasOf}');
}

function coerceVarValue(type: VariableResolvedDataType, value: any): VariableValue {
  const alias = toVarAlias(value);
  if (alias) return alias;
  if (type === 'COLOR') {
    // Composed color: a color and a separate opacity, at least one of them an alias.
    if (value && typeof value === 'object' && 'color' in value && 'opacity' in value) {
      const color = toVarAlias(value.color) ?? toRgba(value.color);
      const opacity = toVarAlias(value.opacity) ?? Number(value.opacity);
      if (typeof opacity === 'number' && !Number.isFinite(opacity)) throw new Error('composed color opacity must be a number or {aliasOf}');
      if (!('type' in color) && typeof opacity === 'number') {
        throw new Error('composed color needs the color or the opacity to be a variable alias — for a plain color use {hex, opacity}');
      }
      return { color, opacity } as VariableComposedColor;
    }
    return toRgba(value);
  }
  if (type === 'FLOAT') return Number(value);
  if (type === 'BOOLEAN') return Boolean(value);
  if (type === 'STRING') return String(value);
  if (type === 'EASING') return toMotionEasing(value);
  if (type === 'TIMING') return toTimingSeconds(value);
  return value;
}

async function upsertStyle(params: any): Promise<{ id: string; name: string }> {
  const isUpdate = !!params.styleId;
  if (params.type === 'PAINT') {
    let style: PaintStyle;
    if (isUpdate) {
      const found = await figma.getStyleByIdAsync(params.styleId);
      if (!found || found.type !== 'PAINT') throw new Error(`Paint style not found: ${params.styleId}`);
      style = found as PaintStyle;
    } else {
      style = figma.createPaintStyle();
    }
    style.name = params.name;
    style.paints = paintsFromInput(params.value);
    return { id: style.id, name: style.name };
  }
  if (params.type === 'EFFECT') {
    let style: EffectStyle;
    if (isUpdate) {
      const found = await figma.getStyleByIdAsync(params.styleId);
      if (!found || found.type !== 'EFFECT') throw new Error(`Effect style not found: ${params.styleId}`);
      style = found as EffectStyle;
    } else {
      style = figma.createEffectStyle();
    }
    style.name = params.name;
    // rehydrate: read-back {hex,opacity,sourceColor} / CSS-string colors write back.
    style.effects = rehydrateValue(coerce<Effect[]>(params.value)) as Effect[];
    return { id: style.id, name: style.name };
  }
  if (params.type === 'TEXT') {
    let style: TextStyle;
    if (isUpdate) {
      const found = await figma.getStyleByIdAsync(params.styleId);
      if (!found || found.type !== 'TEXT') throw new Error(`Text style not found: ${params.styleId}`);
      style = found as TextStyle;
    } else {
      style = figma.createTextStyle();
    }
    style.name = params.name;
    if (params.value.fontName) {
      // FontNameInput: style optional, variationSettings optional (variable fonts).
      const fnIn = coerce<any>(params.value.fontName);
      const input: any = { family: String(fnIn.family) };
      if (fnIn.style !== undefined && fnIn.style !== null) input.style = String(fnIn.style);
      if (fnIn.variationSettings && typeof fnIn.variationSettings === 'object') input.variationSettings = fnIn.variationSettings;
      await withFonts([input], () => { (style as any).fontName = input; });
    }
    if (typeof params.value.fontSize === 'number') style.fontSize = params.value.fontSize;
    if (params.value.lineHeight) style.lineHeight = params.value.lineHeight;
    if (params.value.letterSpacing) style.letterSpacing = params.value.letterSpacing;
    if (params.value.textCase) style.textCase = params.value.textCase;
    if (params.value.textDecoration) style.textDecoration = params.value.textDecoration;
    if (params.value.textWrapStyle !== undefined) {
      assertTextWrapStyle(params.value.textWrapStyle);
      (style as any).textWrapStyle = params.value.textWrapStyle;
    }
    // Text-detail fields that live on TextStyle (decoration extras are node/range-only).
    for (const k of ['leadingTrim', 'listSpacing', 'hangingPunctuation', 'hangingList']) {
      if (params.value[k] === undefined) continue;
      const nv = normalizeTextDetailValue(k, params.value[k]);
      // leadingTrim / list props want the style's font loaded (no-op if already loaded).
      try { await loadFont(style.fontName); } catch { /* let the setter report */ }
      (style as any)[k] = nv;
    }
    if (typeof params.value.paragraphSpacing === 'number') style.paragraphSpacing = params.value.paragraphSpacing;
    if (typeof params.value.paragraphIndent === 'number') style.paragraphIndent = params.value.paragraphIndent;
    if (typeof params.description === 'string') style.description = params.description;
    return { id: style.id, name: style.name };
  }
  if (params.type === 'GRID') {
    let style: GridStyle;
    if (isUpdate) {
      const found = await figma.getStyleByIdAsync(params.styleId);
      if (!found || found.type !== 'GRID') throw new Error(`Grid style not found: ${params.styleId}`);
      style = found as GridStyle;
    } else {
      style = figma.createGridStyle();
    }
    style.name = params.name;
    style.layoutGrids = params.value as LayoutGrid[];
    if (typeof params.description === 'string') style.description = params.description;
    return { id: style.id, name: style.name };
  }
  throw new Error(`Unsupported style type: ${params.type}`);
}

// ---------- UI message bus ----------

// Bump in lockstep with bridge/package.json + plugin/package.json. Bridge
// logs a warning on mismatch so stale-cached plugin code (a known Figma
// Desktop caching behavior) surfaces immediately instead of returning
// "unknown method" or stalling on missing handlers.
const PLUGIN_VERSION = '0.19.0';

// The oldest bridge this plugin works with. Sent in `hello` (ui.html forwards the
// full hello). Informational for now: a bridge that sees minBridge > its own
// version knows IT is the stale side, logs it, shows it in grip_health and counts
// it as "update recommended". Bridge-side counterpart: MIN_PLUGIN_VERSION in
// src/bridge/src/types.ts. Raise only when this plugin needs bridge features
// older bridges lack. A bridge whose welcome carries `protocol` is judged by
// MIN_BRIDGE_PROTOCOL below INSTEAD of this line, so a bump that must reach those
// bridges has to raise MIN_BRIDGE_PROTOCOL too.
const MIN_BRIDGE_VERSION = '0.8.0';

// The wire protocol integer this plugin speaks, and the oldest bridge protocol it
// works with. Both go in `hello`; the bridge's own PROTOCOL_VERSION arrives in its
// welcome (bridge counterparts: PROTOCOL_VERSION / MIN_PLUGIN_PROTOCOL in
// src/bridge/src/types.ts). When both sides say an integer it alone decides; a
// bridge whose welcome has no protocol is judged by MIN_BRIDGE_VERSION alone.
// Raise only when the bridge <-> plugin contract changes.
const PROTOCOL_VERSION = 1;
const MIN_BRIDGE_PROTOCOL = 1;

// ---------- cross-file copy (bridge tool copy_between_files) ----------
// ---- grip:copy-tree begin (test/copy-tree.mjs runs this block against a fake figma) ----
// Default values of the 3D transform props (Plugin API update 142): a node with no
// 3D transform, a centred origin, no scene.
// (Here so the copy-tree test sees it; serializeNode uses it too.)
function is3dDefault(key: string, v: any): boolean {
  if (v == null) return true;
  if (key === 'transform3d') return v.type === 'NONE';
  if (key === 'transformOrigin') {
    const c = (a: any) => a && a.unit === 'PERCENT' && a.value === 50;
    return c(v.x) && c(v.y);
  }
  return false;
}

// The bridge copies a subtree from one open file to another without the payload
// ever reaching the model: export_tree (source) -> the bridge moves image bytes
// and rewrites references -> import_tree (target). copy_check is the cheap
// pre-flight on the target (editable? which fonts are missing?).
//
// Spec node: {type, name, sourceId, props, children?, text?, vectorNetwork?,
// booleanOperation?, styleRefs?, boundVariables?, instance?, reactions?}. Props
// are raw Figma values (JSON copies), applied on import in COPY_PROPS order.

// Applied before the node is placed, in this order (layoutMode before the props
// that need it, GRID tracks before their sizes).
const COPY_PROPS = [
  'visible', 'locked', 'opacity', 'blendMode', 'isMask', 'maskType', 'clipsContent', 'constraints',
  'cornerRadius', 'topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius', 'cornerSmoothing',
  'fills', 'strokes', 'strokeWeight', 'strokeTopWeight', 'strokeRightWeight', 'strokeBottomWeight', 'strokeLeftWeight',
  'strokeAlign', 'strokeJoin', 'strokeCap', 'strokeMiterLimit', 'dashPattern', 'effects', 'layoutGrids', 'exportSettings',
  'complexStrokeProperties', 'variableWidthStrokeProperties',
  'pointCount', 'innerRadius', 'arcData',
  'layoutMode', 'layoutWrap', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'itemSpacing',
  'counterAxisSpacing', 'primaryAxisSizingMode', 'counterAxisSizingMode', 'primaryAxisAlignItems', 'counterAxisAlignItems',
  'counterAxisAlignContent', 'itemReverseZIndex', 'strokesIncludedInLayout',
  'gridRowCount', 'gridColumnCount', 'gridRowGap', 'gridColumnGap', 'gridColumnSizes', 'gridRowSizes',
  'overflowDirection', 'numberOfFixedChildren', 'guides',
  'textAlignHorizontal', 'textAlignVertical', 'paragraphSpacing', 'paragraphIndent', 'textTruncation', 'maxLines',
  'leadingTrim', 'textAutoResize',
  'description', 'devStatus',
  'transformOrigin', 'transform3d', 'scene3d',
];
// Applied after the node is in its parent and its children are built (they need
// an auto-layout parent, or their own children for HUG).
const COPY_CHILD_PROPS = [
  'layoutPositioning', 'layoutAlign', 'layoutGrow', 'layoutSizingHorizontal', 'layoutSizingVertical',
  'minWidth', 'maxWidth', 'minHeight', 'maxHeight',
  'gridRowSpan', 'gridColumnSpan', 'gridChildHorizontalAlign', 'gridChildVerticalAlign',
];
// Props that only mean something on an auto-layout frame / a GRID frame / a
// GRID child. Figma refuses them elsewhere, so they are not exported there.
const COPY_AUTOLAYOUT_ONLY = ['layoutWrap', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'itemSpacing', 'counterAxisSpacing',
  'primaryAxisSizingMode', 'counterAxisSizingMode', 'primaryAxisAlignItems', 'counterAxisAlignItems', 'counterAxisAlignContent',
  'itemReverseZIndex', 'strokesIncludedInLayout'];
const COPY_GRID_ONLY = ['gridRowCount', 'gridColumnCount', 'gridRowGap', 'gridColumnGap', 'gridColumnSizes', 'gridRowSizes'];
const COPY_GRID_CHILD_ONLY = ['gridRowSpan', 'gridColumnSpan', 'gridChildHorizontalAlign', 'gridChildVerticalAlign'];
// What an instance may override (its layout comes from its main component).
const COPY_INSTANCE_PROPS = ['visible', 'locked', 'opacity', 'blendMode', 'isMask', 'maskType', 'clipsContent', 'constraints',
  'cornerRadius', 'topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius', 'cornerSmoothing',
  'fills', 'strokes', 'strokeWeight', 'strokeAlign', 'effects', 'layoutGrids', 'exportSettings',
  'transformOrigin', 'transform3d', 'scene3d'];
// Types import_tree can rebuild. INSTANCE becomes a FRAME (detached) unless the
// bridge mapped its main component to one in the target.
const COPY_TYPES = new Set([
  'FRAME', 'GROUP', 'BOOLEAN_OPERATION', 'RECTANGLE', 'ELLIPSE', 'POLYGON', 'STAR', 'LINE', 'VECTOR', 'TEXT',
  'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'SECTION', 'SLICE',
]);
const COPY_SEG_FIELDS = [
  'fontName', 'fontSize', 'fills', 'textDecoration', 'textCase', 'lineHeight', 'letterSpacing', 'hyperlink',
  'listOptions', 'indentation', 'fillStyleId', 'textStyleId',
];
const COPY_SEG_FIELDS_EXTRA = ['boundVariables', 'textDecorationStyle', 'textDecorationOffset', 'textDecorationThickness', 'textDecorationColor', 'textDecorationSkipInk', 'openTypeFeatures'];
const COPY_STYLE_KEYS = ['fillStyleId', 'strokeStyleId', 'effectStyleId', 'gridStyleId', 'textStyleId'];
const COPY_MAX_NODES = 5000;

function copyPlain(v: any): any {
  if (v === undefined || v === figma.mixed) return undefined;
  if (v === null || typeof v !== 'object') return v;
  return JSON.parse(JSON.stringify(v));
}

async function exportTree(params: any): Promise<any> {
  let ids: string[] = asIds(params.nodeIds);
  if (!ids.length && params.useSelection) ids = figma.currentPage.selection.map((n) => n.id);
  if (!ids.length) throw new Error('copy_no_source: no source nodes. Pass nodeIds, a figma.com URL with ?node-id=, or select the layers in the source file.');
  const cap = typeof params.maxNodes === 'number' && params.maxNodes > 0 ? params.maxNodes : COPY_MAX_NODES;
  let count = 0;
  const byType: Record<string, number> = {};
  const unsupported: Array<{ sourceId: string; name: string; type: string }> = [];
  const images = new Set<string>();
  const fonts = new Map<string, FontName>();
  const styleIds = new Set<string>();
  const instances: Array<{ sourceId: string; componentId: string }> = [];
  const localMains = new Map<string, BaseNode>();

  const font = (f: any) => { if (f && typeof f === 'object' && f.family) fonts.set(`${f.family}|${f.style}`, { family: f.family, style: f.style }); };
  const scanPaints = (ps: any) => { if (Array.isArray(ps)) for (const p of ps) if (p && p.imageHash) images.add(p.imageHash); };

  const seen = new Set<string>();
  const one = async (node: BaseNode, isRoot: boolean): Promise<any> => {
    seen.add(node.id);
    if (++count > cap) throw new Error(`copy_too_large: the source has more than ${cap} layers. Copy a smaller part, or pass a higher options.maxNodes.`);
    const sn = node as any;
    byType[node.type] = (byType[node.type] ?? 0) + 1;
    const spec: any = { type: node.type, name: node.name, sourceId: node.id, props: {} };
    if (!COPY_TYPES.has(node.type)) {
      unsupported.push({ sourceId: node.id, name: node.name, type: node.type });
      spec.unsupported = true;
      return spec;
    }
    for (const k of COPY_PROPS) {
      if (!(k in sn)) continue;
      try {
        const v = copyPlain(sn[k]);
        if (v !== undefined) spec.props[k] = v;
      } catch { /* unreadable here */ }
    }
    const lm = spec.props.layoutMode;
    if (!lm || lm === 'NONE') for (const k of COPY_AUTOLAYOUT_ONLY) delete spec.props[k];
    if (lm !== 'GRID') for (const k of COPY_GRID_ONLY) delete spec.props[k];
    const vw = spec.props.variableWidthStrokeProperties;
    if (vw && !(Array.isArray(vw.variableWidthPoints) && vw.variableWidthPoints.length)) delete spec.props.variableWidthStrokeProperties;
    const cs = spec.props.complexStrokeProperties;
    if (cs && (cs.type === 'BASIC' || !cs.type)) delete spec.props.complexStrokeProperties;
    // 3D (beta): defaults are not copied, and a FREEFORM (imported) transform
    // cannot be assigned, so it is left behind.
    for (const k of ['transform3d', 'transformOrigin', 'scene3d']) {
      if (k in spec.props && is3dDefault(k, spec.props[k])) delete spec.props[k];
    }
    if (spec.props.transform3d?.type === 'FREEFORM') delete spec.props.transform3d;
    scanPaints(spec.props.fills); scanPaints(spec.props.strokes);
    if ('width' in sn) { spec.props.width = sn.width; spec.props.height = sn.height; }
    if ('relativeTransform' in sn) spec.relativeTransform = copyPlain(sn.relativeTransform);
    if (isRoot && 'absoluteTransform' in sn) spec.absoluteTransform = copyPlain(sn.absoluteTransform);
    for (const k of COPY_CHILD_PROPS) {
      if (!(k in sn)) continue;
      if (COPY_GRID_CHILD_ONLY.includes(k) && (node.parent as any)?.layoutMode !== 'GRID') continue;
      try { const v = copyPlain(sn[k]); if (v !== undefined) (spec.childProps ??= {})[k] = v; } catch { /* ignore */ }
    }
    // Style references (resolved on import by the bridge's style map).
    for (const k of COPY_STYLE_KEYS) {
      if (!(k in sn)) continue;
      const v = sn[k];
      if (typeof v === 'string' && v) { (spec.styleRefs ??= {})[k] = v; styleIds.add(v); }
    }
    try { const bv = sn.boundVariables; if (bv && Object.keys(bv).length) spec.boundVariables = copyPlain(bv); } catch { /* ignore */ }
    try { if (Array.isArray(sn.reactions) && sn.reactions.length) spec.reactions = copyPlain(sn.reactions); } catch { /* ignore */ }
    try { const r = sn.componentPropertyReferences; if (r && Object.keys(r).length) spec.propertyReferences = copyPlain(r); } catch { /* ignore */ }
    if (node.type === 'VECTOR') {
      try { spec.vectorNetwork = copyPlain(sn.vectorNetwork); } catch { /* ignore */ }
      try { spec.vectorPaths = copyPlain(sn.vectorPaths); } catch { /* ignore */ }
    }
    if (node.type === 'BOOLEAN_OPERATION') spec.booleanOperation = sn.booleanOperation;
    if (node.type === 'TEXT') {
      const t = node as TextNode;
      let segs: any[];
      try { segs = t.getStyledTextSegments([...COPY_SEG_FIELDS, ...COPY_SEG_FIELDS_EXTRA] as any); }
      catch { segs = t.getStyledTextSegments(COPY_SEG_FIELDS as any); }
      spec.text = {
        characters: t.characters,
        segments: segs.map((s) => {
          const o: any = {};
          for (const [k, v] of Object.entries(s)) if (k !== 'characters') o[k] = copyPlain(v);
          font(o.fontName); scanPaints(o.fills);
          for (const k of ['fillStyleId', 'textStyleId']) if (typeof o[k] === 'string' && o[k]) styleIds.add(o[k]); else delete o[k];
          if (o.boundVariables && !Object.keys(o.boundVariables).length) delete o.boundVariables;
          return o;
        }),
      };
      if (t.characters === '' && t.fontName !== figma.mixed) font(t.fontName);
      if (t.characters === '' && t.fontName !== figma.mixed) spec.text.fontName = copyPlain(t.fontName);
    }
    if (node.type === 'INSTANCE') {
      try {
        const main = await (node as InstanceNode).getMainComponentAsync();
        if (main) {
          const set = main.parent && main.parent.type === 'COMPONENT_SET' ? main.parent as ComponentSetNode : null;
          spec.instance = {
            componentId: main.id, key: main.key, name: main.name, remote: main.remote,
            setId: set?.id, setKey: set?.key, setName: set?.name,
            componentProperties: copyPlain((node as InstanceNode).componentProperties),
          };
          instances.push({ sourceId: node.id, componentId: main.id });
          if (!main.remote) localMains.set((set ?? main).id, set ?? main);
        }
      } catch { /* main component unreadable: copied as a detached frame */ }
    }
    if (node.type === 'COMPONENT' || node.type === 'COMPONENT_SET') {
      const c = node as ComponentNode;
      spec.component = { key: c.key, remote: c.remote };
      try { spec.component.propertyDefinitions = copyPlain((c as any).componentPropertyDefinitions); } catch { /* variant */ }
    }
    if (hasChildren(node)) {
      spec.children = [];
      for (const c of node.children) spec.children.push(await one(c, false));
    }
    return spec;
  };

  const roots: any[] = [];
  for (const id of ids) {
    const n = await getNode(id);
    if (n.type === 'PAGE' || n.type === 'DOCUMENT') throw new Error(`copy_bad_source: ${id} is a ${n.type}. Copy the layers on it instead.`);
    roots.push(await one(n, true));
  }
  // Local main components the copied instances use (and those THEY use), when
  // the bridge wants to copy them along. Ones inside the copied tree already
  // come with it.
  const components: any[] = [];
  if (params.includeComponents) {
    const done = new Set<string>();
    for (;;) {
      const next = [...localMains.entries()].find(([id]) => !done.has(id));
      if (!next) break;
      done.add(next[0]);
      if (seen.has(next[0])) continue;
      components.push(await one(next[1], true));
    }
  }

  // Describe every style and variable the tree refers to, so the bridge can
  // map them to the target by key or name.
  const varIds = new Set<string>();
  const walkAlias = (v: any) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v)) { for (const x of v) walkAlias(x); return; }
    if (v.type === 'VARIABLE_ALIAS' && typeof v.id === 'string') varIds.add(v.id);
    for (const x of Object.values(v)) walkAlias(x);
  };
  const styles: Record<string, any> = {};
  for (const id of styleIds) {
    try {
      const s = await figma.getStyleByIdAsync(id);
      if (s) {
        styles[id] = { id, key: s.key, name: s.name, type: s.type, remote: s.remote, description: s.description, value: copyStyleValue(s) };
        walkAlias(styles[id].value);
      }
    } catch { /* unreadable */ }
  }
  walkAlias(roots);
  walkAlias(components);
  // Variables, plus every variable their values alias (so a created token
  // keeps its chain), with values by mode NAME.
  const variables: Record<string, any> = {};
  const direct = new Set(varIds);
  const todo = [...varIds];
  while (todo.length) {
    const id = todo.shift()!;
    if (variables[id]) continue;
    try {
      const v = await figma.variables.getVariableByIdAsync(id);
      if (!v) continue;
      let col: VariableCollection | null = null;
      try { col = await figma.variables.getVariableCollectionByIdAsync(v.variableCollectionId); } catch { /* ignore */ }
      const modes: Array<{ mode: string; value: any }> = [];
      for (const [modeId, val] of Object.entries(v.valuesByMode ?? {})) {
        const name = col?.modes?.find((m) => m.modeId === modeId)?.name ?? modeId;
        modes.push({ mode: name, value: copyPlain(val) });
        if (val && typeof val === 'object' && (val as any).type === 'VARIABLE_ALIAS' && !variables[(val as any).id]) todo.push((val as any).id);
      }
      variables[id] = {
        id, key: v.key, name: v.name, resolvedType: v.resolvedType, remote: v.remote,
        collection: col?.name, collectionModes: col?.modes?.map((m) => m.name), modes,
        scopes: copyPlain((v as any).scopes), description: v.description, direct: direct.has(id),
      };
    } catch { /* unreadable */ }
  }

  return {
    roots, components, count, byType, unsupported,
    localComponents: [...localMains.keys()],
    images: [...images], fonts: [...fonts.values()],
    styles, variables, instances,
    file: { fileName: figma.root.name, pageId: figma.currentPage.id },
  };
}

// What a style looks like, so the target can recreate it.
function copyStyleValue(s: BaseStyle): any {
  const x = s as any;
  try {
    if (s.type === 'PAINT') return { paints: copyPlain(x.paints) };
    if (s.type === 'EFFECT') return { effects: copyPlain(x.effects) };
    if (s.type === 'GRID') return { layoutGrids: copyPlain(x.layoutGrids) };
    if (s.type === 'TEXT') {
      const o: any = {};
      for (const k of ['fontName', 'fontSize', 'lineHeight', 'letterSpacing', 'textCase', 'textDecoration', 'paragraphSpacing', 'paragraphIndent', 'leadingTrim', 'listSpacing']) {
        if (k in x && x[k] !== undefined) o[k] = copyPlain(x[k]);
      }
      try { if (x.boundVariables && Object.keys(x.boundVariables).length) o.boundVariables = copyPlain(x.boundVariables); } catch { /* ignore */ }
      return o;
    }
  } catch { /* unreadable */ }
  return null;
}

// The target's own styles, variables and collections (ids, keys, names), so
// the bridge can match the source's by key or name.
async function copyInventory(withComponents = false): Promise<any> {
  const styles: any[] = [];
  const lists = await Promise.all([
    figma.getLocalPaintStylesAsync(), figma.getLocalTextStylesAsync(), figma.getLocalEffectStylesAsync(), figma.getLocalGridStylesAsync(),
  ]);
  for (const l of lists) for (const st of l) styles.push({ id: st.id, key: st.key, name: st.name, type: st.type });
  const collections: any[] = [];
  const cols = await figma.variables.getLocalVariableCollectionsAsync();
  const byCol = new Map<string, string>();
  for (const c of cols) { collections.push({ id: c.id, name: c.name, modes: c.modes.map((m) => m.name) }); byCol.set(c.id, c.name); }
  const variables = (await figma.variables.getLocalVariablesAsync()).map((v) => ({
    id: v.id, key: v.key, name: v.name, resolvedType: v.resolvedType, collection: byCol.get(v.variableCollectionId),
  }));
  // Local components by name (only when asked: it loads every page).
  let components: any[] | undefined;
  let componentsComplete = true;
  if (withComponents) {
    components = [];
    const found = components;
    const r = await scanRoots([...figma.root.children], (c: any) => {
      if (c.type !== 'COMPONENT') return;
      const set = c.parent && c.parent.type === 'COMPONENT_SET' ? c.parent : null;
      found.push({ id: c.id, key: c.key, name: c.name, ...(set ? { setName: set.name } : {}) });
      if (found.length >= 5000) return 'stop';
    }, { types: ['COMPONENT'], limit: createScanLimit(30000), yieldNow: createYieldClock() });
    componentsComplete = r.done;
  }
  return { styles, variables, collections, ...(components ? { components, componentsComplete } : {}) };
}

// Create the styles and variables the bridge could not match (create mode).
// Variables first (styles may bind them), aliases after every variable exists.
async function copyCreate(create: any, ctx: CopyCtx): Promise<{ styles: number; variables: number }> {
  let ns = 0, nv = 0;
  const vars: any[] = Array.isArray(create?.variables) ? create.variables : [];
  const made: Array<{ v: Variable; spec: any; col: VariableCollection }> = [];
  const colCache = new Map<string, VariableCollection>();
  const fresh = new Set<string>();
  for (const spec of vars) {
    try {
      const colName = String(spec.collection ?? 'Copied');
      let col = colCache.get(colName);
      if (!col) {
        col = (await figma.variables.getLocalVariableCollectionsAsync()).find((c) => c.name === colName);
        if (!col) { col = figma.variables.createVariableCollection(colName); fresh.add(col.id); }
        colCache.set(colName, col);
      }
      // Modes by name: a new collection takes the source's modes; an existing
      // one gets the missing ones added when the plan allows.
      const wantModes: string[] = Array.isArray(spec.collectionModes) && spec.collectionModes.length ? spec.collectionModes : spec.modes.map((m: any) => m.mode);
      if (fresh.has(col.id) && col.modes.length === 1 && wantModes.length && col.modes[0].name !== wantModes[0]) col.renameMode(col.modes[0].modeId, wantModes[0]);
      for (const mName of wantModes) {
        if (!col.modes.some((m) => m.name === mName)) {
          try { col.addMode(mName); } catch (e) { copySkip(ctx, { name: spec.name }, `mode ${mName}`, e); }
        }
      }
      const v = figma.variables.createVariable(String(spec.name), col, spec.resolvedType);
      if (spec.description) v.description = spec.description;
      if (Array.isArray(spec.scopes)) { try { v.scopes = spec.scopes; } catch { /* ignore */ } }
      ctx.variableMap[spec.srcId] = v.id;
      made.push({ v, spec, col });
      nv++;
    } catch (e) { copySkip(ctx, { name: spec.name }, 'variable', e); }
  }
  for (const { v, spec, col } of made) {
    for (const m of spec.modes ?? []) {
      const mode = col.modes.find((x) => x.name === m.mode) ?? (spec.modes.length === 1 ? col.modes[0] : undefined);
      if (!mode) continue;
      let val = m.value;
      if (val && typeof val === 'object' && val.type === 'VARIABLE_ALIAS') {
        const to = ctx.variableMap[val.id];
        if (!to) { copySkip(ctx, { name: spec.name }, `value in ${m.mode}`, 'it aliases a variable that was not copied'); continue; }
        val = { type: 'VARIABLE_ALIAS', id: to };
      }
      try { v.setValueForMode(mode.modeId, val); } catch (e) { copySkip(ctx, { name: spec.name }, `value in ${m.mode}`, e); }
    }
  }
  for (const spec of Array.isArray(create?.styles) ? create.styles : []) {
    try {
      const val = spec.value ?? {};
      let st: any;
      if (spec.type === 'PAINT') { st = figma.createPaintStyle(); await copySetList(st, 'paints' as any, val.paints ?? [], ctx, spec); }
      else if (spec.type === 'EFFECT') { st = figma.createEffectStyle(); await copySetList(st, 'effects', val.effects ?? [], ctx, spec); }
      else if (spec.type === 'GRID') { st = figma.createGridStyle(); await copySetList(st, 'layoutGrids', val.layoutGrids ?? [], ctx, spec); }
      else if (spec.type === 'TEXT') {
        st = figma.createTextStyle();
        if (val.fontName) st.fontName = await copyLoadFont(val.fontName, ctx);
        for (const k of ['fontSize', 'lineHeight', 'letterSpacing', 'textCase', 'textDecoration', 'paragraphSpacing', 'paragraphIndent', 'leadingTrim', 'listSpacing']) {
          if (k in val) { try { st[k] = val[k]; } catch (e) { copySkip(ctx, spec, k, e); } }
        }
        for (const [f, a] of Object.entries((val.boundVariables ?? {}) as Record<string, any>)) {
          const v = a && a.type === 'VARIABLE_ALIAS' ? await copyVariable(a.id, ctx) : null;
          if (v) { try { st.setBoundVariable(f, v); } catch (e) { copySkip(ctx, spec, `variable ${f}`, e); } }
        }
      } else continue;
      st.name = String(spec.name);
      if (spec.description) st.description = spec.description;
      ctx.styleMap[spec.srcId] = st.id;
      ns++;
    } catch (e) { copySkip(ctx, spec, 'style', e); }
  }
  return { styles: ns, variables: nv };
}

// Is this file writable, and which of these fonts can it load? Writes the
// file's own uid back unchanged (no visible change) to find out.
async function copyCheck(params: any): Promise<any> {
  const editorType = figma.editorType;
  let editable = editorType !== 'dev';
  let reason: string | undefined = editable ? undefined : 'the file is open in Dev Mode';
  if (editable) {
    try {
      const k = 'grip.fileUid';
      const cur = figma.root.getPluginData(k);
      if (cur) figma.root.setPluginData(k, cur);
      else { figma.root.setPluginData('grip.copyProbe', '1'); figma.root.setPluginData('grip.copyProbe', ''); }
    } catch (e) {
      editable = false;
      reason = e instanceof Error ? e.message : String(e);
    }
  }
  const want = Array.isArray(params.fonts) ? params.fonts : [];
  let missingFonts: FontName[] = [];
  if (want.length) {
    const avail = new Set((await figma.listAvailableFontsAsync()).map((f) => `${f.fontName.family}|${f.fontName.style}`));
    missingFonts = want.filter((f: any) => f && !avail.has(`${f.family}|${f.style}`));
  }
  const inventory = params.inventory ? await copyInventory(!!params.components) : undefined;
  return { editable, editorType, ...(reason ? { reason } : {}), missingFonts, ...(inventory ? { inventory } : {}), currentPageId: figma.currentPage.id, currentPageName: figma.currentPage.name, fileName: figma.root.name };
}

interface CopyCtx {
  count: number;
  skipped: Array<{ sourceId?: string; name?: string; what: string; reason: string }>;
  fontSub: Map<string, FontName>;
  missingFonts: Array<{ family: string; style: string; substitute: FontName }>;
  idMap: Record<string, string>;
  styleMap: Record<string, string>;
  variableMap: Record<string, string>;
  componentMap: Record<string, string>;
  propKeyMap: Record<string, string>;
  detached: number;
  reactions: Array<{ id: string; spec: any }>;
  refs: Array<{ id: string; spec: any }>;
}

function copySkip(ctx: CopyCtx, spec: any, what: string, e: unknown) {
  if (ctx.skipped.length >= 200) return;
  ctx.skipped.push({ sourceId: spec?.sourceId, name: spec?.name, what, reason: e instanceof Error ? e.message : String(e) });
}

async function copyLoadFont(f: any, ctx: CopyCtx): Promise<FontName> {
  const key = `${f.family}|${f.style}`;
  const hit = ctx.fontSub.get(key);
  if (hit) return hit;
  const tries: FontName[] = [{ family: f.family, style: f.style }, { family: f.family, style: 'Regular' }, { family: 'Inter', style: 'Regular' }];
  for (const t of tries) {
    try {
      await figma.loadFontAsync(t);
      ctx.fontSub.set(key, t);
      if (t !== tries[0]) ctx.missingFonts.push({ family: f.family, style: f.style, substitute: t });
      return t;
    } catch { /* next */ }
  }
  throw new Error(`no usable font for ${key}`);
}

// Paints/effects/grids: drop bindings to variables the bridge could not map
// (their resolved values stay), keep the rest for re-binding.
function copySplitBindings(list: any[]): { clean: any[]; binds: Array<{ i: number; field: string; id: string }> } {
  const binds: Array<{ i: number; field: string; id: string }> = [];
  const clean = list.map((p, i) => {
    if (!p || typeof p !== 'object' || !p.boundVariables) return p;
    const rest = { ...p };
    delete rest.boundVariables;
    for (const [field, a] of Object.entries(p.boundVariables as Record<string, any>)) {
      if (a && a.type === 'VARIABLE_ALIAS' && typeof a.id === 'string') binds.push({ i, field, id: a.id });
    }
    return rest;
  });
  return { clean, binds };
}

async function copyVariable(id: string, ctx: CopyCtx): Promise<Variable | null> {
  const mapped = ctx.variableMap[id];
  if (!mapped) return null;
  try { return await figma.variables.getVariableByIdAsync(mapped); } catch { return null; }
}

async function copySetList(node: any, key: 'fills' | 'strokes' | 'paints' | 'effects' | 'layoutGrids', list: any[], ctx: CopyCtx, spec: any) {
  const { clean, binds } = copySplitBindings(list);
  let out = clean;
  for (const b of binds) {
    const v = await copyVariable(b.id, ctx);
    if (!v) continue;
    try {
      const fv = figma.variables as any;
      if (key === 'fills' || key === 'strokes' || key === 'paints') out[b.i] = fv.setBoundVariableForPaint(out[b.i], b.field, v);
      else if (key === 'effects') out[b.i] = fv.setBoundVariableForEffect(out[b.i], b.field, v);
      else out[b.i] = fv.setBoundVariableForLayoutGrid(out[b.i], b.field, v);
    } catch (e) { copySkip(ctx, spec, `${key} variable ${b.field}`, e); }
  }
  node[key] = out;
}

async function copyApplyProps(node: any, spec: any, keys: string[], props: any, ctx: CopyCtx) {
  if (!props) return;
  for (const k of keys) {
    if (!(k in props) || !(k in node)) continue;
    const v = props[k];
    try {
      if (k === 'fills' || k === 'strokes' || k === 'effects' || k === 'layoutGrids') {
        if (Array.isArray(v)) await copySetList(node, k, v, ctx, spec);
      } else if (k === 'description') {
        if (node.type === 'COMPONENT' || node.type === 'COMPONENT_SET') node.description = v;
      } else {
        node[k] = v;
      }
    } catch (e) { copySkip(ctx, spec, k, e); }
  }
}

async function copyStyles(node: any, spec: any, ctx: CopyCtx) {
  if (!spec.styleRefs) return;
  for (const [k, src] of Object.entries(spec.styleRefs as Record<string, string>)) {
    const tgt = ctx.styleMap[src];
    if (!tgt) continue;
    const setter = `set${k.charAt(0).toUpperCase()}${k.slice(1)}Async`;
    try {
      if (setter in node) await node[setter](tgt);
      else node[k] = tgt;
    } catch (e) { copySkip(ctx, spec, k, e); }
  }
}

async function copyNodeVariables(node: any, spec: any, ctx: CopyCtx) {
  const bv = spec.boundVariables;
  if (!bv || typeof bv !== 'object') return;
  for (const [field, a] of Object.entries(bv as Record<string, any>)) {
    // fills/strokes/effects/layoutGrids/componentProperties are carried by
    // their own values; only scalar node fields are bound here.
    if (Array.isArray(a) || !a || a.type !== 'VARIABLE_ALIAS') continue;
    const v = await copyVariable(a.id, ctx);
    if (!v) continue;
    try { node.setBoundVariable(field, v); } catch (e) { copySkip(ctx, spec, `variable ${field}`, e); }
  }
}

async function copyText(t: TextNode, spec: any, ctx: CopyCtx) {
  const tx = spec.text ?? { characters: '', segments: [] };
  const segs: any[] = Array.isArray(tx.segments) ? tx.segments : [];
  const first = segs[0]?.fontName ?? tx.fontName ?? { family: 'Inter', style: 'Regular' };
  t.fontName = await copyLoadFont(first, ctx);
  t.characters = String(tx.characters ?? '');
  for (const s of segs) {
    const start = s.start, end = s.end;
    if (typeof start !== 'number' || typeof end !== 'number' || end <= start) continue;
    for (const [field, raw] of Object.entries(s)) {
      if (field === 'start' || field === 'end' || raw === undefined || raw === null) continue;
      try {
        if (field === 'fontName') { t.setRangeFontName(start, end, await copyLoadFont(raw, ctx)); continue; }
        if (field === 'fillStyleId' || field === 'textStyleId') {
          const tgt = ctx.styleMap[raw as string];
          if (!tgt) continue;
          const setter = field === 'fillStyleId' ? 'setRangeFillStyleIdAsync' : 'setRangeTextStyleIdAsync';
          await (t as any)[setter](start, end, tgt);
          continue;
        }
        if (field === 'boundVariables') {
          for (const [bf, a] of Object.entries(raw as Record<string, any>)) {
            if (Array.isArray(a) || !a || a.type !== 'VARIABLE_ALIAS') continue;
            const v = await copyVariable(a.id, ctx);
            if (v) (t as any).setRangeBoundVariable(start, end, bf, v);
          }
          continue;
        }
        let val: any = raw;
        if (field === 'fills' && Array.isArray(raw)) {
          const { clean, binds } = copySplitBindings(raw);
          val = clean;
          for (const b of binds) {
            const v = await copyVariable(b.id, ctx);
            if (v) val[b.i] = (figma.variables as any).setBoundVariableForPaint(val[b.i], b.field, v);
          }
        }
        const setter = `setRange${field.charAt(0).toUpperCase()}${field.slice(1)}`;
        if (setter in t) (t as any)[setter](start, end, val);
      } catch (e) { copySkip(ctx, spec, `text ${field}`, e); }
    }
  }
}

function copyResize(node: any, spec: any) {
  const w = spec.props?.width, h = spec.props?.height;
  if (typeof w !== 'number' || typeof h !== 'number') return;
  const W = Math.max(w, 0.01);
  const H = node.type === 'LINE' ? 0 : Math.max(h, 0.01);
  if ('resizeWithoutConstraints' in node) node.resizeWithoutConstraints(W, H);
  else if ('resize' in node) node.resize(W, H);
}

function copyPlace(node: any, spec: any, dx: number, dy: number, ctx: CopyCtx) {
  const m = spec.relativeTransform;
  if (!Array.isArray(m) || m.length !== 2) return;
  try {
    node.relativeTransform = [[m[0][0], m[0][1], m[0][2] + dx], [m[1][0], m[1][1], m[1][2] + dy]];
  } catch (e) { copySkip(ctx, spec, 'position', e); }
}

// Build one spec node (and its subtree) into `container`. Returns null when
// the node was skipped. dx/dy shift positions of nodes placed directly in the
// container (roots, and the children of a root group, which share its space).
async function copyBuild(spec: any, container: BaseNode & ChildrenMixin, ctx: CopyCtx, dx: number, dy: number): Promise<SceneNode | null> {
  if (++ctx.count > COPY_MAX_NODES) throw new Error(`copy_too_large: more than ${COPY_MAX_NODES} layers`);
  if (spec.unsupported) { copySkip(ctx, spec, 'layer', `${spec.type} layers cannot be copied between files`); return null; }

  // Groups and boolean operations wrap children that live in the container's
  // coordinate space: build the children there, then wrap them.
  if (spec.type === 'GROUP' || spec.type === 'BOOLEAN_OPERATION') {
    const kids: SceneNode[] = [];
    for (const c of spec.children ?? []) {
      const k = await copyBuild(c, container, ctx, dx, dy);
      if (k) kids.push(k);
    }
    if (!kids.length) { copySkip(ctx, spec, 'layer', 'empty group'); return null; }
    let node: SceneNode;
    if (spec.type === 'GROUP') node = figma.group(kids, container);
    else {
      const op = String(spec.booleanOperation ?? 'UNION').toLowerCase();
      const fn = (figma as any)[op === 'exclude' ? 'exclude' : op === 'subtract' ? 'subtract' : op === 'intersect' ? 'intersect' : 'union'];
      node = fn.call(figma, kids, container);
    }
    node.name = spec.name;
    ctx.idMap[spec.sourceId] = node.id;
    await copyApplyProps(node, spec, ['visible', 'locked', 'opacity', 'blendMode', 'isMask', 'maskType', 'effects', 'fills', 'strokes', 'strokeWeight', 'strokeAlign', 'exportSettings', 'constraints'], spec.props, ctx);
    await copyStyles(node, spec, ctx);
    await copyNodeVariables(node, spec, ctx);
    await copyApplyProps(node, spec, COPY_CHILD_PROPS, spec.childProps, ctx);
    return node;
  }

  if (spec.type === 'COMPONENT_SET') {
    const kids: ComponentNode[] = [];
    for (const c of spec.children ?? []) {
      const k = await copyBuild(c, container, ctx, 0, 0);
      if (k && k.type === 'COMPONENT') kids.push(k);
    }
    if (!kids.length) { copySkip(ctx, spec, 'layer', 'component set without variants'); return null; }
    const set = figma.combineAsVariants(kids, container);
    set.name = spec.name;
    ctx.idMap[spec.sourceId] = set.id;
    const kidSpecs = (spec.children ?? []).filter((c: any) => c.type === 'COMPONENT');
    kids.forEach((k, i) => { if (kidSpecs[i]) copyPlace(k, kidSpecs[i], 0, 0, ctx); });
    await copyPropertyDefinitions(set, spec, ctx);
    await copyApplyProps(set, spec, COPY_PROPS, spec.props, ctx);
    copyResize(set, spec);
    copyPlace(set, spec, dx, dy, ctx);
    await copyStyles(set, spec, ctx);
    await copyNodeVariables(set, spec, ctx);
    await copyApplyProps(set, spec, COPY_CHILD_PROPS, spec.childProps, ctx);
    return set;
  }

  let node: SceneNode;
  let detachedInstance = false;
  switch (spec.type) {
    case 'FRAME': node = figma.createFrame(); break;
    case 'COMPONENT': node = figma.createComponent(); break;
    case 'RECTANGLE': node = figma.createRectangle(); break;
    case 'ELLIPSE': node = figma.createEllipse(); break;
    case 'POLYGON': node = figma.createPolygon(); break;
    case 'STAR': node = figma.createStar(); break;
    case 'LINE': node = figma.createLine(); break;
    case 'VECTOR': node = figma.createVector(); break;
    case 'SECTION': node = (figma as any).createSection(); break;
    case 'SLICE': node = figma.createSlice(); break;
    case 'TEXT': node = figma.createText(); break;
    case 'INSTANCE': {
      const target = spec.instance ? (ctx.componentMap[spec.instance.componentId] ?? ctx.idMap[spec.instance.componentId]) : undefined;
      if (target) {
        try {
          const main = await getNode(target);
          if (main.type === 'COMPONENT') { node = (main as ComponentNode).createInstance(); break; }
        } catch (e) { copySkip(ctx, spec, 'component', e); }
      }
      node = figma.createFrame();
      detachedInstance = true;
      ctx.detached++;
      break;
    }
    default:
      copySkip(ctx, spec, 'layer', `${spec.type} layers cannot be copied between files`);
      return null;
  }
  node.name = spec.name;
  ctx.idMap[spec.sourceId] = node.id;
  const isInstance = node.type === 'INSTANCE';
  if (spec.reactions) ctx.reactions.push({ id: node.id, spec });
  if (spec.propertyReferences) ctx.refs.push({ id: node.id, spec });

  if (node.type === 'VECTOR') {
    try {
      if (spec.vectorNetwork) await (node as VectorNode).setVectorNetworkAsync(spec.vectorNetwork);
      else if (spec.vectorPaths) (node as VectorNode).vectorPaths = spec.vectorPaths;
    } catch (e) {
      try { if (spec.vectorPaths) (node as VectorNode).vectorPaths = spec.vectorPaths; } catch { /* keep empty */ }
      copySkip(ctx, spec, 'vector network', e);
    }
  }
  if (node.type === 'TEXT') await copyText(node as TextNode, spec, ctx);
  if (node.type !== 'VECTOR') copyResize(node, spec);
  if (isInstance) {
    if (spec.instance?.componentProperties) {
      const vals: Record<string, any> = {};
      for (const [k, p] of Object.entries(spec.instance.componentProperties as Record<string, any>)) {
        if (!p) continue;
        const key = p.type === 'VARIANT' ? k : (ctx.propKeyMap[k] ?? k);
        if (p.type === 'INSTANCE_SWAP') {
          const to = ctx.componentMap[p.value];
          if (to) vals[key] = to;
        } else vals[key] = p.value;
      }
      try { (node as InstanceNode).setProperties(vals); } catch (e) { copySkip(ctx, spec, 'component properties', e); }
    }
  }
  await copyApplyProps(node, spec, isInstance ? COPY_INSTANCE_PROPS : COPY_PROPS, spec.props, ctx);
  if (node.type !== 'VECTOR' && !isInstance) copyResize(node, spec);
  if (node.type === 'TEXT' && spec.props?.textAutoResize) {
    try { (node as TextNode).textAutoResize = spec.props.textAutoResize; } catch { /* ignore */ }
  }
  container.appendChild(node);
  copyPlace(node, spec, dx, dy, ctx);
  await copyStyles(node, spec, ctx);
  await copyNodeVariables(node, spec, ctx);
  if (detachedInstance && spec.instance) {
    try { node.setPluginData('grip.copiedFrom', JSON.stringify({ component: spec.instance.name, key: spec.instance.key })); } catch { /* ignore */ }
  }

  if (Array.isArray(spec.children) && spec.children.length) {
    if (isInstance) await copyInstanceOverrides(node as InstanceNode, spec.children, ctx);
    else if (hasChildren(node)) for (const c of spec.children) await copyBuild(c, node as any, ctx, 0, 0);
  }
  if (node.type === 'COMPONENT' && spec.component?.propertyDefinitions) await copyPropertyDefinitions(node as ComponentNode, spec, ctx);
  await copyApplyProps(node, spec, COPY_CHILD_PROPS, spec.childProps, ctx);
  return node;
}

// An instance comes with its own sublayers. Re-apply what differs in the source
// (text, fills, visibility), matching sublayers by position and type.
async function copyInstanceOverrides(inst: InstanceNode, specs: any[], ctx: CopyCtx) {
  const walk = async (nodes: readonly SceneNode[], list: any[]) => {
    for (let i = 0; i < Math.min(nodes.length, list.length); i++) {
      const n = nodes[i] as any, s = list[i];
      if (!s || n.type !== s.type) continue;
      ctx.idMap[s.sourceId] = n.id;
      try {
        if (s.props && 'visible' in s.props && n.visible !== s.props.visible) n.visible = s.props.visible;
        if (s.props && Array.isArray(s.props.fills) && 'fills' in n && JSON.stringify(n.fills) !== JSON.stringify(copySplitBindings(s.props.fills).clean)) {
          await copySetList(n, 'fills', s.props.fills, ctx, s);
        }
        if (n.type === 'TEXT' && s.text && n.characters !== s.text.characters) await copyText(n, s, ctx);
      } catch (e) { copySkip(ctx, s, 'override', e); }
      if (Array.isArray(s.children) && 'children' in n && n.type !== 'INSTANCE') await walk(n.children, s.children);
    }
  };
  await walk(inst.children, specs);
}

// Component property definitions (TEXT / BOOLEAN / INSTANCE_SWAP / SLOT) get
// new keys in the target; propKeyMap maps old -> new for references and
// instance values. Variant properties come from the variant names.
async function copyPropertyDefinitions(node: ComponentNode | ComponentSetNode, spec: any, ctx: CopyCtx) {
  const defs = spec.component?.propertyDefinitions;
  if (!defs || typeof defs !== 'object') return;
  for (const [oldKey, d] of Object.entries(defs as Record<string, any>)) {
    if (!d || d.type === 'VARIANT') continue;
    const name = oldKey.replace(/#[^#]*$/, '');
    let def = d.defaultValue;
    if (d.type === 'INSTANCE_SWAP') {
      def = ctx.componentMap[d.defaultValue];
      if (!def) { copySkip(ctx, spec, `property ${name}`, 'its default component was not copied'); continue; }
    }
    try {
      const opts: any = {};
      if (Array.isArray(d.preferredValues) && d.type === 'INSTANCE_SWAP') {
        opts.preferredValues = d.preferredValues.map((v: any) => ({ ...v, key: v.key })).filter((v: any) => v.type && v.key);
      }
      ctx.propKeyMap[oldKey] = (node as any).addComponentProperty(name, d.type, def, Object.keys(opts).length ? opts : undefined);
    } catch (e) { copySkip(ctx, spec, `property ${name}`, e); }
  }
}

// After every node exists: point layers at the new property keys and re-aim
// prototype reactions at the copied nodes (links to anything not copied are
// dropped and reported).
async function copyFinish(ctx: CopyCtx, params: any) {
  for (const { id, spec } of ctx.refs) {
    const refs: Record<string, string> = {};
    for (const [field, key] of Object.entries(spec.propertyReferences as Record<string, string>)) {
      const to = ctx.propKeyMap[key];
      if (to) refs[field] = to;
    }
    if (!Object.keys(refs).length) continue;
    try { const n: any = await figma.getNodeByIdAsync(id); if (n) n.componentPropertyReferences = refs; } catch (e) { copySkip(ctx, spec, 'property references', e); }
  }
  if (params.reactions === false) return;
  for (const { id, spec } of ctx.reactions) {
    const out: any[] = [];
    let dropped = 0;
    for (const r of spec.reactions as any[]) {
      const actions: any[] = [];
      for (const a of (r.actions ?? (r.action ? [r.action] : [])) as any[]) {
        if (!a) continue;
        if (a.type === 'NODE' && a.destinationId) {
          const to = ctx.idMap[a.destinationId];
          if (!to) { dropped++; continue; }
          actions.push({ ...a, destinationId: to });
        } else if (a.type === 'SET_VARIABLE' || a.type === 'SET_VARIABLE_MODE' || a.type === 'CONDITIONAL') {
          const vid = a.variableId;
          if (vid && ctx.variableMap[vid]) actions.push({ ...a, variableId: ctx.variableMap[vid] });
          else dropped++;
        } else actions.push(a);
      }
      if (actions.length) { const rest = { ...r, actions }; delete rest.action; out.push(rest); }
    }
    if (dropped) copySkip(ctx, spec, 'prototype links', `${dropped} link(s) point at layers or variables that were not copied`);
    if (!out.length) continue;
    try {
      const n: any = await figma.getNodeByIdAsync(id);
      if (n && 'setReactionsAsync' in n) await n.setReactionsAsync(out);
    } catch (e) { copySkip(ctx, spec, 'prototype links', e); }
  }
}

async function importTree(params: any): Promise<any> {
  const roots: any[] = Array.isArray(params.roots) ? params.roots : [];
  if (!roots.length) throw new Error('import_tree: nothing to import');
  let container: BaseNode & ChildrenMixin = figma.currentPage;
  let onPage = true;
  if (params.parentId) {
    const p = await getNode(String(params.parentId));
    if (!hasChildren(p)) throw new Error(`Parent ${params.parentId} cannot contain children`);
    container = p as any;
    onPage = p.type === 'PAGE';
  } else if (params.pageId) {
    container = await loadedPage(String(params.pageId));
  }
  const ctx: CopyCtx = {
    count: 0, skipped: [], fontSub: new Map(), missingFonts: [], idMap: {},
    styleMap: params.styleMap ?? {}, variableMap: params.variableMap ?? {}, componentMap: params.componentMap ?? {},
    propKeyMap: params.propKeyMap ?? {}, detached: 0, reactions: [], refs: [],
  };
  const createdDefs = params.create ? await copyCreate(params.create, ctx) : { styles: 0, variables: 0 };
  // Shift so the first root lands at (x, y) when given; else keep each root's
  // position on the page (absolute) or in the parent (relative).
  const first = roots[0];
  const base = (r: any) => {
    const rel = r.relativeTransform, abs = r.absoluteTransform;
    if (onPage && !params.parentId && Array.isArray(abs) && Array.isArray(rel)) return { dx: abs[0][2] - rel[0][2], dy: abs[1][2] - rel[1][2] };
    return { dx: 0, dy: 0 };
  };
  let ox = 0, oy = 0;
  if (typeof params.x === 'number' || typeof params.y === 'number') {
    const b = base(first), rel = first.relativeTransform;
    const fx = Array.isArray(rel) ? rel[0][2] + b.dx : 0, fy = Array.isArray(rel) ? rel[1][2] + b.dy : 0;
    if (typeof params.x === 'number') ox = params.x - fx;
    if (typeof params.y === 'number') oy = params.y - fy;
  }
  const made: Array<{ id: string; name: string; type: string; sourceId: string }> = [];
  for (const r of roots) {
    const b = base(r);
    const n = await copyBuild(r, container, ctx, b.dx + ox, b.dy + oy);
    if (n) made.push({ id: n.id, name: n.name, type: n.type, sourceId: r.sourceId });
  }
  await copyFinish(ctx, params);
  if (params.select && made.length) {
    const page = pageOf(container as BaseNode) ?? figma.currentPage;
    const nodes = (await Promise.all(made.map((m) => figma.getNodeByIdAsync(m.id)))).filter(Boolean) as SceneNode[];
    if (page === figma.currentPage) { page.selection = nodes; figma.viewport.scrollAndZoomIntoView(nodes); }
  }
  return {
    roots: made, created: Object.keys(ctx.idMap).length, detachedInstances: ctx.detached,
    createdStyles: createdDefs.styles, createdVariables: createdDefs.variables,
    styleMap: ctx.styleMap, variableMap: ctx.variableMap,
    missingFonts: ctx.missingFonts, skipped: ctx.skipped, ...(params.returnIdMap ? { idMap: ctx.idMap, propKeyMap: ctx.propKeyMap } : {}),
    parentId: (container as BaseNode).id,
  };
}
// ---- grip:copy-tree end ----


// Capability flags the loaded plugin advertises. Lets the bridge confirm
// a specific fix is actually in the running iframe (version alone can lie
// if two builds share a number). 'nodeBudget' = bounded serialize is live.
// 'fileUid' = hello may carry a per-file UID (see fileUid() below).
// 'serialMutations' = mutating calls run one at a time, in arrival order (see
// the mutation queue below). 'keepPage' = set_selection/scroll_to accept
// keepPage and get_selection/find_with_criteria/create_node accept pageId.
// 'docChangeOrigins' = documentchange events carry origins {LOCAL, REMOTE}.
// 'copyTree' = export_tree / import_tree / copy_check (copy_between_files).
// 'docDelta' = 'docdelta' events: which layers changed (ids, change types, property names), 50 ms debounce.
const grip_toasts = new Map<string, NotificationHandler>();
const PLUGIN_CAPABILITIES = ['nodeBudget', 'deepLink', 'fileUid', 'serialMutations', 'keepPage', 'docChangeOrigins', 'pairing', 'copyTree', 'docDelta', 'toasts'];

// Per-file identity. figma.fileKey is null for local/unpublished files (and in
// some editors), and the fallback figma.root.id is the constant "0:0" in EVERY
// file, so files without a real key were indistinguishable. Each file gets a
// random UID stored in its document-level plugin data, created on first use.
//
// Known catch: duplicating a Figma file copies plugin data, so a duplicate starts
// with the SAME UID as its original. When both copies have a real fileKey we
// detect that (the UID records the fileKey it was minted for) and mint a fresh
// one; for keyless duplicates the bridge must treat a UID shared by two open
// files as ambiguous rather than trust it.
//
// Failure is tolerated: a file where plugin data can't be written (view-only,
// Dev Mode) simply sends no fileUid. Computed once per plugin run (lazily, on the
// first hello) and cached.
const FILE_UID_KEY = 'grip.fileUid';
const FILE_UID_FOR_KEY = 'grip.fileUidFileKey';
let _fileUid: string | null | undefined;
function newUid(): string {
  try {
    const c = (globalThis as any).crypto;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  } catch { /* fall through */ }
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${(8 + Math.floor(Math.random() * 4)).toString(16)}${hex(3)}-${hex(12)}`;
}
function fileUid(): string | null {
  if (_fileUid !== undefined) return _fileUid;
  try {
    const existing = figma.root.getPluginData(FILE_UID_KEY);
    const mintedFor = figma.root.getPluginData(FILE_UID_FOR_KEY);
    const key = figma.fileKey ?? '';
    // Keep an existing UID unless it was minted for a DIFFERENT real fileKey
    // (= this file is a duplicate of that one).
    if (existing && !(key && mintedFor && mintedFor !== key)) {
      _fileUid = existing;
      return _fileUid;
    }
    const uid = newUid();
    figma.root.setPluginData(FILE_UID_KEY, uid);
    figma.root.setPluginData(FILE_UID_FOR_KEY, key);
    // Read back: some editors accept the call but don't persist it.
    _fileUid = figma.root.getPluginData(FILE_UID_KEY) === uid ? uid : null;
  } catch {
    _fileUid = null;
  }
  return _fileUid;
}

const PAIR_STORAGE_KEY = 'grip.pairing';

// Only http(s) URLs may be opened or fetched on an agent's say-so. The bridge judges the HOST
// (local and private addresses, IPv6 forms) before it forwards the call: the plugin sandbox has
// no URL parser, and a hand-rolled host check here would only look stronger than it is.
function assertWebUrl(raw: unknown, what: string): void {
  if (!/^https?:\/\/[^\s/?#@]+(?:[/?#]|$)/i.test(String(raw ?? ''))) throw new Error(`${what}: only http(s) URLs without credentials are allowed`);
}

function sendHello() {
  const uid = fileUid();
  figma.ui.postMessage({
    kind: 'hello',
    version: PLUGIN_VERSION,
    minBridge: MIN_BRIDGE_VERSION,
    protocol: PROTOCOL_VERSION,
    minBridgeProtocol: MIN_BRIDGE_PROTOCOL,
    capabilities: PLUGIN_CAPABILITIES,
    fileKey: figma.fileKey ?? figma.root.id,
    ...(uid ? { fileUid: uid } : {}),
    fileName: figma.root.name,
    currentPageId: figma.currentPage.id,
    currentPageName: figma.currentPage.name,
  });
}

// Methods that don't change document state. Everything else is bracketed
// with figma.commitUndo() at start + end so each tool call lands as one
// Cmd-Z step instead of bleeding into the user's prior or next action.
const READ_ONLY_METHODS = new Set<string>([
  // bridge-side (never reach this dispatcher, but listed for symmetry)
  'list_files', 'set_active_file', 'grip_health', 'grip_diagnose',
  // reads
  'get_document', 'get_page', 'get_node', 'get_nodes', 'get_selection',
  'get_styles', 'get_variables', 'get_components', 'search_nodes',
  'find_with_criteria', 'get_plugin_data', 'get_shared_plugin_data',
  'get_styled_text_segments', 'get_dev_resources', 'get_annotations',
  'get_annotation_categories', 'get_annotation_category',
  'get_measurements', 'get_measurements_for_node',
  'get_selection_colors', 'get_active_users', 'get_current_user', 'get_deep_link', 'get_page_context',
  'get_instances', 'get_style_consumers', 'get_text_range_bound_variable',
  'get_attached_connectors', 'get_file_thumbnail_node',
  'get_image_by_hash', 'get_stamp_author', 'get_overrides',
  'export_tree', 'copy_check',
  'get_publish_status', 'get_text_content', 'get_top_level_frame',
  'get_relaunch_data', 'get_buzz_asset_type',
  'slides_get_canvas_grid', 'get_slide_transition', 'get_audit', 'list_pages',
  // listings + loaders that don't change the canvas
  'list_fonts', 'load_font', 'load_brushes', 'list_shaders',
  'list_animation_styles', 'get_animations', 'spring_to_normalized', 'get_library_usage', 'list_library_variables',
  'list_custom_animation_styles',
  // exports + transient UI
  'export_node', 'notify', 'toast', 'toast_cancel',
  // subscribe just flips a flag; no document mutation
  'subscribe_selection', 'subscribe_document', 'subscribe_currentpage',
  // viewport / selection state (transient, not undoable)
  'set_viewport', 'scroll_to', 'set_selection',
  'set_current_page',
  // client storage is per-user, not document
  'client_storage_get', 'client_storage_set',
  'client_storage_delete', 'client_storage_keys',
  // UI window control
  'ui_show', 'ui_hide', 'ui_resize', 'ui_reposition',
  // user-driven undo controls — don't double-commit
  'commit_undo', 'trigger_undo',
  // misc external
  'open_external_url',
]);

// ---------- mutating-call serialization ----------
//
// The bridge sends up to 8 requests to this plugin at once, and the async
// handler interleaves at every `await`. For READS that is fine (and fast). For
// WRITES it broke undo: each mutating call brackets itself with commitUndo() at
// start and end, so two agents' half-done calls interleaving meant one call's
// undo group closed mid-way through another's (split or merged Cmd-Z steps), and
// trigger_undo could land in the middle of someone else's call.
//
// ORDERING GUARANTEE (per plugin window, i.e. per open file): mutating calls run
// ONE AT A TIME, in the order they arrived from the bridge (FIFO). Each one's
// undo group is therefore exactly its own work. Read-only methods
// (READ_ONLY_METHODS) never wait here and still run concurrently, including
// while a write is in progress. commit_undo / trigger_undo are read-only for
// undo-bracketing purposes but DO take the queue, so they act on a finished
// step rather than tearing the one in progress. (trigger_undo still undoes the
// last finished step in the file, which may be another agent's or the user's.)
//
// Liveness:
//  - a call that throws releases the queue (try/finally);
//  - a call whose bridge-side budget ran out (less a small transport margin)
//    while it waited in this queue is NOT started (the bridge has already
//    reported it as timed out; starting it late would change the document behind
//    the agent's back) and fails with plugin_queue_timeout instead. The budget is
//    the request frame's `timeoutMs` (the bridge's own clock for this call,
//    including env overrides), else requestBudgetMs's table. What this does NOT
//    cover: a call that STARTED inside its budget and is still running when the
//    bridge gives up cannot be aborted; it may complete after the agent got
//    request_timeout, which the bridge reports as maybe_applied. A bridge that
//    understands `serialMutations` sends one write at a time, so writes normally
//    never wait here at all;
//  - a call that never settles releases the queue after its own budget plus a
//    small margin (max 125s), with a console warning. Its late completion can
//    then overlap the next call (logged trade-off: liveness over ordering). A
//    truly synchronous freeze cannot be released by any timer; see plugin_busy
//    on the bridge.
// maxWaitMs: the call is skipped if it could only start this late (its remaining
// budget is used up). holdMs: liveness release for a call that never settles.
interface MutationQueueOpts { holdMs: number; maxWaitMs?: number }
interface MutationQueue {
  run<T>(label: string, opts: MutationQueueOpts, task: () => Promise<T>): Promise<T>;
  depth(): number;   // calls waiting + running
}
// ---- grip:mutation-queue begin (self-contained: src/bridge/test/plugin-mutex.mjs evaluates this block from code.js) ----
function createMutationQueue(onStuck: (label: string, heldMs: number) => void): MutationQueue {
  let tail: Promise<void> = Promise.resolve();
  let depth = 0;
  return {
    depth: () => depth,
    run<T>(label: string, opts: MutationQueueOpts, task: () => Promise<T>): Promise<T> {
      depth++;
      const enqueuedAt = Date.now();
      const prev = tail;
      let open!: () => void;
      // The next caller waits on this gate; it opens when THIS call releases.
      tail = new Promise<void>((r) => { open = r; });
      return prev.then(async () => {
        let released = false;
        const release = () => { if (!released) { released = true; depth--; open(); } };
        const waited = Date.now() - enqueuedAt;
        // Remaining budget = maxWaitMs - waited. None left: the bridge has (or is
        // about to have) reported this call as failed, so never start it.
        if (typeof opts.maxWaitMs === 'number' && waited >= opts.maxWaitMs) {
          release();
          throw new Error(
            `plugin_queue_timeout: '${label}' waited ${(waited / 1000).toFixed(1)}s behind other mutating calls on this file ` +
              `(no time left of its ${(opts.maxWaitMs / 1000).toFixed(1)}s budget) and was NOT run, so nothing changed. Retry it.`,
          );
        }
        const startedAt = Date.now();
        const guard = setTimeout(() => {
          if (released) return;
          onStuck(label, Date.now() - startedAt);
          release();
        }, opts.holdMs);
        try {
          return await task();
        } finally {
          clearTimeout(guard);
          release();
        }
      });
    },
  };
}
// ---- grip:mutation-queue end ----

// commit_undo / trigger_undo: no undo bracket (they ARE the undo controls), but
// they queue behind in-progress writes. Mirrored by UNDO_CONTROL_METHODS in
// src/bridge/src/methods.ts (the bridge's write lane); keep both in step.
const UNDO_CONTROL_METHODS = new Set<string>(['commit_undo', 'trigger_undo']);

// ---- grip:request-budget begin (self-contained: src/bridge/test/serial-writes.mjs evaluates this block from code.js) ----
const MAX_MUTATION_HOLD_MS = 125_000;
// Transport allowance between the bridge starting a call's timer and the frame
// reaching this handler.
const QUEUE_DEADLINE_MARGIN_MS = 250;

// How long the bridge waits for this call, counted from when it sent it. The
// bridge puts it on the request frame as `timeoutMs` (ui.html forwards it); that
// wins, so env overrides on the bridge apply here too. The table below mirrors
// ws-server.ts defaults for a bridge that does not send it.
function requestBudgetMs(msg: any): number {
  if (typeof msg?.timeoutMs === 'number' && msg.timeoutMs > 0) return msg.timeoutMs;
  const p = msg?.params ?? {};
  if (msg?.method === 'run_script' && typeof p.timeoutMs === 'number') {
    return Math.min(Math.max(p.timeoutMs, 1000), 120_000);
  }
  if (msg?.method === 'map_nodes' || msg?.method === 'create_component_set') return 60_000;
  return 10_000;
}

// Mutation-queue options for one request: skip it once its budget is used up
// (less the transport margin, so it is never started just after the bridge gave
// up); release a call that never settles after budget + 5s.
function mutationQueueOpts(msg: any): MutationQueueOpts {
  const budget = requestBudgetMs(msg);
  return {
    maxWaitMs: budget - Math.min(QUEUE_DEADLINE_MARGIN_MS, budget / 10),
    holdMs: Math.min(budget + 5_000, MAX_MUTATION_HOLD_MS),
  };
}
// ---- grip:request-budget end ----

const mutationQueue = createMutationQueue((label, heldMs) => {
  console.warn(
    `[grip] mutating call '${label}' held the write queue ${(heldMs / 1000).toFixed(1)}s without settling; ` +
      `releasing it so later calls are not blocked (its late completion may overlap the next call).`,
  );
});

// True once the UI page announced (in its welcome reply) that it can send a result the
// plugin already serialised. Structured-cloning a big nested result into the UI cost
// about as much as the rest of the round trip; a single JSON.stringify of plain data is
// native-speed and the string crosses the boundary as one flat copy.
let uiRawResponse = false;
function postResponse(id: string, result: unknown, capBytes?: number): void {
  if (uiRawResponse && result !== undefined) {
    let json: string | undefined;
    try { json = JSON.stringify(result); } catch { json = undefined; }   // BigInt, cycles: the object path decides
    if (typeof json === 'string') {
      // A read the bridge will refuse anyway (it sent its cap): do not ship megabytes out of
      // Figma to be thrown away. Only the size goes back; the bridge builds the usual error.
      if (typeof capBytes === 'number' && capBytes > 0 && json.length > capBytes) {
        figma.ui.postMessage({ kind: 'response', id, oversize: json.length });
        return;
      }
      figma.ui.postMessage({ kind: 'response', id, resultJson: json });
      return;
    }
  }
  figma.ui.postMessage({ kind: 'response', id, result });
}

figma.ui.onmessage = async (msg: ToolRequest | any) => {
  if (msg && msg.kind === 'welcome') {
    // The UI says whether it can splice a pre-serialised result into the frame
    // (see postResponse). An older ui.html does not, and then gets the object.
    uiRawResponse = msg.rawResponse === true;
    sendHello();
    return;
  }
  // Pairing token (bridge/src/pairing.ts): the UI keeps no storage of its own, so the shared
  // secret lives in clientStorage. The `grip.` prefix is refused by the client_storage tool.
  if (msg && msg.kind === 'pairGet') {
    let token: unknown = null;
    try { token = (await figma.clientStorage.getAsync(PAIR_STORAGE_KEY)) ?? null; } catch { token = null; }
    figma.ui.postMessage({ kind: 'pairToken', token });
    return;
  }
  if (msg && msg.kind === 'pairSet') {
    const t = msg.token;
    if (t && typeof t.id === 'string' && typeof t.secret === 'string') {
      try { await figma.clientStorage.setAsync(PAIR_STORAGE_KEY, { id: t.id, secret: t.secret }); } catch { /* retried on the next connect */ }
    }
    return;
  }
  if (msg && msg.kind === 'pairClear') {
    try { await figma.clientStorage.deleteAsync(PAIR_STORAGE_KEY); } catch { /* none */ }
    return;
  }
  // The strip is clickable while disconnected. The plugin alone cannot start
  // the bridge — Figma's sandbox can't launch a local process — so the only
  // useful thing it can offer is where to go and install it. The latest release
  // page is the pointer: each release links the README at its own tag, so the
  // install steps and the downloadable files always match.
  if (msg && msg.kind === 'openSetup') {
    // Figma swallows custom-scheme links (claude://...), so the plugin opens a
    // normal web page that carries the deep-link buttons (Claude desktop Code
    // session, Claude Code terminal) and a copy-the-prompt button: docs/index.html,
    // served by GitHub Pages.
    // FLAVOUR is the global from flavour.gen.ts (scripts/gen-flavour.mjs), which tsc
    // concatenates in front of this file into the one code.js (tsconfig outFile).
    figma.openExternal(FLAVOUR.pagesUrl);
    return;
  }
  if (!msg || msg.kind !== 'request') return;
  // busy:true now (a queued call counts as busy too); exactly one busy:false in
  // the outer finally, whatever happens, so ui.html's busyCount stays balanced.
  figma.ui.postMessage({ kind: 'busy', busy: true });
  const mutates = !READ_ONLY_METHODS.has(msg.method);
  const serialize = mutates || UNDO_CONTROL_METHODS.has(msg.method);
  const run = async () => {
    if (mutates) {
      // Close any prior open undo group so this call's mutations don't
      // merge with whatever the user (or a previous tool call) was doing.
      try { figma.commitUndo(); } catch {}
    }
    try {
      // The read cap the bridge enforces (read methods only) rides along so the walk can spend it.
      const callParams = typeof msg.readCapBytes === 'number' ? { ...(msg.params ?? {}), __capBytes: msg.readCapBytes } : (msg.params ?? {});
      return await handle(msg.method, callParams, msg.id);
    } finally {
      if (mutates) {
        // Close this call's own undo group: one tool call = one Cmd-Z step.
        try { figma.commitUndo(); } catch {}
      }
    }
  };
  try {
    let result: unknown;
    if (serialize) {
      result = await mutationQueue.run(String(msg.method), mutationQueueOpts(msg), run);
    } else {
      result = await run();
    }
    postResponse(msg.id, result, typeof msg.readCapBytes === 'number' ? msg.readCapBytes : undefined);
  } catch (err) {
    // Only touch err.message. Reading err.stack triggers V8's lazy
    // source-position walk which on hot error paths is precisely what
    // pegs CPU. The "eager drain" intel was upside-down — drain causes
    // the stall, not the other way around.
    const message = (err as Error)?.message ?? String(err);
    console.error('[grip] handler error in', msg.method, message);
    figma.ui.postMessage({ kind: 'response', id: msg.id, error: message });
    figma.ui.postMessage({ kind: 'error' });
  } finally {
    figma.ui.postMessage({ kind: 'busy', busy: false });
  }
};

// ---------- events ----------

figma.on('selectionchange', () => {
  const sel = figma.currentPage.selection.map((n) => ({
    id: n.id,
    name: n.name,
    type: n.type,
  }));
  figma.ui.postMessage({ kind: 'event', event: 'selectionchange', data: sel });
});

figma.on('currentpagechange', () => {
  // File metadata for the bridge changes when the user switches pages.
  sendHello();
  figma.ui.postMessage({
    kind: 'event',
    event: 'currentpagechange',
    data: { pageId: figma.currentPage.id, pageName: figma.currentPage.name },
  });
});

let docTimer: number | undefined;
// Accumulated over the 500ms debounce window, so a burst of Figma batches is
// reported in full (before, only the LAST batch's count survived the debounce).
let docPending = { changes: 0, LOCAL: 0, REMOTE: 0 };
// Change feed for the bridge's snapshot cache ('docdelta' event, capability 'docDelta'): WHICH layers
// changed and how, not just how many. Ids, change types and property names only (no content), sent
// to the local bridge. Its own short debounce (50 ms) so the bridge learns of an edit almost at once;
// the 500 ms 'documentchange' event above stays as it was for subscribers.
const DOCDELTA_MAX = 500;
const DOCDELTA_MS = 50;
let deltaPending: { changes: Array<{ id: string; type: string; origin?: string; props?: string[] }>; count: number; overflow: boolean; LOCAL: number; REMOTE: number } =
  { changes: [], count: 0, overflow: false, LOCAL: 0, REMOTE: 0 };
let deltaTimer: number | undefined;
// documentchange is only registerable after loading all pages in
// dynamic-page mode. Defer to an async bootstrap.
async function registerDocumentChange() {
  await figma.loadAllPagesAsync();
  figma.on('documentchange', (e) => {
    // Figma's per-change `origin`: LOCAL = made in THIS editor session (the
    // user here, or this plugin, i.e. any grip agent on this file); REMOTE =
    // another collaborator in the file.
    for (const c of e.documentChanges) {
      docPending.changes++;
      if (c.origin === 'REMOTE') docPending.REMOTE++;
      else docPending.LOCAL++;
      deltaPending.count++;
      if (c.origin === 'REMOTE') deltaPending.REMOTE++; else deltaPending.LOCAL++;
      if (deltaPending.changes.length >= DOCDELTA_MAX) { deltaPending.overflow = true; continue; }
      const dc: { id: string; type: string; origin?: string; props?: string[] } = { id: String((c as any).id ?? ''), type: String((c as any).type ?? '') };
      if (c.origin) dc.origin = c.origin;
      const pr = (c as any).properties;
      if (Array.isArray(pr) && pr.length) dc.props = pr.slice(0, 12).map(String);
      deltaPending.changes.push(dc);
    }
    if (deltaTimer !== undefined) clearTimeout(deltaTimer);
    deltaTimer = setTimeout(() => {
      const d = deltaPending;
      deltaPending = { changes: [], count: 0, overflow: false, LOCAL: 0, REMOTE: 0 };
      deltaTimer = undefined;
      figma.ui.postMessage({
        kind: 'event',
        event: 'docdelta',
        data: { changes: d.changes, count: d.count, overflow: d.overflow, origins: { LOCAL: d.LOCAL, REMOTE: d.REMOTE } },
      });
    }, DOCDELTA_MS) as unknown as number;
    if (docTimer !== undefined) clearTimeout(docTimer);
    docTimer = setTimeout(() => {
      const batch = docPending;
      docPending = { changes: 0, LOCAL: 0, REMOTE: 0 };
      docTimer = undefined;
      figma.ui.postMessage({
        kind: 'event',
        event: 'documentchange',
        data: { changes: batch.changes, origins: { LOCAL: batch.LOCAL, REMOTE: batch.REMOTE } },
      });
    }, 500) as unknown as number;
  });
  // The change feed is live from here on. Tells the bridge that edits made before this point were not seen
  // by this window, so a saved copy read earlier is no longer provably current.
  figma.ui.postMessage({ kind: 'event', event: 'docdelta', data: { ready: true, changes: [], count: 0, overflow: false } });
}
registerDocumentChange().catch((err) => {
  figma.ui.postMessage({
    kind: 'status',
    status: { lastError: 'documentchange register failed: ' + (err as Error).message },
  });
});

