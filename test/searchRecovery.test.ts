import fs from "node:fs/promises";
import path from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { FilesystemVaultBackend } from "../src/backend/filesystem.js";
import * as matcher from "../src/backend/regex.js";
import { createTempVault, makeConfig } from "./helpers.js";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const done of cleanup.splice(0).reverse()) await done();
});

async function fixture(indexMode: "scan" | "indexed") {
  const root = await createTempVault();
  cleanup.push(() => fs.rm(root, { recursive: true, force: true }));
  const vaultPath = path.join(root, "vault");
  await fs.mkdir(path.join(vaultPath, "Notes"), { recursive: true });
  const target = path.join(vaultPath, "Notes", "A.md");
  await fs.writeFile(target, "visible");
  await fs.writeFile(path.join(vaultPath, "Outside.md"), "visible");
  const backend = new FilesystemVaultBackend(makeConfig({ vaultPath, cacheDir: path.join(root, "cache"), indexMode, readPaths: ["Notes"] }));
  cleanup.push(() => backend.close());
  await backend.initialize();
  const failProbe = () => vi.spyOn(fs, "realpath").mockRejectedValueOnce(Object.assign(new Error("storage unavailable"), { code: "EIO" }));
  return { target, backend, failProbe };
}

for (const indexMode of ["scan", "indexed"] as const) {
  it(`${indexMode}: signals a transient search probe failure and retries without evicting a healthy result`, async () => {
    const { backend, target, failProbe } = await fixture(indexMode);
    const search = () => backend.search({ query: "visible", limit: 10 });
    failProbe();
    const failed = search();
    await expect(failed).rejects.toMatchObject({ code: "INDEX_ERROR" });
    await expect(failed).rejects.toThrow(/retry/iu);
    expect((await search()).results.map((r) => r.path)).toEqual(["Notes/A.md"]);
    await fs.unlink(target);
    expect((await search()).results).toEqual([]);
  });

  it(`${indexMode}: a failed post-regex path check stops the rest of that snapshot`, async () => {
    const { backend, failProbe } = await fixture(indexMode);
    const match = matcher.matchRegex;
    vi.spyOn(matcher, "matchRegex").mockImplementationOnce(async (...args) => {
      const result = await match(...args);
      failProbe();
      return result;
    });
    const pending = await Promise.allSettled([
      backend.search({ regex: "visible", limit: 10 }),
      backend.search({ query: "visible", limit: 10 }),
    ]);
    for (const result of pending) expect(result).toMatchObject({ status: "rejected", reason: { code: "INDEX_ERROR" } });
    expect((await backend.search({ limit: 10 })).results.map((r) => r.path)).toEqual(["Notes/A.md"]);
  });
}
