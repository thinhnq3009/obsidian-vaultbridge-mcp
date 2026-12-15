import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";

import { createMcpServer } from "../src/server.js";
import { toolAnnotations, toolHints } from "../src/tools/annotations.js";
import { createRegressionFixture } from "./regressionFixtures.js";

describe("MCP tool annotations", () => {
  it("classifies the full registered inventory and preserves hints under read-only policy", async () => {
    const fixture = await createRegressionFixture({ readOnly: true });
    const server = createMcpServer(fixture.backend);
    const client = new Client({ name: "annotation-check", version: "1" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(serverSide);
      await client.connect(clientSide);
      const { tools } = await client.listTools();
      const byName = new Map(tools.map(({ name, annotations }) => [name, annotations]));
      for (const { name, annotations } of tools) {
        expect(Object.hasOwn(toolHints, name), name).toBe(true);
        expect(annotations?.readOnlyHint, name).toBeTypeOf("boolean");
        expect(annotations?.destructiveHint, name).toBeTypeOf("boolean");
        expect(annotations?.idempotentHint, name).toBeTypeOf("boolean");
        expect(annotations?.openWorldHint, name).toBe(false);
      }
      for (const name of ["list_files", "read_note", "read_note_metadata", "read_note_section", "tree", "search", "search_content_advanced", "read_canvas"]) {
        expect(byName.get(`obsidian_${name}`)).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true });
      }
      expect(byName.get("obsidian_append_to_note")).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false });
      expect(byName.get("obsidian_create_folder")).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
      for (const name of ["delete_path", "delete_canvas", "create_canvas", "move_path", "write_note", "write_notes_bulk", "apply_note_edits", "patch_heading"]) {
        expect(byName.get(`obsidian_${name}`)).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false });
      }
      // A metadata hint is not a permission. The global policy still applies.
      const result = await client.callTool({ name: "obsidian_create_folder", arguments: { path: "Example" } });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain("READ_ONLY");
    } finally {
      await client.close();
      await server.close();
      await fixture.close();
    }
  });

  it("does not promise safe retries for unclassified operations", () => {
    expect(toolAnnotations("unknown")).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true });
  });
});
