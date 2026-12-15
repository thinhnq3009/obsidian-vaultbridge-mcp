import fs from "node:fs/promises";
import path from "node:path";

import { afterEach, expect, it } from "vitest";
import { workflowFixture } from "./workflowFixture.js";

let fixture: Awaited<ReturnType<typeof workflowFixture>>;
afterEach(async () => { await fixture?.close(); });

async function seed() {
  fixture = await workflowFixture({ readOnly: true, readPaths: ["Notes", "Inbox"], maxSearchResults: 2 });
  for (const name of ["Notes", "Inbox", "Private"]) await fs.mkdir(path.join(fixture.vault, name));
  const put = (name: string, text: string) => fs.writeFile(path.join(fixture.vault, name), text);
  await put("Notes/Plan A.md", "# Plan\n");
  await put("Inbox/Links.md", [
    "[[Notes/Plan A#Steps|guide]] ![[Notes/Plan A#^block]]",
    "[read](../Notes/Plan%20A.md#Steps) ![embed](../Notes/Plan%20A.md)",
    "Draft: [[Plan A]]",
    "`[[Plan A]]` [external](https://example.org/Notes/Plan%20A.md)",
    "~~~md", "[[Plan A]]", "~~~",
  ].join("\r\n"));
  await put("Private/Other.md", "[[Plan A]]");
  await put("Private/Plan A.md", "# Not in the visible set");
  await fixture.backend.rebuildSearchIndex();
  return put;
}

it("finds incoming locations in readable Markdown, not code, external links or hidden notes", async () => {
  await seed();
  const before = await fixture.bytes("Inbox/Links.md");
  const result = await fixture.call("backlinks", { path: "Notes/Plan A.md", new_path: "Elsewhere/Plan A.md" });
  expect(result.structuredContent).toMatchObject({
    truncated: false,
    links: [
      { path: "Inbox/Links.md", line: 1, column: 1, kind: "wiki", impact: "update", ambiguous: false },
      { line: 1, column: 30, kind: "wiki_embed", impact: "update", ambiguous: false },
      { line: 2, column: 1, kind: "markdown", impact: "update" },
      { line: 2, kind: "markdown_embed", impact: "update" },
      { line: 3, column: 8, kind: "wiki", impact: "unchanged", ambiguous: false },
    ],
  });
  expect(JSON.stringify(result)).not.toContain("Private");
  expect(await fixture.bytes("Inbox/Links.md")).toEqual(before);
  expect(await fs.readdir(path.join(fixture.vault, "Notes"))).toEqual(["Plan A.md"]);
  expect((await fixture.call("backlinks", { path: "Private/Plan A.md" })).isError).toBe(true);
});

it("reports ambiguous short links rather than guessing across pages, and bounds the result", async () => {
  const put = await seed();
  await put("Inbox/Plan A.md", "# Also visible");
  await fixture.backend.rebuildSearchIndex();
  const input = { path: "Notes/Plan A.md", new_path: "Notes/Outcome.md" };
  const result = await fixture.call("backlinks", input);
  expect(result.structuredContent).toMatchObject({
    links: [
      { ambiguous: false }, { ambiguous: false }, { ambiguous: false }, { ambiguous: false },
      { ambiguous: true, impact: "review" },
    ],
  });
  const bounded = await fixture.call("backlinks", { ...input, limit: 1 });
  expect(bounded.structuredContent).toMatchObject({ truncated: true, links: [{ line: 1 }] });
});

it("uses BOM-free source coordinates for links at the start and after a CRLF heading", async () => {
  const put = await seed();
  await put("Notes/Việt Nam.md", "# Việt Nam");
  await put("Inbox/A.md", "\uFEFF[[Việt Nam]]");
  await put("Inbox/B.md", "\uFEFF# Heading\r\n![[Việt Nam#Details|a]]");
  await fixture.backend.rebuildSearchIndex();
  const result = await fixture.call("backlinks", { path: "Notes/Việt Nam.md" });
  expect(result.structuredContent).toMatchObject({
    truncated: false, links: [
      { line: 1, column: 1, kind: "wiki" },
      { line: 2, column: 1, kind: "wiki_embed" },
    ],
  });
});
