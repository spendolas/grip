// Intent-to-tools: the bridge answers "what tools do I need for this?" so an agent does not have to guess
// which category holds a tool. Two pieces, both pure and offline (no network, no model):
//   1. CATEGORY_KEYWORDS + categoryIndexLine(): a one-line index of the categories a session has NOT
//      loaded, each with a few keywords, for the session instructions.
//   2. matchNeed(): grip_capabilities {need:"upload a local image, fix auto-layout"} splits the need into
//      parts, matches each against RECIPES (curated: tools + one usage line) and the category keywords,
//      and returns the tools plus the categories that must be loaded.
// A new category needs one CATEGORY_KEYWORDS entry (a test fails otherwise); recipes are optional.

import { TOOL_CATEGORIES, categoryOf, toolInScope, tokenToolHidden, type ToolCategory, type ToolScope } from './tools.js';

export const CATEGORY_KEYWORDS: Record<Exclude<ToolCategory, 'meta'>, string[]> = {
  read: ['inspect', 'audit', 'instances'],
  write: ['rescale', 'sections', 'viewport', 'aspect ratio'],
  pages: ['pages'],
  styles: ['delete or move styles'],
  variables: ['modes', 'collections', 'tokens'],
  components: ['variants', 'component properties', 'slots'],
  text: ['fonts', 'text ranges', 'characters'],
  export: ['export'],
  vector: ['boolean', 'flatten', 'svg', 'outline stroke'],
  motion: ['animation', 'keyframes', 'timeline'],
  figjam: ['stickies', 'connectors', 'tables', 'timer'],
  slides: ['slides', 'transitions'],
  devmode: ['annotations', 'measurements', 'prototype reactions', 'deep link'],
  library: ['remote components', 'library styles', 'shaders'],
  assets: ['images', 'files from disk', 'upload', 'gif', 'video'],
  storage: ['plugin data', 'client storage'],
  subscribe: ['events'],
  misc: ['undo', 'notify', 'versions', 'code blocks', 'users'],
  figma_api: ['read comments', 'search library'],
};

// The tools that need the user's Figma token. Without one Grip never brings them up by itself; only somebody who asks
// for what they do hears `notSetUp`. null = this build has no token support, so not even that.
export interface TokenTools { ready: boolean; replies?: boolean; notSetUp: string | null; repliesOff?: string }
const NO_TOKEN: TokenTools = { ready: false, notSetUp: null };

// The unloaded categories only, so the line shrinks as a session loads more.
export function categoryIndexLine(scope: ToolScope, token: TokenTools = NO_TOKEN): string {
  const parts: string[] = [];
  for (const c of Object.keys(CATEGORY_KEYWORDS) as Array<keyof typeof CATEGORY_KEYWORDS>) {
    if (TOOL_CATEGORIES[c].some((n) => toolInScope(n, scope))) continue;
    if (c === 'figma_api' && !token.ready) continue;
    parts.push(`${c} (${CATEGORY_KEYWORDS[c].slice(0, 3).join(', ')})`);
  }
  return parts.length ? `Not loaded in this session: ${parts.join('; ')}.` : '';
}

export interface Recipe { id: string; words: string[]; tools: string[]; hint: string }

