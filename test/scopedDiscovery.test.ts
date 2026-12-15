import { DatabaseSync } from "node:sqlite";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pathActions, SqliteGrantStore, type VaultGrantInput } from "../src/auth/grants.js";
import { createTestAuthContext } from "../src/auth/requestContext.js";
import { createRequestBackend } from "../src/backend/authorized.js";
import type { VaultBackend } from "../src/backend/types.js";
import { loadConfig } from "../src/config.js";
import { createMcpServer } from "../src/server.js";
import { createRegressionFixture, type RegressionFixture } from "./regressionFixtures.js";

const resource = "https://vault.example.test/mcp";
const read = "obsidian_read_note";
const write = "obsidian_write_note";
const search = "obsidian_search";
const scopes = ["vault:read", "vault:write"];
const cleanup: (() => Promise<void>)[] = [];
let fixture: RegressionFixture;
let db: DatabaseSync;
let grants: SqliteGrantStore;

function grant(clientId: string, tools: string[], path = "Comments.md"): VaultGrantInput {
  return {
    version: 1, grantId: "grant-" + clientId, principalId: "synthetic-owner", clientId,
    vaultId: "vault", resource, consentScopes: scopes,
    principalPermissions: [{ path, actions: [...pathActions] }],
    clientPermissions: [{ path, actions: [...pathActions], tools }],
  };
}

function scoped(clientId: string, tokenScopes = scopes, verifyRequest?: () => Promise<void>) {
  const context = createTestAuthContext({
    mode: "oauth", grantId: "grant-" + clientId, principalId: "synthetic-owner", clientId,
    vaultId: "vault", resource, scopes: tokenScopes, requestId: "synthetic-request",
  });
  return createRequestBackend(fixture.backend, {
    context, grants, vaultId: "vault", resource, ...(verifyRequest ? { verifyRequest } : {}),
  });
}

async function connect(backend: VaultBackend, options: { scopedDiscovery?: boolean } = { scopedDiscovery: true }) {
  const server = createMcpServer(backend, options);
  const client = new Client({ name: "catalog-test", version: "1" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  cleanup.push(async () => { await client.close(); await server.close(); });
  await server.connect(serverSide);
  await client.connect(clientSide);
  return client;
}

async function names(client: Client) {
  return (await client.listTools()).tools.map((tool) => tool.name);
}

beforeEach(async () => {
  fixture = await createRegressionFixture();
  db = new DatabaseSync(":memory:");
  grants = new SqliteGrantStore(db);
});
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
  db.close();
  await fixture.close();
});

describe("opt-in OAuth tools/list", () => {
  it("defaults off and never enables OAuth by itself", () => {
    const env = { VAULT_PATH: fixture.vault };
    expect(loadConfig(env, []).mcpOauthScopedDiscovery).toBe(false);
    expect(loadConfig({ ...env, MCP_OAUTH_SCOPED_DISCOVERY: "true" }, []))
      .toMatchObject({ mcpOauthEnabled: false, mcpOauthScopedDiscovery: true });
    expect(() => loadConfig({ ...env, MCP_OAUTH_SCOPED_DISCOVERY: "other" }, [])).toThrow(/boolean/);
  });

  it("isolates concurrent clients of one owner, refreshes grants and keeps per-call authorization", async () => {
    grants.put(grant("client-one", [read]));
    grants.put(grant("client-two", [search], "Unicode.md"));
    const [one, two] = await Promise.all([connect(scoped("client-one")), connect(scoped("client-two"))]);
    const [first, second] = await Promise.all([one.listTools(), two.listTools()]);
    expect(first.tools.map((tool) => tool.name)).toEqual([read]);
    expect(second.tools.map((tool) => tool.name)).toEqual([search]);
    expect(JSON.stringify([first, second])).not.toMatch(/Comments\.md|Unicode\.md|synthetic-owner|client-one|client-two/u);
    const request = { name: read, arguments: { path: "Comments.md" } };
    expect((await one.callTool(request)).isError).not.toBe(true);
    grants.put(grant("client-one", [read, write]));
    expect(await names(one)).toEqual([read, write]);
    grants.revoke("grant-client-one");
    expect(await names(one)).toEqual([]);
    expect((await one.callTool(request)).isError).toBe(true);
    expect(await names(two)).toEqual([search]);
  });

  it("matches SDK descriptors and preserves the default, STDIO and static-token catalog", async () => {
    const normal = (await (await connect(fixture.backend, {})).listTools()).tools;
    const tools = normal.map((tool) => tool.name);
    grants.put(grant("all", tools, "Notes"));
    grants.put(grant("limited", [read]));
    expect(await names(await connect(scoped("limited"), {}))).toEqual(tools);
    for (const mode of ["stdio", "token"] as const) {
      const backend = createRequestBackend(fixture.backend, { context: { mode }, grants, vaultId: "vault", resource });
      expect(await names(await connect(backend))).toEqual(tools);
    }
    const privileged = ["obsidian_open_file", "obsidian_get_active_file", "obsidian_backend_status", "obsidian_vault_health", "obsidian_rebuild_search_index"];
    const catalog = await (await connect(scoped("all"))).listTools();
    expect(catalog.tools).toEqual(normal.filter((tool) => !privileged.includes(tool.name)));
  });

  it("requires a common scope for compound tools and both token and grant permissions", async () => {
    const canvas = "obsidian_update_canvas";
    const tools = [read, write, canvas, "obsidian_tree"];
    const input = grant("limited", tools, "Notes");
    input.clientPermissions = [
      { path: "Notes/A", actions: ["readNote", "listFiles"], tools },
      { path: "Notes/B", actions: ["writeNote", "writeFile"], tools },
    ];
    grants.put(input);
    const client = await connect(scoped("limited"));
    expect(await names(client)).toEqual([read, write]);
    expect(await names(await connect(scoped("limited", ["vault:read"])))).toEqual([read]);
    grants.put({ ...input, consentScopes: ["vault:read"] });
    expect(await names(client)).toEqual([read]);
    grants.put({ ...input, principalPermissions: [{ path: "Notes/C", actions: [...pathActions] }] });
    expect(await names(client)).toEqual([]);
  });

  it("accounts for a narrower server read prefix and read-only backend without probing files", async () => {
    await fixture.close();
    fixture = await createRegressionFixture({ readPaths: ["Notes/Private"], readOnly: true });
    grants.put(grant("reader", [read, write], "Notes"));
    const client = await connect(scoped("reader"));
    expect(await names(client)).toEqual([read]);
    grants.put(grant("reader", [read, write], "Notes/Other"));
    expect(await names(client)).toEqual([]);
  });

  it("does not reuse a previous catalog if request revalidation becomes unavailable", async () => {
    const verify = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    grants.put(grant("reader", [read]));
    const client = await connect(scoped("reader", scopes, verify));
    expect(await names(client)).toEqual([read]);
    verify.mockRejectedValueOnce(new Error("synthetic verifier unavailable"));
    expect(await names(client)).toEqual([]);
    expect(verify).toHaveBeenCalledTimes(2);
  });
});
