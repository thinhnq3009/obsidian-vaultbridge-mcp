import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";

// These describe the whole tool, not its safest argument combination. In
// particular write/create can replace data, and even add-node rewrites a Canvas.
// Neither authorization nor optimistic revision checks depend on this metadata.
const read = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const append = { ...read, readOnlyHint: false, idempotentHint: false };
const change = { ...append, destructiveHint: true };
const folder = { ...append, idempotentHint: true };

export const toolHints = {
  obsidian_list_files: read,
  obsidian_read_note: read,
  obsidian_read_note_section: read,
  obsidian_read_note_metadata: read,
  obsidian_read_canvas: read,
  obsidian_write_note: change,
  obsidian_write_notes_bulk: change,
  obsidian_create_canvas: change,
  obsidian_update_canvas: change,
  obsidian_delete_canvas: change,
  obsidian_append_to_note: append,
  obsidian_apply_note_edits: change,
  obsidian_patch_heading: change,
  obsidian_patch_frontmatter: change,
  obsidian_search: read,
  obsidian_search_content_advanced: read,
  obsidian_add_canvas_node: change,
  obsidian_update_canvas_node: change,
  obsidian_remove_canvas_node: change,
  obsidian_add_canvas_edge: change,
  obsidian_update_canvas_edge: change,
  obsidian_remove_canvas_edge: change,
  obsidian_move_path: change,
  obsidian_rename_path: change,
  obsidian_delete_path: change,
  obsidian_stat_path: read,
  obsidian_tree: read,
  obsidian_create_folder: folder,
  obsidian_backend_status: read,
  // Health can create and remove a cache probe. Opening a file changes UI state.
  obsidian_vault_health: change,
  obsidian_rebuild_search_index: change,
  obsidian_get_active_file: read,
  obsidian_open_file: change,
  obsidian_backlinks: read,
  obsidian_preview_note_edits: read,
  obsidian_preview_folder_change: read,
} as const satisfies Record<string, ToolAnnotations>;

export function toolAnnotations(name: string): ToolAnnotations {
  // An unclassified tool must not inherit a read-only or safe-retry claim.
  return Object.hasOwn(toolHints, name) ? { ...toolHints[name as keyof typeof toolHints] }
    : { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };
}
