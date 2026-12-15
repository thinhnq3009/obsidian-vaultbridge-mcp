// Synthetic, opt-in benchmark. See docs/search-index-cost.md for the run contract.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { VaultGrant } from "../../src/auth/grants.js";
import { createTestAuthContext } from "../../src/auth/requestContext.js";
import { createRequestBackend } from "../../src/backend/authorized.js";
import { FilesystemVaultBackend } from "../../src/backend/filesystem.js";
import type { SearchQuery } from "../../src/backend/types.js";
import { makeConfig } from "../helpers.js";

const gcBefore = globalThis.gc;
if (!gcBefore || process.env.NODE_ENV !== "test") throw new Error("Run with NODE_ENV=test and node --expose-gc");
const label = process.argv[2] ?? "working-tree";
const mib = (n: number) => Math.round(n / 1024 / 1024 * 100) / 100;
const rounded = (n: number) => Math.round(n * 10) / 10;
const emit = (data: object) => { process.stdout.write(`${JSON.stringify({ label, ...data })}\n`); };
const permission = { path: "Notes", actions: ["search" as const] };
const grant: VaultGrant = {
  version: 1, revision: 1, revoked: false, principalId: "benchmark", clientId: "test-client", grantId: "grant",
  vaultId: "fixture", resource: "https://fixture.example/mcp", consentScopes: ["vault:read"],
  principalPermissions: [permission],
  clientPermissions: [{ ...permission, tools: ["obsidian_search", "obsidian_search_content_advanced"] }],
};
const { principalId, clientId, grantId, vaultId, resource } = grant;
const context = createTestAuthContext({ mode: "oauth", principalId, clientId, grantId, vaultId, resource, scopes: grant.consentScopes, requestId: "test" });

emit({ node: process.version, platform: os.platform(), arch: os.arch(), cpus: os.availableParallelism() });
for (const size of [1000, 10000]) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vault-search-cost-"));
  const vaultPath = path.join(root, "vault");
  try {
    for (const folder of ["Notes", "Other"]) await fs.mkdir(path.join(vaultPath, folder), { recursive: true });
    for (let start = 0; start < size; start += 100) {
      await Promise.all(Array.from({ length: 100 }, (_, i) => {
        const n = start + i;
        const file = path.join(vaultPath, n % 5 === 0 ? "Other" : "Notes", `Note-${n}.md`);
        return fs.writeFile(file, `---\ntags: [bench]\n---\n# Note ${n}\nstatus${n % 10} alpha unique${n} café 日本語\n`);
      }));
    }
    for (const indexMode of ["scan", "indexed"] as const) {
      const backend = new FilesystemVaultBackend(makeConfig({ vaultPath, cacheDir: path.join(root, indexMode), indexMode, watchMode: "off" }));
      try {
        gcBefore();
        const initialMemory = process.memoryUsage().heapUsed;
        const start = performance.now();
        await backend.initialize();
        const startupMs = rounded(performance.now() - start);
        gcBefore();
        emit({ size, indexMode, startupMs, retainedMiB: mib(process.memoryUsage().heapUsed - initialMemory) });
        if (indexMode === "scan") continue;
        const scoped = createRequestBackend(backend, { context, vaultId, resource, grants: { get: (id) => id === grantId ? grant : undefined } });
        for (const scope of ["global", "scoped"] as const) {
          for (const kind of ["exact", "fuzzy"] as const) {
            const query: SearchQuery = kind === "exact" ? { query: "alpha", match: "exact", limit: 20 } : { query: "alph", limit: 20 };
            const tool = kind === "exact" ? "obsidian_search_content_advanced" : "obsidian_search";
            const execute = () => scope === "global" ? backend.search(query) : scoped.runWithTool!(tool, () => scoped.search(query));
            await execute();
            const samples: { ms: number; heapDeltaMiB: number }[] = [];
            for (let i = 0; i < 3; i++) {
              gcBefore();
              const before = process.memoryUsage().heapUsed;
              const time = performance.now();
              const result = await execute();
              samples.push({ ms: rounded(performance.now() - time), heapDeltaMiB: mib(process.memoryUsage().heapUsed - before) });
              if (result.results.length !== 20 || (scope === "scoped" && result.results.some((r) => !r.path.startsWith("Notes/")))) throw new Error("Unexpected benchmark page");
            }
            emit({ size, indexMode, scope, kind, samples });
          }
        }
      } finally { await backend.close(); }
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
}
