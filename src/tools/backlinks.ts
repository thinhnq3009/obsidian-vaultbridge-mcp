import path from "node:path";

import remarkFrontmatter from "remark-frontmatter";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { SKIP, visit } from "unist-util-visit";
import { z } from "zod";

import type { VaultBackend } from "../backend/types.js";
import { normalizeVaultPathInput, vaultPathSchema, VaultError } from "../types.js";
import { errorResult, successResult } from "./common.js";
import type { ToolRegistrar } from "./common.js";

const parser = unified().use(remarkParse).use(remarkFrontmatter, ["yaml"]);
const notePath = vaultPathSchema.refine((p) => /\.md$/iu.test(p), "Expected a Markdown (.md) path.");
const inputSchema = z.object({
  path: notePath.describe("Existing readable Markdown note to check."),
  new_path: notePath.optional().describe("Hypothetical new path only; the destination is never opened or changed."),
  limit: z.number().int().min(1).max(100).default(30),
});
const locationSchema = z.object({
  path: z.string(),
  line: z.number().int().positive(),
  column: z.number().int().positive(),
  kind: z.enum(["wiki", "wiki_embed", "markdown", "markdown_embed"]),
  ambiguous: z.boolean(),
  impact: z.enum(["update", "unchanged", "review"]).optional(),
});
type Location = Pick<z.infer<typeof locationSchema>, "path" | "line" | "column" | "kind"> & { short: boolean };

function stem(raw: string) { return path.posix.normalize(raw).replace(/\.md$/iu, ""); }

function internalTarget(raw: string, markdown: boolean) {
  let link = raw.split("#", 1)[0]!.trim();
  if (markdown) {
    try { link = decodeURIComponent(link); } catch { return undefined; }
  }
  link = link.replace(/\\/gu, "/");
  return !link || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu.test(link) ? undefined : link;
}

function incoming(source: string, content: string, target: string, limit: number): Location[] {
  const hits: Location[] = [];
  const name = path.posix.basename(target);
  // Remark offsets exclude an initial BOM; keep source slices in exactly that coordinate system.
  const body = content.startsWith("\uFEFF") ? content.slice(1) : content;
  const tree = parser.parse(body);
  visit(tree, (node) => {
    if (!node.position || hits.length >= limit) return SKIP;
    const { start, end } = node.position;
    if (node.type === "link" || node.type === "image") {
      const link = internalTarget(node.url, true);
      if (link) {
        const resolved = link.startsWith("/") ? link.slice(1) : path.posix.join(path.posix.dirname(source), link);
        if (stem(resolved) === target) {
          hits.push({ path: source, line: start.line, column: start.column, kind: node.type === "link" ? "markdown" : "markdown_embed", short: false });
        }
      }
      return SKIP;
    }
    if (node.type !== "text" || start.offset === undefined || end.offset === undefined) return;
    // Read source ranges, not decoded text: escapes and CRLF must not shift columns.
    const lines = body.slice(start.offset, end.offset).split(/\r\n|\r|\n/u);
    for (const [i, line] of lines.entries()) {
      for (const match of line.matchAll(/!?\[\[([^[\]|]+)(?:\|[^[\]]*)?\]\]/gu)) {
        if (hits.length >= limit) return SKIP;
        if (line[match.index - 1] === "\\") continue;
        const link = internalTarget(match[1]!, false);
        if (!link) continue;
        const short = !link.includes("/");
        const literal = /^\.\.?\//u.test(link) ? path.posix.join(path.posix.dirname(source), link) : link.replace(/^\//u, "");
        if (stem(literal) !== (short ? name : target)) continue;
        hits.push({ path: source, line: start.line + i, column: (i ? 1 : start.column) + match.index,
          kind: match[0].startsWith("!") ? "wiki_embed" : "wiki", short });
      }
    }
  });
  return hits;
}

// Use ordinary scoped search for discovery and a separate authorized read for
// every candidate. Never use global vault paths, or count unreadable matches.
async function report(backend: VaultBackend, input: z.infer<typeof inputSchema>) {
  if (!backend.capabilities.filesystem) throw new VaultError("Backlinks require filesystem mode.", { code: "UNSUPPORTED_CAPABILITY" });
  const target = (await backend.readNote(input.path)).path ?? input.path;
  const targetStem = stem(target);
  const name = path.posix.basename(targetStem);
  const proposed = input.new_path ? stem(normalizeVaultPathInput(input.new_path)) : undefined;
  const visited = new Set<string>([target]);
  let cursor: string | undefined;
  let remainingBytes = 8 * 1024 * 1024;
  let incomplete = false;
  let duplicate = false;
  const hits: Location[] = [];
  pages: for (let page = 0; page < 20; page++) {
    const result = await backend.search({ match: "exact", sort: "path", limit: 100, ...(cursor ? { cursor } : {}) });
    for (const entry of result.results) {
      if (visited.has(entry.path) || !/\.md$/iu.test(entry.path)) continue;
      visited.add(entry.path);
      // Once the result is full we only need to check for ambiguous basenames.
      const sameName = path.posix.basename(stem(entry.path)) === name;
      if (hits.length > input.limit && (!sameName || duplicate)) continue;
      let note;
      try { note = await backend.readNote(entry.path); }
      catch (error) {
        if (error instanceof VaultError && ["NOT_FOUND", "ACCESS_DENIED"].includes(error.code)) continue;
        throw error;
      }
      if (sameName) duplicate = true;
      remainingBytes -= Buffer.byteLength(note.content, "utf8");
      if (remainingBytes < 0) { incomplete = true; break pages; }
      if (hits.length <= input.limit) hits.push(...incoming(entry.path, note.content, targetStem, input.limit + 1 - hits.length));
    }
    cursor = result.nextCursor;
    if (!cursor) break;
    if (page === 19) incomplete = true;
  }
  const links = hits.slice(0, input.limit).map(({ short, ...location }) => {
    const ambiguous = short && (duplicate || incomplete);
    const unchanged = proposed === targetStem || (short && proposed && path.posix.basename(proposed) === name);
    const impact = ambiguous ? "review" : unchanged ? "unchanged" : "update";
    return { ...location, ambiguous, ...(proposed ? { impact } : {}) };
  });
  return { path: target, links, truncated: incomplete || hits.length > input.limit };
}

export const registerBacklinksTool: ToolRegistrar = (server, backend) => {
  server.registerTool("obsidian_backlinks", {
    title: "Review Backlinks and Rename Impact",
    description: "Locate incoming Markdown and wiki links in readable, searchable notes. Ambiguous references require review. Does not move, rewrite or test destination availability.",
    inputSchema,
    outputSchema: z.object({ path: z.string(), links: z.array(locationSchema), truncated: z.boolean() }),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => {
    try {
      const result = await report(backend, input);
      return successResult(result.truncated ? "Partial backlink report; no changes made." : "Backlinks checked; no changes made.", result);
    } catch (error) { return errorResult(error); }
  });
};