export const RECIPES: Recipe[] = [
  { id: 'image', words: ['image', 'picture', 'photo', 'png file', 'jpg', 'jpeg', 'icon file', 'upload', 'local file', 'from disk', 'bitmap', 'svg file', 'svg files', 'icons from disk'],
    tools: ['upload_image_from_path', 'upload_image', 'get_image_by_hash'],
    hint: "upload_image_from_path {paths:[...]} (up to 50 files; home or temp folders, not ~/Library) gives an imageHash per image and a layer per .svg; use the hash as {type:'IMAGE', imageHash, scaleMode:'FILL'} in the fills of a RECTANGLE or FRAME (create_node props.fills or set_node_property). Inside run_script, importImage('/abs/path.png') is replaced by that hash before the script runs (literal path only). fetch and createImageAsync(url) are blocked in the plugin." },
  { id: 'autolayout', words: ['auto-layout', 'auto layout', 'autolayout', 'layout', 'spacing', 'padding', 'gap', 'align', 'hug', 'fill container', 'responsive'],
    tools: ['set_node_property', 'map_nodes'],
    hint: "set_node_property on a FRAME: layoutMode HORIZONTAL|VERTICAL (GRID for CSS grid), itemSpacing, paddingTop/Right/Bottom/Left, primaryAxisAlignItems, counterAxisAlignItems, layoutWrap; on children layoutSizingHorizontal/Vertical FIXED|HUG|FILL. Same change on many layers: map_nodes {query, set}." },
  { id: 'bulk', words: ['many', 'bulk', 'all layers', 'every', 'batch', 'rename all', 'lots of'],
    tools: ['map_nodes', 'create_tree', 'replace_text'],
    hint: 'map_nodes {query, set} changes many layers in one call; create_tree builds a nested spec in one call and one undo step; replace_text does find/replace on text.' },
  { id: 'variants', words: ['variant', 'component set', 'component', 'instance', 'swap', 'override', 'detach'],
    tools: ['create_component_set', 'combine_as_variants', 'create_component_from_node', 'component_property', 'swap_instance', 'detach_instance'],
    hint: 'create_component_set {axes} builds a variant per combination; combine_as_variants joins existing components; component_property {op} edits property definitions; swap_instance, detach_instance, reset_instance_overrides act on instances.' },
  { id: 'variables', words: ['variable', 'token', 'mode', 'collection', 'bind', 'theme'],
    tools: ['variable_collection', 'variable', 'variable_mode', 'set_variable_value', 'bind_to_variable'],
    hint: 'variable_collection {op}, variable {op} and variable_mode {op} create the structure; set_variable_value sets values; bind_to_variable {target} binds a field, paint, effect or grid to a variable. Read with get_variables.' },
  { id: 'styles', words: ['style', 'text style', 'color style', 'effect style'],
    tools: ['set_style', 'apply_style', 'get_styles', 'delete_style'],
    hint: 'set_style creates or edits PAINT/TEXT/EFFECT/GRID styles; apply_style applies one; get_styles lists them.' },
  { id: 'text', words: ['text', 'font', 'typography', 'characters', 'rich text', 'copy'],
    tools: ['replace_text', 'set_text_range_property', 'load_font', 'list_fonts', 'edit_characters'],
    hint: 'replace_text for find/replace across layers (loads fonts itself); set_text_range_property for per-range styling; load_font before writing characters in run_script.' },
  { id: 'vector', words: ['vector', 'boolean', 'union', 'subtract', 'flatten', 'svg', 'path', 'outline', 'shape'],
    tools: ['create_node_from_svg', 'boolean_operation', 'flatten_nodes', 'outline_stroke', 'set_vector_network'],
    hint: 'create_node_from_svg {svg} imports markup as layers (for .svg files: upload_image_from_path); boolean_operation {op: UNION|SUBTRACT|INTERSECT|EXCLUDE}; flatten_nodes; outline_stroke; set_vector_network for exact paths.' },
  { id: 'library', words: ['library', 'remote', 'published', 'team library', 'shader'],
    tools: ['import_component_by_key', 'import_style_by_key', 'import_variable_by_key', 'get_library_usage'],
    hint: 'import_component_by_key / import_style_by_key / import_variable_by_key bring library assets into the file by key; get_library_usage shows what a file uses.' },
  { id: 'motion', words: ['animation', 'animate', 'keyframe', 'motion', 'timeline', 'spring'],
    tools: ['animation_style', 'manual_keyframe_track', 'set_timeline_duration', 'get_animations'],
    hint: 'animation_style {op} applies or removes animation styles; manual_keyframe_track {op} edits keyframes; set_timeline_duration; get_animations reads them.' },
  { id: 'slides', words: ['slide', 'slides', 'slide deck', 'presentation', 'slide transition', 'reorder slides'],
    tools: ['create_slide', 'slides_canvas', 'set_slide_transition', 'create_tree'],
    hint: 'In a Figma Slides file: create_slide, then put layers on it with create_tree / create_node and parentId = the slide\'s id (1920 x 1080). slides_canvas {op:move_nodes, nodeIds, row, column} reorders, {op:get_grid} shows the order. Slides has no components and no pages.' },
  { id: 'figjam', words: ['figjam', 'sticky', 'stickies', 'connector', 'whiteboard', 'table'],
    tools: ['create_sticky', 'create_connector', 'create_shape_with_text', 'create_table', 'table_op'],
    hint: 'FigJam files only: create_sticky (items for a batch of up to 200), create_connector, create_shape_with_text, create_table and table_op {op}.' },
  { id: 'devmode', words: ['annotation', 'measurement', 'dev mode', 'handoff', 'hand-off', 'prototype', 'reaction', 'deep link', 'link to'],
    tools: ['set_annotation', 'annotation_category', 'measurement', 'dev_resource', 'set_reactions', 'get_deep_link'],
    hint: 'set_annotation, annotation_category {op}, dev_resource {op} for hand-off; get_annotations reads them; measurement {op: add|edit|delete|list|for_node} draws and reads measurements; set_reactions for prototype links; get_deep_link returns a figma.com URL for a node.' },
  { id: 'undo', words: ['undo', 'history', 'revert', 'version'],
    tools: ['commit_undo', 'trigger_undo', 'save_version'],
    hint: 'Each write is one undo step. commit_undo closes a step, trigger_undo undoes the last one (it may be another agent\'s or the user\'s), save_version saves a named version.' },
  { id: 'plugin_data', words: ['plugin data', 'metadata', 'store data', 'storage'],
    tools: ['set_plugin_data', 'get_plugin_data', 'client_storage'],
    hint: 'set_plugin_data / get_plugin_data keep small strings on a node; client_storage keeps per-user data across sessions.' },
  { id: 'export', words: ['export', 'screenshot', 'render', 'png export', 'pdf', 'save as', 'export several', 'original image', 'save original image', 'download image', 'extract image'],
    tools: ['export_node'],
    hint: 'export_node {nodeId, format: SVG|PNG|JPG|PDF|CSS|JSON}: raster output is written to disk and returns a path. nodeIds:[...] exports up to 20 layers in one call into the folder `path`; originals:true saves the original images used in them.' },
  { id: 'written_files', words: ['written file', 'files grip wrote', 'files grip', 'exported file', 'old export', 'clean up', 'cleanup', 'clean up export', 'disk space', 'which file'],
    tools: ['grip_update'],
    hint: "grip_update {action:'files'} lists every file Grip wrote (where, when, how big). When the user asks to clean up: {action:'clean_files', paths:[...]} or all:true moves the unchanged ones to the Trash." },
  { id: 'audit', words: ['audit', 'inspect', 'summary', 'overview', 'what is in'],
    tools: ['get_audit', 'snapshot', 'find_with_criteria'],
    hint: 'get_audit summarises a file or subtree; snapshot answers many questions about one frame after a single read; find_with_criteria finds layers by type.' },
  { id: 'build', words: ['design', 'design screen', 'login screen', 'sign up screen', 'screen', 'mockup', 'mock up', 'wireframe', 'landing page', 'build page', 'build ui', 'create ui', 'dashboard', 'form', 'card', 'modal', 'from scratch'],
    tools: ['get_components', 'get_styles', 'get_variables', 'create_tree', 'create_node', 'set_node_property'],
    hint: 'Look first at what the file already has: get_components, get_styles, get_variables. Then create_tree {spec, parentId?} builds the nested layers with auto-layout in one call and one undo step; create_node {type: INSTANCE, componentId} places a component; set_node_property adjusts single layers.' },
  { id: 'check', words: ['check work', 'check result', 'check design', 'check', 'verify', 'review', 'look right', 'looks right', 'see result', 'proofread'],
    tools: ['snapshot', 'get_node', 'export_node'],
    hint: 'Check facts by reading: snapshot {nodeId, where, groupBy} or get_node {detail}. When the task is finished, one export_node {nodeId, format:PNG, preview:true} of the finished frame shows how it looks.' },
  { id: 'rename', words: ['rename', 'rename layer', 'layer name', 'naming'],
    tools: ['map_nodes', 'set_node_property', 'search_nodes'],
    hint: "map_nodes {query, rename:{find, replace, regex?}} renames many layers in one call; set_node_property {nodeId, property:'name', value} renames one; search_nodes finds layers by name." },
  { id: 'icons', words: ['icon', 'icon set', 'add icon', 'glyph', 'logo'],
    tools: ['get_components', 'search_nodes', 'create_node_from_svg', 'import_component_by_key', 'swap_instance'],
    hint: 'Use an icon the file already has if there is one: get_components or search_nodes {name}. import_component_by_key {key} brings one from a library you know the key of; create_node_from_svg {svg} turns SVG markup into layers; swap_instance changes the icon in an instance.' },
  { id: 'read_annotations', words: ['read annotation', 'get annotation', 'list annotation', 'see annotation', 'show annotation', 'existing annotation', 'what annotation', 'read note', 'read measurement', 'get measurement', 'list measurement', 'show measurement'],
    tools: ['get_annotations', 'annotation_category', 'measurement'],
    hint: 'get_annotations {nodeId} reads the annotations on a layer; annotation_category {op:list} lists their categories; measurement {op:list} or {op:for_node, nodeId} reads measurements.' },
  { id: 'search_library', words: ['search library', 'find in library', 'library component', 'library search', 'search design system', 'find component in library', 'published component'],
    tools: ['search_library', 'import_component_by_key', 'import_style_by_key'],
    hint: 'search_library {query} finds published components and styles of the libraries this file uses and returns keys; import_component_by_key / import_style_by_key bring one into the open file. Read `gaps` in the answer.' },
  { id: 'reply_comment', words: ['reply', 'reply to comment', 'answer comment', 'respond to comment', 'post comment'],
    tools: ['reply_to_comment', 'figma_comments'],
    hint: 'figma_comments gives the thread ids; reply_to_comment {threadId, text} shows the user the exact text and posts it only on their yes.' },
  { id: 'comments', words: ['comment', 'read comment', 'get comment', 'comment thread', 'feedback', 'review comment'],
    tools: ['figma_comments'],
    hint: 'figma_comments reads the open comment threads on the file, with replies and the layer each is pinned to. One call is one request against Figma\'s limits.' },
];

