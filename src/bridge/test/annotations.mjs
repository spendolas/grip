// Every tool says whether it only reads, and whether it can delete or overwrite. The expected marks are written
// out here on purpose: a new tool, or a changed mark, has to be decided again.
import assert from 'node:assert';
import { TOOLS, MERGED_TOOLS, TOOL_CATEGORIES, toolAnnotations } from '../dist/tools.js';
import { isRetrySafe } from '../dist/methods.js';

const words = (s) => s.trim().split(/\s+/);
const EXPECTED = {
  // changes nothing at all: not the file, not the disk, not this session
  read: words(`
    grip_health grip_diagnose list_files get_page_context get_result wait_idle snapshot grip_measure
    get_document get_page get_node get_nodes get_selection get_styles get_variables get_components search_nodes find_with_criteria
    get_plugin_data get_overrides get_instances get_selection_colors get_top_level_frame get_style_consumers get_publish_status
    get_relaunch_data get_audit list_pages list_fonts get_styled_text_segments get_text_content get_text_range_bound_variable
    get_annotations get_deep_link spring_to_normalized list_animation_styles get_animations get_attached_connectors get_stamp_author
    get_slide_transition list_shaders get_library_usage list_library_variables get_image_by_hash get_file_thumbnail_node
    get_shared_plugin_data get_active_users get_current_user get_buzz_asset_type figma_comments search_library`),
  // adds something new, or only moves what the session or the user looks at
  add: words(`
    set_active_file grip_load_tools grip_capabilities copy_between_files subscribe load_font load_brushes
    create_node create_tree clone_node create_section create_page create_component_set create_slot create_node_from_svg
    create_sticky create_connector create_shape_with_text create_table create_slide create_slide_row create_page_divider
    create_gif create_video create_link_preview create_slice create_code_block create_image_from_url
    upload_image upload_image_from_path upload_image_begin upload_image_chunk upload_image_finish
    import_component_by_key import_component_set_by_key import_style_by_key import_variable_by_key import_shader extend_library_collection_by_key
    set_selection scroll_to set_viewport set_current_page set_skip_invisible_instance_children ui notify open_external_url commit_undo save_version`),
  // can delete, or overwrite what was there
  destroy: words(`
    on_file run_script grip_update export_node
    set_node_property map_nodes delete_node move_node group rescale lock_aspect_ratio unlock_aspect_ratio set_grid_child_position reorder_grid_tracks set_relaunch_data
    delete_page set_style apply_style delete_style move_local_style
    set_variable_value bind_to_variable variable variable_collection variable_mode explicit_variable_mode set_variable_meta
    request_variable_to_be_enabled request_variable_to_be_disabled
    swap_instance detach_instance reset_instance_overrides create_component_from_node combine_as_variants component_property
    set_text_range_property edit_characters create_text_path set_text_range_bound_variable replace_text
    flatten_nodes boolean_operation outline_stroke set_vector_network transform_group
    animation_style manual_keyframe_track set_timeline_duration table_op timer set_slide_transition slides_canvas
    dev_resource set_annotation annotation_category measurement set_reactions set_file_thumbnail
    client_storage set_plugin_data set_shared_plugin_data trigger_undo set_buzz_asset_type grip_usage reply_to_comment`),
};
const HINTS = { read: { readOnlyHint: true, destructiveHint: false }, add: { readOnlyHint: false, destructiveHint: false }, destroy: { readOnlyHint: false, destructiveHint: true } };

const kind = new Map();
for (const [k, names] of Object.entries(EXPECTED)) for (const n of names) { assert.ok(!kind.has(n), `${n} is listed twice`); kind.set(n, k); }
const names = TOOLS.map((t) => t.name);
assert.deepStrictEqual(names.filter((n) => !kind.has(n)), [], 'every tool needs a decided mark in this test');
assert.deepStrictEqual([...kind.keys()].filter((n) => !names.includes(n)), [], 'and no mark is left for a tool that is gone');
for (const n of names) assert.deepStrictEqual(toolAnnotations(n), HINTS[kind.get(n)], n);

// The marks agree with what the bridge itself treats as a read.
const BRIDGE_READS = ['grip_health', 'grip_diagnose', 'list_files', 'get_result', 'wait_idle', 'snapshot', 'grip_measure', 'figma_comments', 'search_library'];
for (const n of EXPECTED.read) assert.ok(BRIDGE_READS.includes(n) || isRetrySafe(n), `${n} is marked read-only but the bridge treats it as a change`);
for (const [n, m] of Object.entries(MERGED_TOOLS)) {
  if (Object.values(m.map).some((method) => !isRetrySafe(method))) assert.strictEqual(toolAnnotations(n).readOnlyHint, false, `${n} can change something, so it is not read-only`);
}
assert.deepStrictEqual(toolAnnotations('a_tool_nobody_marked'), HINTS.destroy, 'an unmarked tool is never presented as safe');

// and they reach the agent, for every tool
const { PluginBridge } = await import('../dist/ws-server.js');
const { createSession } = await import('../dist/mcp-server.js');
const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
const live = createSession(new PluginBridge(0));
live.session.toolScopeSpec = 'all';
const [ct, st] = InMemoryTransport.createLinkedPair();
await live.server.connect(st);
const client = new Client({ name: 't', version: '0' }, { capabilities: {} });
await client.connect(ct);
const listed = (await client.listTools()).tools;
assert.strictEqual(listed.length, TOOLS.length - TOOL_CATEGORIES.figma_api.length - 1, 'the token tools and grip_usage are hidden: no token, no address');
for (const t of listed) assert.deepStrictEqual(t.annotations, HINTS[kind.get(t.name)], t.name);
console.log(`annotations.mjs OK (${listed.length} tools)`);
process.exit(0);
