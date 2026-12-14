import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { VaultSearchService } from "../src/backend/search.js";
import { VaultError } from "../src/types.js";
import { regressionNotes, revisionOf } from "./regressionFixtures.js";
import { workflowFixture } from "./workflowFixture.js";

let fixture: Awaited<ReturnType<typeof workflowFixture>>;
beforeEach(async () => { fixture = await workflowFixture(); });
afterEach(async () => { vi.restoreAllMocks(); await fixture?.close(); });

const files = [
  { path: "One.md", content: "one" },
  { path: "Comments.md", mode: "replace", expected_revision: "stale", content: "not persisted" },
  { path: "Later.md", content: "later" },
];
const send = () => fixture.call("write_notes_bulk", { files, receipt_on_error: true });

it("returns the completed revision, failed index, and unattempted count without retries", async () => {
  const write = vi.spyOn(fixture.backend, "writeNote");
  const result = await send();
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    count: 1, written: [{ path: "One.md", revision: revisionOf("one") }],
    failed: { phase: "write", index: 1, path: "Comments.md", code: "CONFLICT", outcome: "not_committed" },
    unattempted: 1,
  });
  expect(write).toHaveBeenCalledTimes(2);
  expect(await fixture.bytes("Comments.md")).toEqual(Buffer.from(regressionNotes["Comments.md"]));
  expect((await fixture.backend.statPath("Later.md")).exists).toBe(false);
});

it("distinguishes an index failure after a committed write", async () => {
  vi.spyOn(VaultSearchService.prototype, "synchronize").mockRejectedValueOnce(new Error("no public details"));
  const result = await send();
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toMatchObject({
    written: [], count: 0, failed: { index: 0, code: "INDEX_ERROR", outcome: "committed" }, unattempted: 2,
  });
  expect(await fixture.bytes("One.md")).toEqual(Buffer.from("one"));
  expect(JSON.stringify(result)).not.toContain("no public details");
});

it("never invents an outcome or exposes backend errors", async () => {
  vi.spyOn(fixture.backend, "writeNote").mockRejectedValueOnce(new Error("private backend details"));
  const result = await send();
  expect(result.structuredContent).toMatchObject({ failed: { index: 0, code: "TOOL_ERROR", outcome: "unknown" }, unattempted: 2 });
  expect(JSON.stringify(result)).not.toContain("private backend details");
});

it("never claims a write was attempted if batch authorization failed", async () => {
  vi.spyOn(fixture.backend, "preflightWriteNotes").mockRejectedValueOnce(new VaultError("private path", { code: "ACCESS_DENIED" }));
  const write = vi.spyOn(fixture.backend, "writeNote");
  const result = await send();
  expect(result.structuredContent).toEqual({
    written: [], count: 0, failed: { phase: "preflight", index: null, code: "ACCESS_DENIED", outcome: "not_committed" }, unattempted: 3,
  });
  expect(write).not.toHaveBeenCalled();
  expect(JSON.stringify(result)).not.toContain("private path");
});

it("keeps success output unchanged even when receipts are requested", async () => {
  const result = await fixture.call("write_notes_bulk", { files: files.slice(0, 1), receipt_on_error: true });
  expect(result.isError).not.toBe(true);
  expect(Object.keys(result.structuredContent ?? {}).sort()).toEqual(["count", "written"]);
});

it.each([["INVALID_ENCODING", false, "not_committed"], ["CLEANUP_ERROR", true, "committed"]] as const)(
  "recognizes %s outcomes without exposing details", async (code, committed, outcome) => {
    const details = { committed, cause: "private detail" };
    vi.spyOn(fixture.backend, "writeNote").mockRejectedValueOnce(new VaultError("hidden path", { code, details }));
    const result = await send();
    expect(result.structuredContent).toMatchObject({ failed: { index: 0, code, outcome }, unattempted: 2 });
    expect(JSON.stringify(result)).not.toMatch(/private detail|hidden path/u);
  },
);
