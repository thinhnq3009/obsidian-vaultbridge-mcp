import fs from "node:fs/promises";
import path from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { VaultSearchService } from "../src/backend/search.js";
import { createRegressionFixture, type RegressionFixture } from "./regressionFixtures.js";

let fixture: RegressionFixture;
beforeEach(async () => { fixture = await createRegressionFixture(); });
afterEach(async () => { vi.restoreAllMocks(); await fixture.close(); });

function failStagingCleanup() {
  const remove = fs.rm;
  const attempts: Array<unknown> = [];
  vi.spyOn(fs, "rm").mockImplementation(async (target, options) => {
    if (path.basename(String(target)).startsWith(".obsidian-vault-mcp-")) {
      attempts.push(options);
      throw Object.assign(new Error("injected staging cleanup error"), { code: "EBUSY" });
    }
    return remove(target, options);
  });
  return attempts;
}

it.each(["replace", "append"])("reports that %s committed and keeps search current despite staging cleanup failure", async (mode) => {
  const { backend } = fixture;
  const note = await backend.writeNote("Mutation.md", "previous");
  const attempts = failStagingCleanup();
  const synchronize = vi.spyOn(VaultSearchService.prototype, "synchronize");
  const mutation = mode === "replace"
    ? backend.writeNote(note.path, "aftercommitmarker", { mode, expectedRevision: note.revision })
    : backend.appendToNote(note.path, " aftercommitmarker", note.revision);
  await expect(mutation).rejects.toMatchObject({ code: "CLEANUP_ERROR", details: { committed: true } });
  expect(attempts).toHaveLength(1);
  expect(attempts[0]).toMatchObject({ maxRetries: 2 });
  expect(synchronize).toHaveBeenCalledOnce();
  expect((await backend.readNote(note.path)).content).toContain("aftercommitmarker");
  const result = await backend.search({ query: "aftercommitmarker", limit: 5 });
  expect(result.results.map(item => item.path)).toEqual([note.path]);
  await expect(backend.appendToNote(note.path, "retry", note.revision)).rejects.toMatchObject({ code: "CONFLICT" });
});

it("keeps the primary precommit failure, leaves bytes untouched and skips synchronization", async () => {
  const { backend } = fixture;
  const note = await backend.writeNote("Before.md", "original");
  const attempts = failStagingCleanup();
  const synchronize = vi.spyOn(VaultSearchService.prototype, "synchronize");
  vi.spyOn(fs, "rename").mockRejectedValueOnce(new Error("primary rename failure"));
  await expect(backend.appendToNote(note.path, "addition", note.revision)).rejects.toMatchObject({ code: "TOOL_ERROR", message: "primary rename failure" });
  expect(attempts).toHaveLength(1);
  expect(synchronize).not.toHaveBeenCalled();
  expect(await fixture.bytes(note.path)).toEqual(Buffer.from("original"));
});

it("retains INDEX_ERROR after commit when both cleanup and synchronization fail", async () => {
  failStagingCleanup();
  vi.spyOn(VaultSearchService.prototype, "synchronize").mockRejectedValueOnce(new Error("injected search failure"));
  await expect(fixture.backend.writeNote("Saved.md", "saved")).rejects.toMatchObject({ code: "INDEX_ERROR", details: { committed: true } });
  expect(await fixture.bytes("Saved.md")).toEqual(Buffer.from("saved"));
});
