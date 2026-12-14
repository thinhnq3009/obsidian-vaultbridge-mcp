import fs from "node:fs/promises";
import path from "node:path";

import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";

import { VaultSearchService } from "../src/backend/search.js";
import { unifiedPreview } from "../src/backend/unifiedPreview.js";
import { regressionNotes, revisionOf } from "./regressionFixtures.js";
import { workflowFixture } from "./workflowFixture.js";

let fixture: Awaited<ReturnType<typeof workflowFixture>>;
afterEach(async () => { vi.restoreAllMocks(); await fixture?.close(); });

const plan = {
  path: "BOM-CRLF.md", expected_revision: revisionOf(regressionNotes["BOM-CRLF.md"]),
  frontmatter_updates: [{ field: "status", value: "draft" }, { field: "status", value: "done" }],
  section_edits: [{ heading: "Target", content: "First" }, { heading: "Target", content: "Next 🚀", operation: "append" }],
};

it("previews ordered edits without a mutation and requires a fresh revision to apply", async () => {
  fixture = await workflowFixture({ autoAgentEditAt: true });
  const note = path.join(fixture.vault, plan.path);
  const handle = await fs.open(note, "a+");
  try {
    const before = await handle.stat();
    const sync = vi.spyOn(VaultSearchService.prototype, "synchronize");
    const rename = vi.spyOn(fs, "rename");
    const result = await fixture.call("preview_note_edits", plan);
    expect(result.structuredContent).toMatchObject({ revision: plan.expected_revision, changed: true, truncated: false, timestamp_at_apply: true });
    const diff = z.object({ diff: z.string() }).parse(result.structuredContent).diff;
    expect(diff).toContain("--- a/BOM-CRLF.md\n+++ b/BOM-CRLF.md\n@@");
    expect(diff).toContain("+status: done");
    expect(diff).toContain("+agents_edit_at:");
    expect(diff).not.toContain("draft");
    expect(diff).toContain("+First\r\n+Next 🚀");
    expect(diff).toContain("-Old\r\n");
    expect(sync).not.toHaveBeenCalled();
    expect(rename).not.toHaveBeenCalled();
    expect((await handle.stat()).mtimeMs).toBe(before.mtimeMs);
    expect(revisionOf(await handle.readFile())).toBe(plan.expected_revision);
    await handle.appendFile("External change");
    for (const name of ["preview_note_edits", "apply_note_edits"]) {
      expect(JSON.stringify((await fixture.call(name, plan)).content)).toContain("CONFLICT");
    }
  } finally {
    await handle.close();
  }
});

it("honors read-only scopes, no-ops, projection limits and final size including the stamp", async () => {
  fixture = await workflowFixture({ readOnly: true, readPaths: [plan.path], autoAgentEditAt: true, maxFileSizeBytes: 250 });
  const preview = (args: Record<string, unknown>) => fixture.call("preview_note_edits", { ...plan, ...args });
  const noop = await preview({ frontmatter_updates: [{ field: "status", value: "open" }], section_edits: [] });
  expect(noop.structuredContent).toMatchObject({ diff: "", changed: false, timestamp_at_apply: false });
  const bounded = await preview({ max_chars: 60 });
  expect(bounded.structuredContent).toMatchObject({ truncated: true });
  expect(z.object({ diff: z.string() }).parse(bounded.structuredContent).diff).toHaveLength(60);
  for (const [args, code] of [
    [{ path: "Comments.md" }, "ACCESS_DENIED"],
    [{ section_edits: [{ heading: "Target", content: "x".repeat(120) }] }, "FILE_TOO_LARGE"],
    [{ section_edits: [{ heading: "Not there", content: "X" }] }, "HEADING_NOT_FOUND"],
    [{ frontmatter_updates: [{ field: "agents_edit_at", value: "X" }] }, "ACCESS_DENIED"],
  ] as const) {
    const result = await preview(args);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(JSON.stringify(result.content)).toContain(code);
  }
  expect((await fixture.call("apply_note_edits", plan)).isError).toBe(true);
});

it("skips unchanged runs, marks incomplete last lines and never truncates inside an emoji", () => {
  const notes = "body\n".repeat(3000);
  const render = (limit: number) => unifiedPreview("A.md", notes + "old", "new\n" + notes + "🚀", limit);
  const full = render(500);
  expect(full.truncated).toBe(false);
  expect(full.diff).toContain("@@ -0,0 +1,1 @@\n+new");
  expect(full.diff).toContain("\\ No newline at end of file");
  expect(full.diff).not.toContain("body");
  const stop = full.diff.indexOf("🚀");
  expect(render(stop + 1)).toEqual({ diff: full.diff.slice(0, stop), truncated: true });
});
