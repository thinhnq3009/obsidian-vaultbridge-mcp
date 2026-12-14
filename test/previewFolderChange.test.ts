import fs from "node:fs/promises";
import path from "node:path";

import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";

import type { AppConfig } from "../src/types.js";
import { workflowFixture } from "./workflowFixture.js";

let fixture: Awaited<ReturnType<typeof workflowFixture>>;
afterEach(async () => { vi.restoreAllMocks(); await fixture?.close(); });

const from = "Project";
const to = "Archive/Project";
const md = "Project/Reports/Report.md";
const previewDelete = { path: from, operation: "delete" };
const previewMove = { path: from, operation: "move", destination_path: to };
const move = (guard: string, destination = to) => fixture.call("move_path", {
  source_path: from, destination_path: destination, expected_tree_revision: guard,
});
const remove = (guard: string) => fixture.call("delete_path", {
  path: from, recursive: true, expected_tree_revision: guard,
});

async function seed(config: Partial<AppConfig> = {}) {
  fixture = await workflowFixture(config);
  await fs.mkdir(path.join(fixture.vault, from, "Reports"), { recursive: true });
  await fs.mkdir(path.join(fixture.vault, from, "Empty"));
  await fs.writeFile(path.join(fixture.vault, md), "old");
  await fs.writeFile(path.join(fixture.vault, from, "Image.bin"), Buffer.from([0xff, 0x00, 0x01]));
}

async function preview(args: typeof previewDelete) {
  const result = await fixture.call("preview_folder_change", args);
  expect(result.isError).not.toBe(true);
  return z.object({
    files: z.number(), folders: z.number(), bytes: z.number(),
    tree_revision: z.string().regex(/^tree-sha256:/u),
  }).parse(result.structuredContent);
}

it("previews an unchanged move including empty folders and attachments, then commits under a matching guard", async () => {
  await seed();
  const rename = vi.spyOn(fs, "rename");
  const result = await preview(previewMove);
  expect(result).toMatchObject({ files: 2, folders: 2, bytes: 6 });
  expect(await preview(previewMove)).toEqual(result);
  expect(rename).not.toHaveBeenCalled();
  expect(await fs.readdir(fixture.vault)).not.toContain("Archive");
  expect((await move(result.tree_revision)).structuredContent).toMatchObject({ movedFiles: 2 });
  expect(await fixture.bytes("Archive/" + md)).toEqual(Buffer.from("old"));
  expect((await fs.stat(path.join(fixture.vault, to, "Empty"))).isDirectory()).toBe(true);
});

it("binds a review to the operation and destination, and rejects an external same-size edit with no partial changes", async () => {
  await seed();
  const { tree_revision: guard } = await preview(previewMove);
  expect(JSON.stringify((await remove(guard)).content)).toContain("CONFLICT");
  expect(JSON.stringify((await move(guard, "Elsewhere/Project")).content)).toContain("CONFLICT");
  await fs.writeFile(path.join(fixture.vault, md), "new");
  const result = await move(guard);
  expect(result.isError).toBe(true);
  expect(JSON.stringify(result.content)).toContain("CONFLICT");
  expect(await fixture.bytes(md)).toEqual(Buffer.from("new"));
  expect(await fs.readdir(fixture.vault)).not.toContain("Archive");
  expect(await fs.readdir(fixture.vault)).not.toContain("Elsewhere");
});

it("detects a new descendant before deletion and permits a freshly reviewed delete", async () => {
  await seed();
  const before = await preview(previewDelete);
  await fs.writeFile(path.join(fixture.vault, from, "Empty", "New.md"), "new");
  expect(JSON.stringify((await remove(before.tree_revision)).content)).toContain("CONFLICT");
  expect(await fixture.bytes(md)).toEqual(Buffer.from("old"));
  const after = await preview(previewDelete);
  expect(after.files).toBe(3);
  expect(after.tree_revision).not.toBe(before.tree_revision);
  expect((await remove(after.tree_revision)).structuredContent).toMatchObject({ deletedFiles: 3 });
  expect(await fs.readdir(fixture.vault)).not.toContain(from);
});

it("allows read-only previews but not writes and never returns a partial digest", async () => {
  await seed({ readOnly: true, readPaths: [from] });
  const { tree_revision: guard } = await preview(previewDelete);
  expect((await remove(guard)).isError).toBe(true);
  expect((await fixture.call("preview_folder_change", previewMove)).isError).toBe(true);
  await fs.mkdir(path.join(fixture.vault, from, ".obsidian"));
  const result = await fixture.call("preview_folder_change", previewDelete);
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toBeUndefined();
  expect(JSON.stringify(result)).not.toContain(".obsidian");
});

it("bounds the entire tree, not just each directory", async () => {
  await seed({ maxTreeEntries: 3 });
  const result = await fixture.call("preview_folder_change", previewDelete);
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toBeUndefined();
  expect(JSON.stringify(result.content)).toContain("FILE_TOO_LARGE");
});

it("does not silently follow a symlink or omit it from the reviewed tree", async () => {
  await seed();
  await fs.symlink(path.join(fixture.vault, from, "Reports"), path.join(fixture.vault, from, "Alias"), process.platform === "win32" ? "junction" : "dir");
  expect((await fixture.call("preview_folder_change", previewDelete)).isError).toBe(true);
});

it("does not require a tree revision on legacy calls", async () => {
  await seed();
  expect((await fixture.call("move_path", { source_path: from, destination_path: to })).isError).not.toBe(true);
  expect((await fixture.call("delete_path", { path: to, recursive: true })).isError).not.toBe(true);
});
