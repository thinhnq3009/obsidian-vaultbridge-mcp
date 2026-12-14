import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";
import { parse } from "yaml";

const root = fileURLToPath(new URL("../", import.meta.url));
const script = path.join(root, "scripts/check-auth-deps.mjs");
const group = ["better-auth", "@better-auth/cimd", "@better-auth/mcp", "@better-auth/oauth-provider"];

it("groups the four root Better Auth packages and validates the real lock", () => {
  const config: unknown = parse(fs.readFileSync(path.join(root, ".github/dependabot.yml"), "utf8"));
  expect(config).toMatchObject({
    updates: [
      { "package-ecosystem": "npm", directory: "/", groups: { "better-auth-runtime": { patterns: group } } },
      { "package-ecosystem": "github-actions" },
    ],
  });
  const run = spawnSync(process.execPath, [script], { cwd: root, encoding: "utf8" });
  expect(run.status, run.stderr).toBe(0);
});

it.each(["manifest", "lock-root", "lock-install"])("rejects a partial %s update before npm install", (target) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "vaultbridge-pins-"));
  try {
    const dependencies = Object.fromEntries(group.map(name => [name, "1.0.0"]));
    const mismatch: Record<string, string> = { ...dependencies, "@better-auth/mcp": "1.0.1" };
    const packages = Object.fromEntries(group.map(name => [`node_modules/${name}`, {
      version: (target === "lock-install" ? mismatch : dependencies)[name],
    }]));
    fs.writeFileSync(path.join(cwd, "package.json"), JSON.stringify({ dependencies: target === "manifest" ? mismatch : dependencies }));
    fs.writeFileSync(path.join(cwd, "package-lock.json"), JSON.stringify({ packages: {
      ...packages, "": { dependencies: target === "lock-root" ? mismatch : dependencies },
    } }));
    const result = spawnSync(process.execPath, [script], { cwd, encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("@better-auth/mcp");
    expect(result.stderr).toContain("npm ci");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
