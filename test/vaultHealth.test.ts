import fs from "node:fs/promises";
import path from "node:path";

import { afterEach, expect, it, vi } from "vitest";

import { FilesystemVaultBackend } from "../src/backend/filesystem.js";
import { createTempVault, makeConfig } from "./helpers.js";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const done of cleanup.splice(0).reverse()) await done();
});

async function fixture(indexMode: "scan" | "indexed" = "scan") {
  const root = await createTempVault();
  cleanup.push(() => fs.rm(root, { recursive: true, force: true }));
  const vaultPath = path.join(root, "vault");
  const cacheDir = path.join(root, "cache");
  await fs.mkdir(vaultPath);
  const backend = new FilesystemVaultBackend(makeConfig({ vaultPath, cacheDir, indexMode }));
  cleanup.push(() => backend.close());
  await backend.initialize();
  return { backend, cacheDir, vaultPath };
}

it("reports healthy concurrent probes without collisions or leftover files", async () => {
  const { backend, cacheDir } = await fixture();
  const probes = await Promise.all(Array.from({ length: 16 }, () => backend.health()));
  for (const health of probes) expect(health).toMatchObject({ ok: true, checks: { vault: "readable", cache: "writable", index: "scan" } });
  expect((await fs.readdir(cacheDir)).filter((name) => name.startsWith(".health-"))).toEqual([]);
});

it("rejects an existing non-directory in place of a readable vault", async () => {
  const { backend, vaultPath } = await fixture();
  await fs.rmdir(vaultPath);
  await fs.writeFile(vaultPath, "not a directory");
  const result = await backend.health();
  expect(result.ok).toBe(false);
  expect(result.checks.vault).not.toBe("readable");
});

it("detects a failing cache write and cleans up before recovery", async () => {
  const { backend, cacheDir } = await fixture();
  const open = fs.open;
  vi.spyOn(fs, "open").mockImplementationOnce(async (...args) => {
    const handle = await open(...args);
    vi.spyOn(handle, "writeFile").mockRejectedValueOnce(new Error("simulated full volume"));
    return handle;
  });
  expect((await backend.health()).ok).toBe(false);
  expect((await fs.readdir(cacheDir)).filter((name) => name.startsWith(".health-"))).toEqual([]);
  expect((await backend.health()).ok).toBe(true);
});

it("reports unavailable search until a successful rebuild", async () => {
  const { backend } = await fixture("indexed");
  vi.spyOn(fs, "rename").mockRejectedValueOnce(new Error("snapshot persistence failed"));
  await expect(backend.rebuildSearchIndex()).rejects.toThrow("snapshot persistence failed");
  await expect(backend.search({ limit: 1 })).rejects.toMatchObject({ code: "INDEX_ERROR" });
  expect(await backend.health()).toMatchObject({ ok: false, checks: { index: "degraded" } });
  await backend.rebuildSearchIndex();
  expect(await backend.health()).toMatchObject({ ok: true, checks: { index: "ready" } });
});
