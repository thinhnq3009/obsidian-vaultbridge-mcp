import fs from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createRegressionFixture, type RegressionFixture } from "./regressionFixtures.js";

let fixture: RegressionFixture;
beforeEach(async () => { fixture = await createRegressionFixture({ maxTreeEntries: 1 }); });
afterEach(async () => { vi.restoreAllMocks(); await fixture.close(); });

it("distinguishes a regular file from an existing or newly created directory", async () => {
  const { backend } = fixture;
  const before = await fixture.bytes("Comments.md");
  await expect(backend.createFolder("Comments.md")).rejects.toMatchObject({ code: "ALREADY_EXISTS" });
  expect(await fixture.bytes("Comments.md")).toEqual(before);
  expect(await backend.createFolder("Notes")).toEqual({ path: "Notes", created: true });
  expect(await backend.createFolder("Notes")).toEqual({ path: "Notes", created: false });
});

it("rejects descendants and over-limit moves without changing either tree", async () => {
  const { backend, vault } = fixture;
  await backend.writeNote("Source/One.md", "one");
  await expect(backend.movePath("Source", "Source/New/Archive")).rejects.toMatchObject({ code: "INVALID_PATH" });
  expect(await fs.readdir(path.join(vault, "Source"))).toEqual(["One.md"]);
  await backend.writeNote("Source/Two.md", "two");
  await backend.createFolder("Existing");
  await expect(backend.movePath("Source", "Existing/New/Archive")).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  expect(await fs.readdir(path.join(vault, "Existing"))).toEqual([]);
  expect(await fs.readdir(path.join(vault, "Source")).then(names => names.sort())).toEqual(["One.md", "Two.md"]);
});

it("cleans up only newly created empty parents on a failed rename, and can retry a sibling move", async () => {
  const { backend, vault } = fixture;
  await backend.writeNote("Source/One.md", "one");
  await backend.createFolder("Existing");
  vi.spyOn(fs, "rename").mockRejectedValueOnce(new Error("rename denied"));
  await expect(backend.movePath("Source", "Existing/New/Sub/Archive")).rejects.toThrow("rename denied");
  expect(await fs.readdir(path.join(vault, "Existing"))).toEqual([]);
  await expect(backend.movePath("Source", "Archive")).resolves.toMatchObject({ kind: "folder", movedFiles: 1 });
  expect(await fixture.bytes("Archive/One.md")).toEqual(Buffer.from("one"));
});

it("also recognizes an in-vault alias of the source before creating any directories", async () => {
  const { backend, vault } = fixture;
  await backend.createFolder("Source");
  await fs.symlink(path.join(vault, "Source"), path.join(vault, "Alias"), process.platform === "win32" ? "junction" : "dir");
  await expect(backend.movePath("Source", "Alias/New/Archive")).rejects.toMatchObject({ code: "INVALID_PATH" });
  expect(await fs.readdir(path.join(vault, "Source"))).toEqual([]);
});
