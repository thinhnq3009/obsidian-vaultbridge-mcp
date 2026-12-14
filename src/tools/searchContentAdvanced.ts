import { z } from "zod";

import type { ToolRegistrar } from "./common.js";
import { errorResult, successResult } from "./common.js";

const jsonValueSchema: z.ZodType<unknown> = z.lazy(() => z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(jsonValueSchema), z.record(z.string(), jsonValueSchema)]));

const inputSchema = z.object({
  query: z.string().optional(),
  folder: z.string().optional(),
  tag: z.string().optional(),
  regex: z.string().max(256).optional(),
  frontmatter: z.record(z.string(), jsonValueSchema).optional(),
  case_sensitive: z.boolean().default(false),
  modified_since: z.iso.datetime({ offset: true })
    .refine((value) => /T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/u.test(value) && Number.isFinite(Date.parse(value)),
      "Use an ISO timestamp with seconds, up to three fractional digits and Z or a numeric offset.")
    .optional().describe("Inclusive filesystem modification time, e.g. 2026-01-15T12:00:00+07:00."),
  limit: z.number().int().min(1).max(50).default(20),
  cursor: z.string().optional(),
  sort: z.enum(["relevance", "path", "modified_desc"]).default("relevance").describe("modified_desc sorts by filesystem modification time, newest first, then path."),
});

const outputSchema = z.object({
  results: z.array(z.object({ path: z.string(), score: z.number().optional(), snippet: z.string().optional(), modified_at: z.iso.datetime().optional() })),
  nextCursor: z.string().optional(),
});

export const registerSearchContentAdvancedTool: ToolRegistrar = (server, backend) => {
  server.registerTool(
    "obsidian_search_content_advanced",
    {
      title: "Advanced Vault Search",
      description: "Search note content, paths, tags, frontmatter, and bounded regular expressions without requiring Obsidian.",
      inputSchema,
      outputSchema,
    },
    async ({ query, folder, tag, regex, frontmatter, case_sensitive: caseSensitive, modified_since: modifiedSince, limit, cursor, sort }) => {
      try {
        const result = await backend.search({
          match: "exact",
          ...(query !== undefined ? { query } : {}), ...(folder !== undefined ? { folder } : {}), ...(tag !== undefined ? { tag } : {}),
          ...(regex !== undefined ? { regex } : {}), ...(frontmatter !== undefined ? { frontmatter } : {}), caseSensitive, limit,
          ...(modifiedSince !== undefined ? { modifiedSince: Date.parse(modifiedSince) } : {}),
          ...(cursor !== undefined ? { cursor } : {}), sort,
        });
        return successResult(`Found ${result.results.length} advanced search result${result.results.length === 1 ? "" : "s"}.`, result);
      } catch (error) {
        return errorResult(error);
      }
    },
  );
};
