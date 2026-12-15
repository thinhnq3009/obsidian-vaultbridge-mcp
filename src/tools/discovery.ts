import type { McpServer, RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import { normalizeObjectSchema } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import { toJsonSchemaCompat } from "@modelcontextprotocol/sdk/server/zod-json-schema-compat.js";
import { ListToolsRequestSchema, ToolSchema } from "@modelcontextprotocol/sdk/types.js";

import type { PathAction } from "../auth/grants.js";
import { discoverableTools } from "../backend/authorized.js";
import type { VaultBackend } from "../backend/types.js";
import type { toolHints } from "./annotations.js";

// Minimum actions for a supported invocation. Optional flags and data-specific
// paths can require more actions. Null marks operations unsupported in OAuth.
const editCanvas = ["readNote", "writeFile"] as const;
const requirements = {
  obsidian_list_files: ["listFiles"],
  obsidian_read_note: ["readNote"],
  obsidian_read_note_section: ["readNote"],
  obsidian_read_note_metadata: ["readNoteMetadata"],
  obsidian_read_canvas: ["readNote"],
  obsidian_write_note: ["writeNote"],
  obsidian_write_notes_bulk: ["writeNote"],
  obsidian_create_canvas: ["writeFile"],
  obsidian_update_canvas: editCanvas,
  obsidian_delete_canvas: ["deletePath"],
  obsidian_append_to_note: ["appendToNote"],
  obsidian_apply_note_edits: ["applyNoteEdits"],
  obsidian_patch_heading: ["patchHeading"],
  obsidian_patch_frontmatter: ["patchFrontmatter"],
  obsidian_search: ["search"],
  obsidian_search_content_advanced: ["search"],
  obsidian_add_canvas_node: editCanvas,
  obsidian_update_canvas_node: editCanvas,
  obsidian_remove_canvas_node: editCanvas,
  obsidian_add_canvas_edge: editCanvas,
  obsidian_update_canvas_edge: editCanvas,
  obsidian_remove_canvas_edge: editCanvas,
  obsidian_move_path: ["movePath"],
  obsidian_rename_path: ["movePath"],
  obsidian_delete_path: ["statPath", "deletePath"],
  obsidian_stat_path: ["statPath"],
  obsidian_tree: ["statPath", "listFiles"],
  obsidian_create_folder: ["createFolder"],
  obsidian_backend_status: null,
  obsidian_vault_health: null,
  obsidian_rebuild_search_index: null,
  obsidian_get_active_file: null,
  obsidian_open_file: null,
  obsidian_backlinks: ["search", "readNote"],
  obsidian_preview_note_edits: ["readNote"],
  obsidian_preview_folder_change: ["readNote"],
} as const satisfies Record<keyof typeof toolHints, readonly PathAction[] | null>;

/** Replace only tools/list. Disabling SDK registrations would also change tools/call. */
export function installScopedDiscovery(server: McpServer, backend: VaultBackend, catalog: ReadonlyMap<string, RegisteredTool>): void {
  server.server.setRequestHandler(ListToolsRequestSchema, async () => {
    const visible = await discoverableTools(backend, requirements);
    return {
      tools: [...catalog].filter(([name, tool]) => tool.enabled && visible.has(name))
        .map(([name, tool]) => describeTool(name, tool)),
    };
  });
}

// Use the SDK's public registration handles and schema conversions, not its
// private registry. Contract tests compare descriptors against the SDK list.
function describeTool(name: string, tool: RegisteredTool) {
  const input = normalizeObjectSchema(tool.inputSchema);
  const output = normalizeObjectSchema(tool.outputSchema);
  return ToolSchema.parse({
    name, title: tool.title, description: tool.description, annotations: tool.annotations,
    execution: tool.execution, _meta: tool._meta,
    inputSchema: input ? toJsonSchemaCompat(input, { strictUnions: true, pipeStrategy: "input" }) : { type: "object", properties: {} },
    ...(output ? { outputSchema: toJsonSchemaCompat(output, { strictUnions: true, pipeStrategy: "output" }) } : {}),
  });
}
