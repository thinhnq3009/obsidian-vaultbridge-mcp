import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

const entry = fileURLToPath(new URL("../src/index.ts", import.meta.url));

// Use real pipes, not StdioClientTransport.close(), which can send a fallback
// SIGTERM and hide a watcher that kept running after EOF.
async function disconnect(watch: string, simultaneousSignal = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "vaultbridge-eof-"));
  const vault = path.join(root, "vault");
  const cache = path.join(root, "cache");
  await fs.mkdir(vault);
  const cli = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), entry,
    "--vault", vault, "--cache-dir", cache, "--index-mode=indexed", "--watch-mode", watch, "--stdio"], {
    cwd: root,
    env: { HOME: root, USERPROFILE: root, SystemRoot: process.env.SystemRoot, PATH: process.env.PATH },
  });
  const exited = once(cli, "close");
  let stderr = "";
  cli.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
  const lines = createInterface({ input: cli.stdout })[Symbol.asyncIterator]();
  async function request(id: number, method: string, params: object) {
    cli.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    const line = await lines.next();
    if (line.done) throw new Error(`Missing ${method} response: ${stderr}`);
    const response = JSON.parse(line.value) as { id: number; result?: unknown };
    expect(response.id).toBe(id);
    expect(response.result).toBeDefined();
    return response.result;
  }

  // A hard timeout is only a test cleanup guard, never the success path.
  let timer = setTimeout(() => { cli.kill("SIGKILL"); }, 15_000);
  try {
    await request(1, "initialize", {
      protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "eof-test", version: "1" },
    });
    cli.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    expect(await request(2, "tools/call", {
      name: "obsidian_write_note", arguments: { path: "Probe.md", content: "drain-before-exit" },
    })).toMatchObject({ structuredContent: { path: "Probe.md" } });

    clearTimeout(timer);
    timer = setTimeout(() => { cli.kill("SIGKILL"); }, 5_000);
    cli.stdin.end();
    if (simultaneousSignal) cli.kill("SIGTERM");
    expect(await exited, stderr).toEqual([0, null]);
    const [id] = await fs.readdir(cache);
    const snapshot = await fs.readFile(path.join(cache, id!, "search-index.json"), "utf8");
    expect(snapshot).toContain("drain-before-exit");
  } finally {
    clearTimeout(timer);
    if (cli.exitCode === null && cli.signalCode === null) cli.kill("SIGKILL");
    await exited;
    await fs.rm(root, { recursive: true, force: true });
  }
}

it.each(["auto", "on", "off"])("drains the index and exits on stdin EOF with watch=%s", async (watch) => {
  await disconnect(watch);
}, 25_000);

it.skipIf(process.platform === "win32")("coalesces EOF with SIGTERM during index shutdown", async () => {
  await disconnect("on", true);
}, 25_000);
