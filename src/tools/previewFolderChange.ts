import { z } from "zod";

import { VaultError, vaultPathSchema } from "../types.js";
import type { ToolRegistrar } from "./common.js";
import { errorResult, successResult } from "./common.js";

export const treeRevisionSchema = z.string().regex(/^tree-sha256:[a-f0-9]{64}$/u)
  .describe("Optional folder guard returned by obsidian_preview_folder_change. It is bound to this operation and destination.");

export const registerPreviewFolderChangeTool: ToolRegistrar = (server, backend) => {
  server.registerTool("obsidian_preview_folder_change", {
    title: "Preview a Recursive Folder Change",
    description: "Read-only counts and tree revision for a proposed recursive delete or move. Review, then pass the tree_revision as expected_tree_revision to the separate operation. No files moved or deleted.",
    inputSchema: z.object({
      path: vaultPathSchema, operation: z.enum(["delete", "move"]),
      destination_path: vaultPathSchema.optional().describe("Required for move, omitted for delete."),
    }),
    outputSchema: z.object({
      path: z.string(), operation: z.enum(["delete", "move"]), destination_path: z.string().optional(),
      files: z.number().int(), folders: z.number().int(), bytes: z.number().int(), tree_revision: treeRevisionSchema,
    }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ path, operation, destination_path: destination }) => {
    try {
      if (!backend.previewFolderChange) throw new VaultError("Tree preview requires filesystem mode.", { code: "UNSUPPORTED_CAPABILITY" });
      if ((operation === "move") !== (destination !== undefined)) {
        throw new VaultError("Provide destination_path only for moves.", { code: "INVALID_QUERY" });
      }
      const { treeRevision, destinationPath, ...counts } = await backend.previewFolderChange(path, destination);
      return successResult("Folder preview only. No changes made.", {
        ...counts, operation, tree_revision: treeRevision, ...(destinationPath ? { destination_path: destinationPath } : {}),
      });
    } catch (error) { return errorResult(error); }
  });
};
