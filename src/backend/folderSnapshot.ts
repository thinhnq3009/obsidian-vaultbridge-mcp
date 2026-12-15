import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { VaultError } from "../types.js";
import type { VaultAccessPolicy } from "./accessPolicy.js";

type SnapshotOptions = {
  policy: VaultAccessPolicy;
  maxEntries: number;
  fileRevision: (absolute: string) => Promise<string>;
};

/** A bounded, all-or-nothing read. A partial digest must never authorize a
 * recursive operation. Include empty folders and hash file bytes, not mtimes. */
export async function folderSnapshot(input: string, destinationInput: string | undefined, options: SnapshotOptions) {
  const { policy, maxEntries, fileRevision } = options;
  const root = await policy.resolve(input, "read", true, true);
  if (path.relative(root.absolute, await fs.realpath(root.absolute)) || !(await fs.lstat(root.absolute)).isDirectory()) {
    throw new VaultError("A real folder is required for a tree preview.", { code: "INVALID_PATH" });
  }
  const destination = destinationInput === undefined ? undefined : await policy.resolve(destinationInput, "read", false, true);
  if (destination) {
    const relative = path.relative(root.absolute, destination.absolute);
    if (relative === "" || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative))) {
      throw new VaultError("Destination cannot be the source or its descendant.", { code: "INVALID_PATH" });
    }
    try {
      await fs.lstat(destination.absolute);
      throw new VaultError("Destination already exists.", { code: "ALREADY_EXISTS" });
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
  }
  const hash = createHash("sha256");
  hash.update(JSON.stringify(["folder-v1", root.relative, destination?.relative ?? null]));
  let files = 0;
  let folders = 0;
  let entries = 0;
  let bytes = 0;
  async function walk(folder: { relative: string; absolute: string }) {
    const names: string[] = [];
    const directory = await fs.opendir(folder.absolute);
    for await (const entry of directory) {
      if (++entries > maxEntries) throw new VaultError("Tree entry limit exceeded.", { code: "FILE_TOO_LARGE" });
      names.push(entry.name);
    }
    // Do not use locale-sensitive ordering for a persistent revision.
    for (const name of names.sort()) {
      const candidate = path.join(folder.absolute, name);
      const child = await policy.resolve(folder.relative + "/" + name, "read", true, true);
      const stat = await fs.lstat(candidate);
      if (candidate !== child.absolute || stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) {
        throw new VaultError("Unsupported entry in folder preview.", { code: "INVALID_PATH" });
      }
      if (stat.isDirectory()) {
        folders++;
        hash.update(JSON.stringify(["directory", child.relative]));
        await walk(child);
      } else {
        files++;
        bytes += stat.size;
        if (bytes > 64 * 1024 * 1024) throw new VaultError("Tree exceeds the 64 MiB preview budget.", { code: "FILE_TOO_LARGE" });
        hash.update(JSON.stringify(["file", child.relative, await fileRevision(candidate)]));
      }
    }
  }
  try {
    await walk(root);
  } catch (error) {
    if (error instanceof VaultError && (error.code === "FILE_TOO_LARGE" || error.code === "INVALID_PATH")) throw error;
    // Never leak an excluded descendant or construct a partial revision.
    throw new VaultError("The complete folder could not be read.", { code: "ACCESS_DENIED" });
  }
  return {
    path: root.relative, files, folders, bytes,
    ...(destination ? { destinationPath: destination.relative } : {}),
    treeRevision: "tree-sha256:" + hash.digest("hex"),
  };
}
