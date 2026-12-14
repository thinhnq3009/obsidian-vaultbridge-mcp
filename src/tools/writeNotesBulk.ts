import { z } from "zod";
import type { MutationResult } from "../backend/types.js";
import { VaultError } from "../types.js";

import { noteEditPathSchema } from "./noteEditPath.js";
import type { ToolRegistrar } from "./common.js";
import { errorResult, successResult } from "./common.js";

const fileSchema = z.object({
  path: noteEditPathSchema.describe("Relative markdown file path inside the vault."),
  content: z.string().describe("Full note content to write."),
  mode: z.enum(["create", "replace"]).default("create").describe("Create a new note or replace an existing note."),
  overwrite: z.boolean().optional().describe("Compatibility alias for mode=replace."),
  expected_revision: z.string().optional().describe("Required when replacing an existing note."),
});

const inputSchema = z.object({
  receipt_on_error: z.boolean().default(false).describe("Return a structured partial receipt on failure, without retries or rollback."),
  files: z.array(fileSchema).min(1).describe("Markdown notes to create or safely replace."),
});

const outputSchema = z.object({
  written: z.array(
    z.object({
      path: z.string(),
      message: z.string(),
      revision: z.string().optional(),
    }),
  ),
  count: z.number().int().nonnegative(),
  failed: z.object({
    phase: z.enum(["preflight", "write"]),
    index: z.number().int().nonnegative().nullable().describe("Zero-based index. A batch preflight may fail without identifying an item."),
    path: z.string().optional(), code: z.string(),
    outcome: z.enum(["committed", "not_committed", "unknown"]),
  }).optional(),
  unattempted: z.number().int().nonnegative().optional(),
});

const rejected = new Set([
  "INVALID_QUERY", "INVALID_PATH", "INVALID_MARKDOWN", "INVALID_ENCODING", "READ_ONLY", "CONFLICT", "NOT_FOUND",
  "FILE_TOO_LARGE", "ALREADY_EXISTS", "UNSUPPORTED_CAPABILITY",
]);
const recognized = new Set([...rejected, "ACCESS_DENIED", "INDEX_ERROR", "CLEANUP_ERROR"]);

function receipt(error: unknown, written: MutationResult[], files: { path: string }[], preflight: boolean) {
  const code = error instanceof VaultError && recognized.has(error.code) ? error.code : "TOOL_ERROR";
  const details = error instanceof VaultError ? error.details : undefined;
  const committed = details && typeof details === "object" && "committed" in details && details.committed === true;
  const failure = preflight ? undefined : files[written.length];
  const outcome = committed ? "committed" : preflight || rejected.has(code) ? "not_committed" : "unknown";
  return {
    isError: true,
    // No raw backend details, untrusted messages, absolute paths or note content.
    content: [{ type: "text" as const, text: `${code}: Bulk stopped after ${written.length} successful items. Check the receipt before retrying.` }],
    structuredContent: {
      written: written.map(({ path, revision }) => ({ path, message: "Completed.", ...(revision ? { revision } : {}) })),
      count: written.length,
      failed: { phase: preflight ? "preflight" : "write", index: preflight ? null : written.length,
        ...(failure && code !== "ACCESS_DENIED" ? { path: failure.path } : {}), code, outcome },
      unattempted: files.length - written.length - (failure ? 1 : 0),
    },
  };
}

export const registerWriteNotesBulkTool: ToolRegistrar = (server, client) => {
  server.registerTool(
    "obsidian_write_notes_bulk",
    {
      title: "Write Obsidian Notes Bulk",
      description: "Write notes sequentially. Earlier writes remain if an item fails. Set receipt_on_error to review partial results.",
      inputSchema,
      outputSchema,
    },
    async ({ files, receipt_on_error: report }) => {
      const written: MutationResult[] = [];
      let preflight = true;
      try {
        await client.preflightWriteNotes?.(files.map((file) => file.path));
        preflight = false;
        for (const file of files) {
          const mode = file.overwrite ? "replace" : file.mode;
          written.push(await client.writeNote(file.path, file.content, { mode, ...(file.expected_revision ? { expectedRevision: file.expected_revision } : {}) }));
        }

        return successResult(`Wrote ${written.length} note${written.length === 1 ? "" : "s"}.`, { written, count: written.length });
      } catch (error) {
        return report ? receipt(error, written, files, preflight) : errorResult(error);
      }
    },
  );
};
