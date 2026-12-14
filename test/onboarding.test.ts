import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

function read(file: string) {
  return readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
}

const readme = read("README.md");
const migration = read("MIGRATION.md");
const supported = /The published `(\d+\.\d+\.\d+)` CLI/u.exec(readme)?.[1];
const command = "npx obsidian-vaultbridge-mcp@0.1.0";

it("pins all active migration and client examples to the supported npm release", () => {
  expect(supported).toBe("0.1.0");
  for (const document of [readme, migration]) {
    const matches = [...document.matchAll(/obsidian-vaultbridge-mcp@([\w.-]+)/gu)];
    expect(matches.length).toBeGreaterThan(0);
    for (const match of matches) expect(match[1]).toBe(supported);
  }
  expect(migration).toContain(`--package=obsidian-vaultbridge-mcp@${supported} obsidian-local-rest-mcp`);
});

const bashExample = `VAULT_PATH="/home/me/Documents/My Vault" ${command}`;
const powershellExample = `$env:VAULT_PATH = 'C:/Users/me/Documents/My Vault'\n${command}`;

it("shows separate quoted shell commands for paths with spaces", () => {
  expect(readme).toContain(bashExample);
  expect(readme).toContain(powershellExample);
});

// Validate fixed examples with a local stub. Never run Markdown or install a package.
it.skipIf(process.platform === "win32")("passes the full Bash variable to the CLI", () => {
  const value = execFileSync("bash", ["--noprofile", "--norc", "-c",
    'npx() { printf "%s" "$VAULT_PATH"; }\n' + bashExample], { encoding: "utf8" });
  expect(value).toBe("/home/me/Documents/My Vault");
});

it.skipIf(process.platform !== "win32")("passes the full PowerShell variable to the CLI", () => {
  const value = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "function npx { Write-Output $env:VAULT_PATH }\n" + powershellExample], { encoding: "utf8" });
  expect(value.trim()).toBe("C:/Users/me/Documents/My Vault");
});
