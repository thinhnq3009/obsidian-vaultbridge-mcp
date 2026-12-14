import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

function read(file: string) {
  return readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replaceAll("\r\n", "\n");
}

const readme = read("README.md");
const migration = read("MIGRATION.md");
const supported = /The published `(\d+\.\d+\.\d+)` CLI/u.exec(readme)?.[1];

it("pins all active migration and client examples to the supported npm release", () => {
  expect(supported).toBe("0.1.0");
  for (const document of [readme, migration]) {
    const matches = [...document.matchAll(/obsidian-vaultbridge-mcp@([\w.-]+)/gu)];
    expect(matches.length).toBeGreaterThan(0);
    for (const match of matches) expect(match[1]).toBe(supported);
  }
  expect(migration).toContain(`--package=obsidian-vaultbridge-mcp@${supported} obsidian-local-rest-mcp`);
});
