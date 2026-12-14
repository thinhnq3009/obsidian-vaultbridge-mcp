import fs from "node:fs";

import { ConfigurationError, loadConfig, loadDotEnvFile, parseCliArgs } from "./config.js";
import { assertSupportedNode, supportedNodeRange } from "./runtime.js";

const usage = `Usage: obsidian-vaultbridge-mcp [options]
       obsidian-local-rest-mcp [options] (deprecated alias)
  --help, --version           Print information and exit
  check-config [options]      Validate settings without opening any notes
  --vault <directory>         Use this vault instead of automatic detection
  --backend <name>            filesystem (default) or legacy local-rest
  --read-only                 Disable writes
  --read-path <path>          Limit readable folders (repeatable)
  --write-path <path>         Limit writable folders (repeatable)
  --index-mode <mode>         auto, scan, indexed
  --watch-mode <mode>         auto, on, off
  --cache-dir <directory>     Override the private cache directory
  --stdio, --http             Choose transport (default: stdio)
  owner-auth --help           Show local owner options

Precedence: CLI > environment > working-directory .env > defaults.
See README.md for HTTP deployment requirements and experimental features.
`;

/** Whitelist diagnostics, not raw error text, paths, settings, or credentials. */
export function checkConfiguration(argv: string[], env: NodeJS.ProcessEnv, node = process.versions.node) {
  const summary = {
    node, supported: false, backend: "unknown", vaultSource: "unknown", ok: false, error: "",
  };
  try {
    assertSupportedNode(node);
    summary.supported = true;
  } catch {
    summary.error = `Install a supported Node.js version: ${supportedNodeRange}.`;
    return summary;
  }
  try {
    const file = loadDotEnvFile();
    const cli = parseCliArgs(argv);
    const backend = cli.BACKEND ?? env.BACKEND ?? file.BACKEND ?? "filesystem";
    if (backend === "filesystem" || backend === "local-rest") summary.backend = backend;
    summary.vaultSource = backend === "local-rest" ? "not applicable"
      : cli.VAULT_PATH?.trim() ? "CLI" : env.VAULT_PATH?.trim() ? "environment"
      : env.VAULT_PATH === undefined && cli.VAULT_PATH === undefined && file.VAULT_PATH?.trim() ? ".env" : "auto-detection";
    const config = loadConfig({ ...file, ...env }, argv);
    if (config.backend === "filesystem") {
      // Same access requirement as the backend. No cache probes, watcher,
      // content reads, remote calls, owner DB or transport initialization.
      try {
        if (!config.vaultPath || !fs.statSync(config.vaultPath).isDirectory()) throw new Error();
        fs.accessSync(config.vaultPath, config.readOnly ? fs.constants.R_OK : fs.constants.R_OK | fs.constants.W_OK);
      } catch {
        summary.error = "Check that --vault or VAULT_PATH points to an accessible directory with the required permissions.";
        return summary;
      }
    }
    summary.ok = true;
  } catch (error) {
    summary.error = error instanceof ConfigurationError ? error.diagnostic : "Check the working-directory .env and vault configuration.";
  }
  return summary;
}

export function handleInfoCommand(argv: string[]): boolean {
  if (argv[0] === "owner-auth") return false;
  if (argv.includes("--help")) {
    process.stdout.write(usage);
  } else if (argv.includes("--version")) {
    const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    process.stdout.write(pkg.version + "\n");
  } else if (argv[0] === "check-config" || argv.includes("--check-config")) {
    const result = checkConfiguration(argv, process.env);
    process.stdout.write(JSON.stringify(result) + "\n");
    if (!result.ok) process.exitCode = 1;
  } else return false;
  return true;
}
