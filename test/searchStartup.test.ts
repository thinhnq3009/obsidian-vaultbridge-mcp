import { writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

import chokidar from "chokidar";
import { afterEach, expect, it, vi } from "vitest";

import { FilesystemVaultBackend } from "../src/backend/filesystem.js";
import { createTempVault, makeConfig } from "./helpers.js";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const done of cleanup.splice(0).reverse()) await done();
});

for (const indexMode of ["scan", "indexed"] as const) {
  it.each(["on", "auto"] as const)(`${indexMode}: includes saves at watcher enrollment (%s)`, async (watchMode) => {
    const root = await createTempVault();
    cleanup.push(() => fs.rm(root, { recursive: true, force: true }));
    const vaultPath = path.join(root, "vault");
    await fs.mkdir(vaultPath);
    const first = path.join(vaultPath, "First.md");
    await fs.writeFile(first, "obsolete #old");
    const backend = new FilesystemVaultBackend(makeConfig({ vaultPath, cacheDir: path.join(root, "cache"), indexMode, watchMode }));
    cleanup.push(() => backend.close());
    // Reproduce the enrollment window without timers: these saves are already
    // present when the real watcher first sees them, so no add event follows.
    const watch = chokidar.watch;
    vi.spyOn(chokidar, "watch").mockImplementation((targets, options) => {
      writeFileSync(first, "current #recent");
      writeFileSync(path.join(vaultPath, "New.md"), "current #recent");
      return watch(targets, options);
    });
    await backend.initialize();
    expect((await backend.search({ query: "obsolete", match: "exact", limit: 10 })).results).toEqual([]);
    const page = await backend.search({ query: "current", match: "exact", tag: "recent", sort: "path", limit: 10 });
    expect(page.results.map((result) => result.path)).toEqual(["First.md", "New.md"]);
  });
}
