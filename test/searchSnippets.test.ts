import fs from "node:fs/promises";
import path from "node:path";

import { expect, it } from "vitest";

import { FilesystemVaultBackend } from "../src/backend/filesystem.js";
import type { SearchQuery } from "../src/backend/types.js";
import { createTempVault, makeConfig } from "./helpers.js";

it.each(["scan", "indexed"] as const)("%s: advanced snippets show the actual body hit or a path-only preview", async (indexMode) => {
  const root = await createTempVault();
  const vaultPath = path.join(root, "vault");
  const backend = new FilesystemVaultBackend(makeConfig({ vaultPath, cacheDir: path.join(root, "cache"), indexMode }));
  try {
    await fs.mkdir(vaultPath);
    const content = "Intro ACCOUNT. " + "İ".repeat(500) + " C++ account invoice-2026 #needle\n" + "suffix ".repeat(100);
    await fs.writeFile(path.join(vaultPath, "Roadmap.md"), content);
    await backend.initialize();
    const snippet = async (filters: Partial<SearchQuery>) => {
      const { results } = await backend.search({ match: "exact", limit: 1, ...filters });
      expect(results).toHaveLength(1);
      const text = results[0]!.snippet!;
      expect(text.length).toBeLessThanOrEqual(240);
      return text;
    };
    expect(await snippet({ query: "C++" })).toContain("C++");
    expect(await snippet({ query: "account", caseSensitive: true })).toContain("account");
    expect(await snippet({ query: "account" })).toContain("ACCOUNT");
    expect(await snippet({ regex: "invoice-[0-9]+" })).toContain("invoice-2026");
    expect(await snippet({ query: "Roadmap", regex: "invoice-[0-9]+" })).toContain("invoice-2026");
    expect(await snippet({ query: "Roadmap" })).toMatch(/^Intro/);
    expect(await snippet({ tag: "needle" })).toMatch(/^Intro/);
  } finally {
    try { await backend.close(); } finally { await fs.rm(root, { recursive: true, force: true }); }
  }
});
