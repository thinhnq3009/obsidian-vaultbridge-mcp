import { vaultPathSchema } from "../types.js";

// Note tools operate on text. File-management and Canvas tools have separate
// contracts, and must still be able to handle non-note paths and raw revisions.
export const noteEditPathSchema = vaultPathSchema.refine(
  (name) => /\.(?:md|markdown|txt)$/iu.test(name),
  "Note edits require a Markdown or text file (.md, .markdown or .txt); attachments are not editable notes.",
);
