#!/usr/bin/env node

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { assertSupportedNode } from "./runtime.js";
import { handleInfoCommand } from "./cliInfo.js";
import { loadConfig } from "./config.js";
import { startHttpServer } from "./http.js";
import { createServer } from "./server.js";

async function main() {
  if (handleInfoCommand(process.argv.slice(2))) return;
  assertSupportedNode();
  if (process.argv[2] === "owner-auth") {
    const { runOwnerCommand } = await import("./auth/cli.js");
    await runOwnerCommand(process.argv.slice(3));
    return;
  }
  const config = loadConfig();

  if (config.mcpTransport === "http") {
    const httpServer = await startHttpServer(config);

    const shutdown = () => {
      httpServer.close();
    };

    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    return;
  }

  const { server, application } = await createServer(config);
  // A client may only close its end of the pipe. Chokidar keeps the event
  // loop alive, so don't rely on process exit (or a later signal) for cleanup.
  let closing = false;
  const shutdown = () => {
    if (closing) return;
    closing = true;
    void server.close().finally(() => application.close()).catch(() => {
      process.stderr.write("[vaultbridge] STDIO cleanup failed.\n");
      process.exitCode = 1;
    });
  };
  process.stdin.once("end", shutdown);
  process.stdin.once("close", shutdown);
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  await server.connect(new StdioServerTransport());
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`[obsidian-vault-mcp] ${message}\n`);
  process.exitCode = 1;
});
