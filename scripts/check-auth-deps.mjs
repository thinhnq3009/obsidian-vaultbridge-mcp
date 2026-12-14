// Runs before npm ci; must not import any installed dependencies. Keep the
// root runtime set pinned together, independently of the isolated SDK spike.
import { readFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const group = ["better-auth", "@better-auth/cimd", "@better-auth/mcp", "@better-auth/oauth-provider"];
const version = manifest.dependencies?.["better-auth"];
const inconsistent = group.filter((name) =>
  !/^\d+\.\d+\.\d+$/u.test(version) ||
  manifest.dependencies[name] !== version ||
  lock.packages?.[""]?.dependencies?.[name] !== version ||
  lock.packages?.[`node_modules/${name}`]?.version !== version);
if (inconsistent.length > 0) {
  console.error(`Better Auth pins or lockfile out of sync: ${inconsistent.join(", ")}. Update ${group.join(", ")} together to one reviewed exact release, regenerate package-lock.json and run npm ci.`);
  process.exitCode = 1;
}
