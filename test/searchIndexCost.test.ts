import fs from "node:fs/promises";
import path from "node:path";

import MiniSearch from "minisearch";
import { afterEach, expect, it, vi } from "vitest";

import { VaultAccessPolicy } from "../src/backend/accessPolicy.js";
import { VaultSearchService } from "../src/backend/search.js";
import { createTempVault } from "./helpers.js";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const done of cleanup.splice(0).reverse()) await done();
});

for (const mode of ["scan", "indexed"] as const) {
  it(`${mode}: only builds an index when fuzzy matching needs it`, async () => {
    const root = await createTempVault();
    cleanup.push(() => fs.rm(root, { recursive: true, force: true }));
    const vault = path.join(root, "vault");
    await fs.mkdir(vault);
    const visible = path.join(vault, "A.md");
    await fs.writeFile(visible, "alphabet #bench");
    await fs.writeFile(path.join(vault, "B.md"), "alphabet #bench");
    const policy = new VaultAccessPolicy(vault, false, [], []);
    const search = new VaultSearchService(vault, path.join(root, "cache", "index"), mode, "off", 1024, policy);
    cleanup.push(() => search.close());
    const addAll = vi.spyOn(MiniSearch.prototype, "addAll");
    const add = vi.spyOn(MiniSearch.prototype, "add");
    const scoped = { fingerprint: "fixture", allowsPath: (p: string) => Promise.resolve(p === visible), assertActive: () => undefined };
    await search.initialize();
    await search.rebuild();
    for (const criteria of [{ query: "alpha", match: "exact" as const }, { regex: "alpha" }, { tag: "bench" }, { query: "alpha", caseSensitive: true }]) {
      const page = await search.search({ limit: 10, ...criteria }, scoped);
      expect(page.results.map((r) => r.path)).toEqual(["A.md"]);
    }
    expect(add).not.toHaveBeenCalled();
    expect(addAll).not.toHaveBeenCalled();
    const query = { query: "alph", sort: "path" as const, limit: 10 };
    expect((await search.search(query, scoped)).results.map((r) => r.path)).toEqual(["A.md"]);
    expect(addAll).toHaveBeenCalledTimes(mode === "indexed" ? 1 : 0);
    for (let n = 0; n < 2; n++) {
      expect((await search.search(query)).results.map((r) => r.path)).toEqual(["A.md", "B.md"]);
    }
    const expectedBuilds = mode === "indexed" ? 2 : 0;
    expect(addAll).toHaveBeenCalledTimes(expectedBuilds);
    await fs.writeFile(visible, "replacement");
    await search.synchronize([visible]);
    expect((await search.search(query)).results.map((r) => r.path)).toEqual(["B.md"]);
    expect((await search.search({ query: "replace", limit: 10 })).results.map((r) => r.path)).toEqual(["A.md"]);
    expect(addAll).toHaveBeenCalledTimes(expectedBuilds);
    if (mode === "scan") expect(add).not.toHaveBeenCalled();
    expect((await search.search(query, scoped)).results).toEqual([]);
  });
}
