import fs from "node:fs/promises";
import path from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, it } from "vitest";

import { parseCanvasDocument } from "../src/tools/canvasCommon.js";
import { createMcpServer } from "../src/server.js";
import { createRegressionFixture, revisionOf } from "./regressionFixtures.js";

it("retains Canvas extension fields on every surviving object through all six graph tools", async () => {
  const fixture = await createRegressionFixture();
  const server = createMcpServer(fixture.backend);
  const client = new Client({ name: "canvas-extensions", version: "1" });
  const [peer, local] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(local);
    await client.connect(peer);
    const file = "Extended.canvas";
    const node = { type: "text", x: 1, y: 2, width: 100, height: 40, text: "A" };
    const seed = {
      plugin: { options: [false, null, 4, "Giữ nguyên"] },
      nodes: [{ ...node, id: "a", custom: { color: "plum" } }, { ...node, id: "b", plugin: ["keep"] }],
      edges: [{ id: "ab", fromNode: "a", toNode: "b", style: { dashed: true } }],
    };
    await fs.writeFile(path.join(fixture.vault, file), JSON.stringify(seed));
    const run = async (name: string, args: Record<string, unknown>, revision: string) =>
      client.callTool({ name: "obsidian_" + name, arguments: { path: file, expected_revision: revision, ...args } });
    const edits = [
      ["add_canvas_node", { node: { ...node, id: "c", extension: "new" } }],
      ["add_canvas_edge", { edge: { id: "ac", fromNode: "a", toNode: "c", extension: "new" } }],
      ["update_canvas_node", { node_id: "a", updates: { x: 42 } }],
      ["update_canvas_edge", { edge_id: "ab", updates: { label: "Next" } }],
      ["remove_canvas_edge", { edge_id: "ac" }],
      ["remove_canvas_node", { node_id: "c" }],
    ] as const;
    for (const [name, args] of edits) {
      const revision = revisionOf(await fixture.bytes(file));
      const result = await run(name, args, revision);
      expect(result.isError, name).not.toBe(true);
      const bytes = await fixture.bytes(file);
      expect(result.structuredContent).toMatchObject({ revision: revisionOf(bytes) });
      const stored = JSON.parse(bytes.toString()) as typeof seed;
      expect(stored.plugin).toEqual(seed.plugin);
      expect(stored.nodes[0]).toMatchObject({ id: "a", custom: { color: "plum" } });
      expect(stored.nodes[1]).toEqual(seed.nodes[1]);
      expect(stored.edges[0]).toMatchObject({ id: "ab", style: { dashed: true } });
      if (stored.nodes.length > 2) expect(stored.nodes[2]).toMatchObject({ extension: "new" });
      if (stored.edges.length > 1) expect(stored.edges[1]).toMatchObject({ extension: "new" });
    }
    const bytes = await fixture.bytes(file);
    const valid = revisionOf(bytes);
    expect((await run("update_canvas_node", { node_id: "a", updates: { x: 3 } }, "stale")).isError).toBe(true);
    expect((await run("add_canvas_node", { node: seed.nodes[0] }, valid)).isError).toBe(true);
    expect((await run("update_canvas_edge", { edge_id: "ab", updates: { toNode: "missing" } }, valid)).isError).toBe(true);
    expect(await fixture.bytes(file)).toEqual(bytes);
    expect(JSON.parse(bytes.toString())).toEqual({ ...seed,
      nodes: [{ ...seed.nodes[0], x: 42 }, seed.nodes[1]], edges: [{ ...seed.edges[0], label: "Next" }],
    });
  } finally {
    try { await client.close(); } finally { try { await server.close(); } finally { await fixture.close(); } }
  }
});


it("rejects rounded numeric extension values before any rewrite", () => {
  expect(() => parseCanvasDocument('{"plugin":{"id":9007199254740993}}', "Board.canvas")).toThrow(/lossless/iu);
  expect(() => parseCanvasDocument('{"plugin":{"rate":0.123456789123456789}}', "Board.canvas")).toThrow(/lossless/iu);
  expect(parseCanvasDocument('{"plugin":{"rate":1.00e-1}}', "Board.canvas")).toMatchObject({ plugin: { rate: 0.1 } });
});
