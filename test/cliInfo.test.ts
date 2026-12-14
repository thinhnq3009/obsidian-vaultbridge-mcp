import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, expect, it } from "vitest";
import { checkConfiguration } from "../src/cliInfo.js";

const directories: string[] = [];
afterEach(() => {
  for (const dir of directories.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vaultbridge-check-"));
  directories.push(root);
  const vault = path.join(root, "Ghi chú = Tài liệu");
  fs.mkdirSync(path.join(vault, ".obsidian"), { recursive: true });
  const cache = path.join(root, "cache");
  const env = {
    SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, HOME: root, USERPROFILE: root, APPDATA: root, XDG_CONFIG_HOME: root,
    CACHE_DIR: cache, MCP_OWNER_PASSWORD: "private-credential-sentinel",
  };
  function run(...args: string[]) {
    const child = spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"),
      fileURLToPath(new URL("../src/index.ts", import.meta.url)), ...args],
    { cwd: root, env, timeout: 15_000, encoding: "utf8" });
    expect(child.error).toBeUndefined();
    expect(child.stderr).not.toContain("private-credential-sentinel");
    expect(child.stdout).not.toContain("private-credential-sentinel");
    expect(child.stdout).not.toContain("Ghi chú");
    expect(fs.existsSync(cache)).toBe(false);
    return { status: child.status, text: child.stdout };
  }
  return { run, root, vault };
}

it("serves help and version without a vault or parsing broken settings", () => {
  const { run, root } = fixture();
  fs.writeFileSync(path.join(root, ".env"), "BACKEND=invalid");
  const help = run("--help");
  expect(help.status).toBe(0);
  expect(help.text).toContain("check-config");
  const version = run("--version");
  expect(version.status).toBe(0);
  expect(version.text).toMatch(/^\d+\.\d+\.\d+/);
}, 35_000);

it("reports missing and ambiguous vaults without naming them", () => {
  const { run, root, vault } = fixture();
  const missing = run("check-config");
  expect(missing.status).toBe(1);
  expect(missing.text).toContain("--vault");
  const registry = path.join(root, ...(process.platform === "darwin" ? ["Library", "Application Support"] : []), "obsidian");
  fs.mkdirSync(registry, { recursive: true });
  const other = path.join(root, "Second");
  fs.mkdirSync(path.join(other, ".obsidian"), { recursive: true });
  fs.writeFileSync(path.join(registry, "obsidian.json"), JSON.stringify({ vaults: { a: { path: vault }, b: { path: other } } }));
  const ambiguous = run("--check-config");
  expect(ambiguous.status).toBe(1);
  expect(ambiguous.text).toContain("multiple");
  const result = run("check-config", `--vault=${vault}`);
  expect(result.status).toBe(0);
  expect(JSON.parse(result.text)).toMatchObject({ ok: true, supported: true, backend: "filesystem", vaultSource: "CLI" });
}, 50_000);

it("checks .env without opening a vault, starting HTTP or probing the cache", () => {
  const { run, root, vault } = fixture();
  fs.writeFileSync(path.join(root, ".env"), `VAULT_PATH="${vault}"\nMCP_TRANSPORT=http\nMCP_AUTH_TOKEN=private-credential-sentinel`);
  const result = run("check-config");
  expect(result.status).toBe(0);
  expect(JSON.parse(result.text)).toMatchObject({ vaultSource: ".env", ok: true });
  expect(fs.readdirSync(vault)).toEqual([".obsidian"]);
}, 20_000);

it("reports unsupported Node and only setting names for invalid configuration", () => {
  expect(checkConfiguration([], {}, "20.0.0")).toMatchObject({ ok: false, supported: false });
  const issue = checkConfiguration([], { BACKEND: "private-credential-sentinel" });
  expect(issue.error).toContain("BACKEND");
  expect(JSON.stringify(issue)).not.toContain("private-credential-sentinel");
});
