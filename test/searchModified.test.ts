import fs from "node:fs/promises";
import path from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, expect, it, vi } from "vitest";

import { VaultAccessPolicy } from "../src/backend/accessPolicy.js";
import { FilesystemVaultBackend } from "../src/backend/filesystem.js";
import { VaultSearchService } from "../src/backend/search.js";
import { createMcpServer } from "../src/server.js";
import { createTempVault, makeConfig } from "./helpers.js";

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const done of cleanup.splice(0).reverse()) await done();
});

const boundary = "2021-01-02T00:00:00.000Z";
const later = "2021-01-03T00:00:00.000Z";
const earlier = "2021-01-01T00:00:00.000Z";

async function fixture() {
  const root = await createTempVault();
  cleanup.push(() => fs.rm(root, { recursive: true, force: true }));
  const vaultPath = path.join(root, "vault");
  await fs.mkdir(path.join(vaultPath, "Notes"), { recursive: true });
  for (const [file, iso] of [["Notes/A.md", earlier], ["Notes/B.md", boundary], ["Notes/C.md", boundary], ["Notes/D.md", later], ["Outside.md", later]] as const) {
    const target = path.join(vaultPath, file);
    await fs.writeFile(target, "---\nagents_edit_at: 2040-01-01\n---\ntracked");
    await fs.utimes(target, new Date(iso), new Date(iso));
  }
  return { vaultPath, cacheDir: path.join(root, "cache") };
}

for (const indexMode of ["scan", "indexed"] as const) {
  it(`${indexMode}: date boundaries, zones, tied pages and external edits through advanced MCP search`, async () => {
    const { vaultPath, cacheDir } = await fixture();
    const backend = new FilesystemVaultBackend(makeConfig({ vaultPath, cacheDir, indexMode, watchMode: "on", readPaths: ["Notes"] }));
    cleanup.push(() => backend.close());
    await backend.initialize();
    const server = createMcpServer(backend);
    const client = new Client({ name: "test-search-date", version: "1" });
    cleanup.push(async () => { try { await client.close(); } finally { await server.close(); } });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const call = (args: Record<string, unknown>) => client.callTool({ name: "obsidian_search_content_advanced", arguments: args });
    const criteria = { modified_since: "2021-01-02T07:00:00+07:00", sort: "modified_desc", limit: 2 };
    const first = await call(criteria);
    expect(first.isError).not.toBe(true);
    expect(first.structuredContent).toMatchObject({ results: [{ path: "Notes/D.md", modified_at: later }, { path: "Notes/B.md", modified_at: boundary }] });
    const cursor = (first.structuredContent as { nextCursor?: string } | undefined)?.nextCursor;
    expect(cursor).toBeTypeOf("string");
    const second = await call({ ...criteria, cursor });
    expect(second.structuredContent).toMatchObject({ results: [{ path: "Notes/C.md" }] });
    expect(second.structuredContent).not.toHaveProperty("nextCursor");
    expect((await call({ modified_since: "2021-01-02T00:00:00.001Z" })).structuredContent).toMatchObject({ results: [{ path: "Notes/D.md" }] });
    expect((await call({ limit: 1 })).structuredContent).toMatchObject({ results: [{ path: "Notes/A.md" }] });
    expect((await call({ limit: 1 })).structuredContent).not.toHaveProperty("results.0.modified_at");
    for (const modified_since of ["2021-01-02", "2021-02-30T00:00:00Z", "2021-01-02T07:00:00", "not-a-date"]) {
      expect((await call({ modified_since })).isError).toBe(true);
    }
    await fs.writeFile(path.join(vaultPath, "Notes", "A.md"), "external save without frontmatter");
    await vi.waitFor(async () => {
      const page = await backend.search({ modifiedSince: Date.parse(boundary), sort: "modified_desc", limit: 1 });
      expect(page.results[0]?.path).toBe("Notes/A.md");
    }, { timeout: 6_000, interval: 50 });
    expect((await call({ ...criteria, limit: 1 })).structuredContent).toMatchObject({ results: [{ path: "Notes/A.md" }] });
    await backend.writeNote("Notes/Fresh.md", "fresh");
    expect((await call({ modified_since: later, query: "fresh" })).structuredContent).toMatchObject({ results: [{ path: "Notes/Fresh.md" }] });
  }, 12_000);

  it(`${indexMode}: scopes timestamp sorting and binds cursors to the lower bound`, async () => {
    const { vaultPath, cacheDir } = await fixture();
    const policy = new VaultAccessPolicy(vaultPath, false, [], []);
    const service = new VaultSearchService(vaultPath, path.join(cacheDir, "index"), indexMode, "off", 1024, policy);
    cleanup.push(() => service.close());
    await service.initialize();
    const scoped = { fingerprint: "fixture", allowsPath: (p: string) => Promise.resolve(["B.md", "C.md"].includes(path.basename(p))), assertActive: () => undefined };
    const query = { modifiedSince: Date.parse(boundary), sort: "modified_desc" as const, limit: 1 };
    const first = await service.search(query, scoped);
    expect(first.results.map((r) => r.path)).toEqual(["Notes/B.md"]);
    const next = { ...query, cursor: first.nextCursor! };
    expect((await service.search(next, scoped)).results.map((r) => r.path)).toEqual(["Notes/C.md"]);
    await expect(service.search({ ...next, modifiedSince: Date.parse(earlier) }, scoped)).rejects.toMatchObject({ code: "INVALID_QUERY" });
  });
}