function norm(s: string): string {
  // Small words carry no meaning here: "read the annotations" and "read annotations" are one need.
  return ' ' + s.toLowerCase().replace(/[^a-z0-9/ -]+/g, ' ').replace(/(?<= |^)(?:the|an?|my|our|these|those|some)(?= |$)/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
}

// "upload an image, fix auto-layout and export" -> three parts.
export function splitNeed(need: string): string[] {
  return need.split(/[,;\n]+|\s+(?:and then|then|and|plus|also)\s+|\s\+\s/i).map((p) => p.trim()).filter(Boolean).slice(0, 8);
}

function wordHit(part: string, w: string): boolean {
  const n = norm(w);
  if (part.includes(n)) return true;
  // plural / -ing tolerance: "images" ~ "image ", "uploading" ~ "upload "
  const stem = n.trim();
  return stem.length >= 4 && new RegExp(' ' + stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:s|es|ed|ing)? ').test(part);
}

export interface NeedMatch {
  need: string;
  recipe?: string;
  tools: Array<{ name: string; category: string; loaded: boolean }>;
  hint?: string;
  matched: boolean;
}

export interface NeedResult { matches: NeedMatch[]; load: string[] }

// Merged tools (variable {op}, table_op ...) live in TOOL_CATEGORIES under their merged name, so
// categoryOf works for every recipe tool; a recipe naming a tool that no longer exists fails the test.
export function matchNeed(need: string, scope: ToolScope, token: TokenTools = NO_TOKEN): NeedResult {
  const matches: NeedMatch[] = [];
  const load = new Set<string>();
  for (const raw of splitNeed(need)) {
    const part = norm(raw);
    let best: { r: Recipe; score: number } | undefined;
    let needsToken = 0;   // how well a tool fits that needs the Figma token there is not
    for (const r of RECIPES) {
      let score = 0;
      for (const w of r.words) if (wordHit(part, w)) score += w.includes(' ') || w.includes('-') ? 2 : 1;
      for (const t of r.tools) if (part.includes(' ' + t.replace(/_/g, ' ') + ' ') || part.includes(' ' + t + ' ')) score += 3;
      if (r.tools.some((t) => tokenToolHidden(t, token.ready, token.replies))) needsToken = Math.max(needsToken, score);
      else if (score > 0 && (!best || score > best.score)) best = { r, score };
    }
    // Without a token there is always an ordinary answer first, if there is one.
    const missing = token.ready ? token.repliesOff : token.notSetUp;
    const tokenNote = missing && needsToken > (best?.score ?? 0) ? missing : '';
    if (!best && needsToken) {
      matches.push(tokenNote ? { need: raw, tools: [], hint: tokenNote, matched: true } : { need: raw, tools: [], matched: false });
      continue;
    }
    if (best) {
      const tools = best.r.tools.map((name) => {
        const category = categoryOf(name);
        const loaded = toolInScope(name, scope);
        if (!loaded && true) load.add(category);
        return { name, category, loaded };
      });
      matches.push({ need: raw, recipe: best.r.id, tools, hint: tokenNote ? `${best.r.hint} ${tokenNote}` : best.r.hint, matched: true });
      continue;
    }
    // No recipe: fall back to category keywords and tool names.
    const cats = (Object.keys(CATEGORY_KEYWORDS) as Array<keyof typeof CATEGORY_KEYWORDS>)
      .filter((c) => CATEGORY_KEYWORDS[c].some((w) => wordHit(part, w)) || wordHit(part, c));
    const byName = (Object.keys(TOOL_CATEGORIES) as string[]).flatMap((c) => (TOOL_CATEGORIES as Record<string, string[]>)[c]!)
      .filter((n) => n.split('_').filter((x) => x.length >= 4).some((x) => wordHit(part, x))).slice(0, 5);
    const names = [...new Set([...cats.flatMap((c) => TOOL_CATEGORIES[c].slice(0, 4)), ...byName])].filter((n) => !tokenToolHidden(n, token.ready, token.replies)).slice(0, 6);
    if (!names.length) { matches.push({ need: raw, tools: [], matched: false }); continue; }
    const tools = names.map((name) => {
      const category = categoryOf(name);
      const loaded = toolInScope(name, scope);
      if (!loaded && true) load.add(category);
      return { name, category, loaded };
    });
    matches.push({ need: raw, tools, matched: true, hint: "Closest tools by name and category keywords. grip_capabilities {tool:'<name>'} gives the full detail of one." });
  }
  return { matches, load: [...load].filter((c) => c !== 'meta') };
}
