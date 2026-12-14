import fs from "node:fs/promises";
import path from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createMcpServer } from "../src/server.js";
import { createRegressionFixture, revisionOf, type RegressionFixture } from "./regressionFixtures.js";

let fixture: RegressionFixture;
let client: Client;
let server: ReturnType<typeof createMcpServer>;

beforeEach(async () => {
  fixture = await createRegressionFixture();
  server = createMcpServer(fixture.backend);
  client = new Client({ name: "integrity-test", version: "1" });
  const [peer, local] = InMemoryTransport.createLinkedPair();
  await server.connect(local);
  await client.connect(peer);
});

afterEach(async () => {
  vi.restoreAllMocks();
  try { await client.close(); }
  finally { try { await server.close(); } finally { await fixture.close(); } }
});

describe("lossless text edits", () => {
  it("refuses to transform or replace a legacy note, even with the current raw revision", async () => {
    const bytes = Buffer.concat([Buffer.from("# Details\nCaf"), Buffer.from([0xe9, 10])]);
    const name = "Legacy.md";
    await fs.writeFile(path.join(fixture.vault, name), bytes);
    const revision = revisionOf(bytes);
    const attempts = [
      ["append_to_note", { content: "!" }],
      ["patch_heading", { heading: "Details", content: "!" }],
      ["patch_frontmatter", { field: "status", value: "done" }],
      ["apply_note_edits", { section_edits: [{ heading: "Details", content: "new" }] }],
      ["write_note", { mode: "replace", content: "replacement" }],
    ] as const;
    for (const [tool, args] of attempts) {
      const result = await client.callTool({ name: "obsidian_" + tool, arguments: { ...args, path: name, expected_revision: revision } });
      expect(result.isError, tool).toBe(true);
      expect(JSON.stringify(result.content)).toContain("UTF-8");
      expect(await fixture.bytes(name)).toEqual(bytes);
    }
    await expect(fixture.backend.appendToNote(name, "!", "stale")).rejects.toMatchObject({ code: "CONFLICT" });
    await fixture.backend.movePath(name, "Backup.md", { expectedRevision: revision });
    expect(await fixture.bytes("Backup.md")).toEqual(bytes);
  });

  it("rejects a NUL-bearing binary and a printable attachment without changing raw bytes", async () => {
    for (const [name, bytes] of [["Binary.md", Buffer.from([2, 0, 3])], ["Report.pdf", Buffer.from("%PDF-1.4\n")]] as const) {
      await fs.writeFile(path.join(fixture.vault, name), bytes);
      const result = await client.callTool({ name: "obsidian_append_to_note", arguments: { path: name, content: "!", expected_revision: revisionOf(bytes) } });
      expect(result.isError).toBe(true);
      expect(await fixture.bytes(name)).toEqual(bytes);
    }
  });

  it("does not introduce invalid text on create, replacement or append", async () => {
    const note = await fixture.backend.writeNote("Clean.md", "test");
    for (const content of ["bad\0value", "\uD83D", "\uDC01"]) {
      await expect(fixture.backend.writeNote("New.md", content)).rejects.toMatchObject({ code: "INVALID_ENCODING" });
      await expect(fixture.backend.writeNote("Clean.md", content, { mode: "replace", expectedRevision: note.revision }))
        .rejects.toMatchObject({ code: "INVALID_ENCODING" });
      const append = await client.callTool({ name: "obsidian_append_to_note", arguments: { path: "Clean.md", content, expected_revision: note.revision } });
      expect(append.isError).toBe(true);
      expect(await fixture.bytes("Clean.md")).toEqual(Buffer.from("test"));
      expect((await fixture.backend.statPath("New.md")).exists).toBe(false);
    }
  });

  it("preserves BOM, CRLF, Unicode, and a genuine replacement character", async () => {
    const original = "\uFEFF# Ghi chú\r\nLiteral \uFFFD\r\n";
    const note = await fixture.backend.writeNote("Valid.md", original);
    const updated = await fixture.backend.appendToNote("Valid.md", "OK", note.revision);
    expect(await fixture.bytes("Valid.md")).toEqual(Buffer.from(original + "OK"));
    expect(updated.revision).toBe(revisionOf(original + "OK"));
  });
});

describe("stat tool", () => {
  it("returns basic file facts without reading attachments as notes", async () => {
    const metadata = vi.spyOn(fixture.backend, "readNoteMetadata");
    for (const [name, bytes] of [["YAML.txt", Buffer.from("---\nbad: [\n---\n")], ["Attachment.png", Buffer.from([0x89, 0x50, 0, 9])]] as const) {
      await fs.writeFile(path.join(fixture.vault, name), bytes);
      const result = await client.callTool({ name: "obsidian_stat_path", arguments: { path: name } });
      expect(result.structuredContent).toMatchObject({
        path: name, kind: "file", size: bytes.length, revision: revisionOf(bytes),
        tagsCount: null, frontmatterKeys: null,
      });
      const facts = result.structuredContent as Record<string, unknown>;
      expect(typeof facts.mtime).toBe("number");
      expect(typeof facts.ctime).toBe("number");
    }
    expect(metadata).not.toHaveBeenCalled();
    const note = await client.callTool({ name: "obsidian_stat_path", arguments: { path: "Comments.md" } });
    const facts = note.structuredContent as Record<string, unknown>;
    expect(facts.tagsCount).toBe(2);
    expect(facts.frontmatterKeys).toContain("status");
    expect(metadata).toHaveBeenCalledOnce();
  });
});
