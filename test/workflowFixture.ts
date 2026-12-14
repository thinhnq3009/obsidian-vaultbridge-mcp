import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createMcpServer } from "../src/server.js";
import type { AppConfig } from "../src/types.js";
import { createRegressionFixture } from "./regressionFixtures.js";

export async function workflowFixture(overrides: Partial<AppConfig> = {}) {
  const fixture = await createRegressionFixture(overrides);
  const server = createMcpServer(fixture.backend);
  const client = new Client({ name: "workflow-fixture", version: "1.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
  return {
    ...fixture,
    call: (name: string, args: Record<string, unknown>) => client.callTool({ name: `obsidian_${name}`, arguments: args }),
    async close() {
      try { await client.close(); }
      finally { try { await server.close(); } finally { await fixture.close(); } }
    },
  };
}
