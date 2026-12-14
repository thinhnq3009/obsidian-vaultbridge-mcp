import fs from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { patchFrontmatterContent } from "../src/backend/markdown.js";
import { createRegressionFixture, revisionOf, type RegressionFixture } from "./regressionFixtures.js";

let fixture: RegressionFixture;
const file = "Preserved.md";
beforeEach(async () => { fixture = await createRegressionFixture({ autoAgentEditAt: true }); });
afterEach(async () => { await fixture.close(); });

describe.each(["patch", "apply"] as const)("frontmatter integrity via %s", (mode) => {
  const update = (expectedRevision: string) => mode === "patch"
    ? fixture.backend.patchFrontmatter(file, "status", "done", "replace", true, expectedRevision)
    : fixture.backend.applyNoteEdits(file, expectedRevision, { sections: [],
      frontmatter: [{ field: "status", operation: "replace", value: "done", createIfMissing: true }],
    });

  it("changes only the requested property and timestamp, retaining exact nested numeric IDs", async () => {
    const body = "# Tài liệu\n\nBody stays.\n---\n\n";
    const content = "---\nstatus: open\nid: 9007199254740993 # keep\nnested:\n  ids: [9007199254740995.0, 0.123456789123456789, 1.234567891234567899e+27]\n---\n" + body;
    await fs.writeFile(path.join(fixture.vault, file), content);
    await expect(update("stale")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await fixture.bytes(file)).toEqual(Buffer.from(content));
    const result = await update(revisionOf(content));
    const bytes = await fixture.bytes(file);
    const text = bytes.toString();
    expect(result.revision).toBe(revisionOf(bytes));
    for (const token of ["status: done", "id: 9007199254740993 # keep", "9007199254740995.0", "0.123456789123456789", "1.234567891234567899e+27"]) {
      expect(text).toContain(token);
    }
    expect(text.endsWith(body)).toBe(true);
  });
});

it("does not replay the previous numeric token for a changed scalar or round existing sequence items", () => {
  const content = "---\namount: 1.2\nids: [9007199254740993, 0.123456789123456789]\n---\nBody";
  const updated = patchFrontmatterContent(content, "amount", 2.5, "replace", true);
  expect(updated).toContain("amount: 2.5");
  const appended = patchFrontmatterContent(updated, "ids", 3, "append", true);
  expect(appended).toContain("9007199254740993, 0.123456789123456789, 3");
});
