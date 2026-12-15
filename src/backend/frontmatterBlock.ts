import { VaultError } from "../types.js";

/** One source boundary for YAML edits and server-managed timestamps. */
export function splitFrontmatter(content: string) {
  const bom = content.startsWith("\uFEFF") ? "\uFEFF" : "";
  const source = content.slice(bom.length);
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const match = /^(---[ \t]*\r?\n)([\s\S]*?)^---[ \t]*(?:\r?\n|$)/mu.exec(source);
  // A thematic break elsewhere in the body is not frontmatter.
  const block = match?.index === 0 ? match : null;
  if (!block && /^---[ \t]*(?:\r?\n|$)/u.test(source)) throw new VaultError("Unclosed YAML frontmatter.", { code: "INVALID_MARKDOWN" });
  const yaml = block?.[2] ?? "";
  return { bom, source, newline, block, yaml, body: block ? source.slice(block[0].length) : source };
}
